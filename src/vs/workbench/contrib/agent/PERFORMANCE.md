# Agent performance baseline and optimization log

Recorded 2026-12-08. This closes the "startup time, memory, and packaged
size have not been measured" gap in `ARCHITECTURE.md` for bundle sizes and
test baselines. Per-process RSS/CPU under a live profile are **not** recorded
here — no profiler run was captured; do not quote bundle sizes as runtime
memory numbers.

## Measured bundle sizes

Dev artifacts as found on disk before optimization (unminified, sourcemaps):

| Artifact | Dev (watch build) | Production build (minified) |
| --- | --- | --- |
| Webview entry `assets/index.js` | 4.8 MB (+ 9.9 MB map) | 2,449,947 bytes (gzip 734,080) |
| Agent runtime `AgentRuntime.js` | 17,779,726 bytes (+ 27 MB map) | 11,848,339 bytes |
| `out/agent-gui` total | 34 MB incl. 61 maps / 22 MB | 10 MB, no maps |
| `out/agent` total | 104 MB incl. 63 maps (~49 MB) | maps are not emitted by `--minify` |

Production numbers are from `npm --prefix gui run build` (Vite) and
`node scripts/esbuild.js --minify` on 2026-12-08. Note: a stale
`AgentRuntime.js.map` from an earlier dev build was still present in
`out/agent/runtime/` after the production build — packaging must not ship
`out/agent` maps (see Remaining work).

Largest production webview chunks after the entry: `wardley-*.js` 616 kB,
`mermaid.core.js` 591 kB, `cytoscape.esm.js` 444 kB, `katex.js` 261 kB
(lazy-loaded on use). The entry chunk still contains TipTap, the markdown
pipeline, and the stream thunks eagerly despite route-level `lazy()` —
shared dependencies are reachable from eagerly imported shell modules.

## Test baselines (before → after)

| Suite | Before | After |
| --- | --- | --- |
| Agent host `tsc:check` | green | green |
| Core Vitest | 124 files / 1804 tests | 125 files / 1819 tests |
| GUI `tsc:check` + Vitest | 56 files / 438 tests | 57 files / 444 tests |
| VS Code src `tsgo` (`compile-check-ts-native`) | green | green |
| Desktop compile (`gulp compile-client compile-agent`) | — | 0 errors |
| Desktop smoke (`npm run smoke:agent`) | broken (see below) | **passed** (mock turn rendered) |

## What changed

- `b2e6ac83` **Stream coalescing end to end.** Pane and settings host no
  longer un-batch worker chunks into one `postMessage` per chunk; the
  webview `HostBridge` buffers a batched `contents` array. The render
  batcher moved from per-microtask dispatch (≈1 Redux dispatch per host
  chunk) to at most one dispatch per animation frame, with a settle-time
  force-flush that preserves partial answers on same-session abort
  (epoch-guard semantics retained for session switches). Per-code-block
  toolbar now subscribes to `history.length` instead of the whole history
  array; `Chat` no longer does a `slice().some()` per user row (O(n²)) or
  builds+trims full rendered text per row per chunk
  (`core` `chatMessageHasText`); settled rows' `ToolCallDiv` is memoized;
  terminal ANSI parsing is memoized. Streaming history checkpoints moved
  from a 2 s to a 10 s max-wait (each save rewrites the whole transcript;
  turn completion still saves immediately).
- `49188bc1` **Bounded worker growth.** Terminal output is capped at the
  tail 100,000 chars in both streaming and non-streaming paths (was
  unbounded with O(n²) cumulative re-sends). Token counting memoizes
  synchronous encodes (bounded 1024-entry cache keyed by model+variant+
  text) instead of re-encoding full history and tool definitions per turn.
  `walkDirCache` maps are capped at 500 entries with LRU touch (were
  unbounded; invalidation events have no native-path senders).
  `CompletionProvider.errorsShown` is capped. Session files are written
  as compact JSON instead of pretty-printed.
- `2854dd42` + `09465684` **Startup diet (partial, evidence-gated).**
  The layout contribution no longer forces both sidebars visible or
  rewrites `workbench.sideBar.location` on every launch; visibility now
  follows stored layout. Tab autocomplete is now opt-in (`default: false`)
  because the first completion request spawns the large runtime worker.
  Removing the upstream `chat.shared`/`inlineChat` contribution imports
  was tried and **reverted**: desktop renderer log showed missing DI
  registrations breaking other contributions (`chatAgentService` for
  taskService/debug contributions, `ILanguageModelToolsService`,
  `MainThreadLanguageModels` RPC, `IContextPickService`), so a safe
  removal must retire those dependents first (see Remaining work).
- `3d3d2970` **Selector/cache hygiene.** `ParallelListeners` subscribes to
  primitive history length/emptiness instead of the history array (was
  re-registering its webview listener and dispatching per chunk).
  `SafeImg`'s localStorage data-URL cache is bounded to 20 entries with
  quota-failure degradation (was unbounded and threw on quota).
- `f35db1e6` **Desktop smoke repair.** The smoke test could not pass as
  written: its `user-data-dir` path exceeded the 103-char Unix socket
  limit (`ENOTSOCK .../1.12-main.sock`, Electron exits code 1), it assumed
  the layout contribution forces the auxiliary bar visible, it looked for
  the webview as a Playwright page instead of the iframe target it is,
  and the welcome onboarding overlay intercepts input clicks on fresh
  profiles. It now uses a short mkdtemp dir, captures Electron output to
  `logs/electron.log`, opens the panel via the palette, drives the
  webview frame, walks the onboarding to completion, and targets the
  visible ProseMirror editor.

- `7e808a9d`/`99a595aa` **Lazy tokenizers + dead-code deletion.** Llama
  tokenizer construction (vocab decode) and the async-encoder worker pool
  are now lazy (first use), and `Core.dispose` terminates the pool
  (`cleanupAsyncEncoders` previously had 0 callers). Deleted:
  `TokensBatchingService` (flush was a no-op delete — nothing was ever
  sent), `GPTAsyncEncoder` + `tiktokenWorkerPool.mjs` (test-only),
  `MCPManagerSingleton.createConnection` (prod path is `setConnections`),
  and the static `llms/all.ts` provider barrel (57 eager imports; prod
  uses the lazy `providerLoaders` registry, tests retargeted to
  `getLLMClass`).
- `73173f16` **GlobalContext read cache.** Stat-signature-validated
  (bigint ino/mtime/ctime/size) module cache with clone-on-return;
  `update` keeps its lock-held uncached read and refreshes the entry.
  Corrupt files are never cached (recovery path unchanged).
- `2dc199cb` **History workspace filter.** `history/list` accepts
  `workspaceDirectories`, filtered in core before limit/offset (restore
  previously lost workspaces outside the global newest-100 window), and
  core now pages exactly once (the old double-slice dropped `offset`).
- `3cbfb7b4` **shouldIgnore caching.** Directory listings and ignore
  contexts now share the bounded `walkDirCache` (30 s TTL, invalidated on
  workspace file events) instead of uncached IPC per ancestor per file;
  the global `.agentignore` parse is stat-memoized.
- `129c85df`/`d35a84a9` **Upstream chat excision (Tier A).** The
  `chat.shared`, `inlineChat`, and desktop chat contributions are no
  longer imported (46 `BlockStartup`/`BlockRestore` workbench
  contributions plus the eager inline-chat controller no longer run at
  every launch). `agentChatCompat.contribution.ts` registers what core
  features actually depend on: real implementations where self-contained
  (language models + configuration, context picks, network filter, code
  mapper, ignored files, agent sessions, todo list, artifacts, chat
  debug), a functional in-memory language-model-tools registry (Quantum's
  browser tools invoke through it), and inert stubs for chat
  agent/session/editing/widget services whose observable behavior matches
  the product's existing `disableUpstreamAI` posture. Desktop
  smoke passes with **zero** workbench contribution failures.
  Lesson recorded 2026-12-08 (`057146ec`): the
  `MainThreadChatAgents2`/`MainThreadChatDebug` extension-host customers
  were initially excised too — that broke *all* extension activation
  (API-factory creation throws on the missing proxy, killing the
  extension host; welcome-page Clone/SSH buttons went dead), because
  the ext-host counterparts are constructed unconditionally. They are
  restored with inert prompts/customization-harness stubs in compat;
  verified end-to-end (welcome Clone + SSH buttons work, extensions
  activate, no proxy errors in a fresh-profile launch).
- `13826e30` Removed unused GUI deps `react-tooltip` and
  `seti-file-icons` (0 prod imports each).
- `bce3c7f8` **Bounded dispose waits.** Window reload/quit previously
  waited on unbounded operations in `Core.dispose`: TTS kill was
  SIGTERM-only with a 5 s timeout, MCP `client.close()` had no timeout,
  terminal kills allowed 5 s/6 s escalation, and the runtime channel
  granted a 7 s grace before terminating a hung worker (during which a
  second worker starts parsing on reload). All are now bounded
  (SIGKILL escalation at 500 ms, MCP close raced at 1 s, pool terminate
  raced at 1 s, dispose-path terminal kills 500 ms/1.5 s, channel grace
  3 s). Measured clean dev reload (no watchers/extensions, fresh
  profile): 4.2 s → **3.8 s** Enter→restored; the bounds matter most
  with real MCP servers/TTS/terminals configured, where the old waits
  compounded. The remaining reload cost in dev is unminified parse +
  watcher CPU contention (9+ watch processes), which packaging removes.
- `8edd97a4` Active-session storage writes are skipped when unchanged
  (was a state-DB write on every history checkpoint, adding flush work
  to `storageService.close()` — the "Saving UI state" shutdown join).
- `d4f3c6df` **Audit fix to the shouldIgnore cache.** The ignore-context
  cache was keyed by directory only, so walks with custom default
  ignores (`lsTool`'s empty override, local assistants) could receive
  another walk's cached context for up to 30 s. Contexts are now cached
  per defaults-object identity (WeakMap), with a shared TTL-bounded
  standard-defaults singleton for the common path; regression test in
  `walkDir.vitest.ts` covers both orders.
- `4821ae84`–`9b0ad41b` **Cleanup round 3 + first packaged build.**
  Fixed dead-on-arrival `quantum-project-tree`/`quantum-timeline`
  (`activationEvents: []` removed; both verified activating live),
  single-sourced the IDE op catalog (54 ops in `shared/`, drift deleted,
  compile-time sync assertion), deduped webview ack plumbing
  (`AgentWebviewBridge`) and browser page helpers, removed orphaned
  `@types` devDeps, added `--extensions` smoke mode, fixed the
  packaging-blocking dynamic `localize2` in loop-registered actions,
  and completed the first end-to-end packaged build (see Remaining
  item 5). Browser-tool invocation through the compat LM-tools registry
  verified live (scripted mock tool call opens a real page in the
  integrated browser).

## Remaining structural work (not done here, deliberately)

1. **Hybrid driver migration (Phase 5).** Moving the turn driver and
   session store out of the webview into the worker/native side remains
   the largest structural item. The `IAgentSessionStore` seam exists, but
   it leaks an `AbortController` and the tool thunks still take the Redux
   dispatch pair. Attempting this in the same pass as the hot-path fixes
   would have mixed high-risk ownership changes (session history is user
   data) with measured, low-risk wins. React itself was not the measured
   bottleneck; per-chunk dispatch/render work in our code was.
2. **Transcript virtualization.** No windowing exists for the transcript,
   @-mention, model, or history lists. With frame-throttled dispatch this
   is the next lever for very long threads, but variable-height markdown
   rows make naive windowing risky for autoscroll/find; `content-visibility`
   was rejected for the same reason (scroll-height estimation jumps).
3. **Electron/VS Code base.** Decision (2026-12-08): do not pursue
   upstream rebases as the evolution strategy — Quantum evolves its own
   layers on the 1.121 base instead (chat excision, compat registrations,
   and dependency diet above are that strategy in action). Honest risk
   note: pinned Electron 39.8.8 reached end of life in May 2026
   (39.8.10 final; supported lines are 43–45), so security fixes in newer
   Chromium/Electron will not arrive without eventually moving the base.
   That remains a future, separately-planned migration if the risk
   acceptance changes — it is not bundled with performance work.
4. **History I/O depth.** Saves still rewrite the whole transcript
   synchronously (now compact JSON, checkpoint cadence raised, workspace
   filtering pushed into `list`). An append/journal format and a
   metadata index for `history/list` (currently parses all sessions)
   remain open.
5. **Release packaging — DONE (2026-12-08).** `gulp
   vscode-darwin-arm64-min` succeeds end-to-end; the packaged app
   (869 MB) ships zero sourcemaps under `out/agent`, and a packaged-build
   probe verifies cold launch, a full mock agent turn, and window reload
   (2.4 s to restored, 3.0 s to agent-input-ready, vs 3.8 s in dev).
   Packaging also caught a pre-existing release blocker: dynamic
   `localize2` keys in loop-registered Agent actions broke the NLS
   plugin's static evaluation — fixed with plain localized-string titles
   (`f3c77ca9`).

## Make-it-ours roadmap (next slices, in order)

1. **Single-source the IDE catalog — DONE (`c9210fee`).** `IDE_OPERATIONS`
   const array lives in `shared/ideOperations.ts` (54 ops; the 3
   protocol-only ops with zero callers — `isTelemetryEnabled`,
   `reportError`, `closeSidebar` — and the declaration-only
   `getExternalUri` were deleted). The host derives its set from the
   const and a compile-time assertion fails the build on drift either
   direction. Switch bodies remain hand-written (they differ per op).
2. **Ack plumbing dedup — DONE (`c9210fee`).** `AgentWebviewBridge`
   owns invocation tracking, capped ack sets, native-then-runtime
   dispatch, and done/error replies for both pane and settings;
   pane-only queueing/`requestGui` and the settings `configUpdate` ack
   gate stay caller-specific via options.
3. **Browser helpers dedup — DONE (`f3c77ca9`).** `toSharingState` /
   `getOpenPageSummaries` extracted to `agentBrowserHelpers.ts`.
   (Command strings also exist in `browserView/common/agentBridge.ts`
   outside the agent tree — unchanged.)
4. **Transcript virtualization** (item 2 above) — after the driver
   migration decision, since windowing interacts with find/autoscroll.
5. **Hybrid driver migration** (item 1 above).
6. **Dependency diet (mostly done in `1afa2c86`):** core runtime
   duplicates (`follow-redirects`, `http(s)-proxy-agent`, `shell-quote`,
   `jsdom`) removed, `dotenv` moved to devDependencies, GUI
   `@tiptap/extension-mention` removed. Remaining candidates, each
   needing a build+test verification after removal: orphaned
   `@types/follow-redirects`/`@types/shell-quote` in core
   devDependencies, `onnxruntime-common`/`onnxruntime-web` devDeps
   (duplicates of `@xenova/transformers`' own transitive deps — verify
   the embeddings path after removal), GUI `@types/diff`
   (type-only; confirm with `tsc` after removal). Do **not** remove
   `yaml` (Vite alias for agent-config) or `onnxruntime-node` (copied as
   native binaries by packaging).
7. **Quantum extensions audit — DONE for activation (`4821ae84`):**
   `quantum-project-tree` and `quantum-timeline` declared explicit
   `activationEvents: []`, which suppresses all implicit activation —
   both were dead on arrival. Removed the field; verified live
   (project-tree activates `onCommand`, timeline activates
   `onView:quantumTimeline.commits` with SCM sections rendering).
   Remaining extension decisions are product calls, not defects.
8. **Packaged release build — DONE** (see Remaining item 5).
9. **Sessions-window tree excision (optional):** `src/vs/sessions`
   entrypoint is disabled by `disableUpstreamAI` but still bundled;
   removing it touches build bundling (`buildfile.ts`,
   `gulpfile.vscode.ts`) for build-time savings only. Low priority.
10. **Extensions-enabled smoke coverage — DONE (`8db7ce68`):**
    `test-agent-smoke.js --extensions` launches with built-ins enabled
    and asserts clean DI/proxy logs. Run both modes after workbench
    startup changes.

## How to measure next

- `npm run perf` (`scripts/code-perf.js`), *Developer: Startup Performance*
  and *Developer: Open Process Explorer* in a lagging session.
- `npm run perf:chat` / `perf:chat-leak` (chat simulation regression and
  leak scripts under `scripts/chat-simulation/`).
- `npm run smoke:agent` for the desktop turn smoke (screenshots are the
  proof artifact; `--keep-data` retains the run dir).
- Runtime RSS per process (main/renderer/shared/worker/webview) still
  needs a captured profile before any memory claim is made.
