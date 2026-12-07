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
| Core Vitest | 124 files / 1804 tests | 124 files / 1814 tests |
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
3. **Safe upstream-chat removal.** Requires retiring or replacing the
   dependents listed above (task/debug chat-agent integration,
   language-model tools service, MCP add-context, testing chat tool)
   before the `chat.shared`/`inlineChat` imports can go. Each dependent
   needs an explicit keep/remove decision.
4. **Electron/VS Code rebase.** Pinned Electron 39.8.8 reached end of life
   in May 2026 (39.8.10 final); supported lines at time of writing are
   43–45. The Electron version follows the VS Code snapshot (1.121.x);
   upgrading means rebasing to newer VS Code main — a separate project,
   not a performance fix, and not safe to bundle with the changes above.
5. **History I/O depth.** Saves still rewrite the whole transcript
   synchronously (now compact JSON, checkpoint cadence raised). An
   append/journal format, indexed `history/list` (currently parses all
   sessions before slicing), and a workspace-indexed restore (currently
   can full-load many sessions) remain open.
6. **`GlobalContext` caching.** Settings reads still re-read and re-parse
   the whole file per `get()` call. A stat-validated cache is feasible
   follow-up work with invalidation tests.
7. **Release packaging end-to-end.** `compile-client` + `compile-agent`
   and the desktop smoke pass, but a full packaged build
   (`compile-build` + `minify-vscode` + per-target packaging) has not been
   run since these changes. The stale-map observation above should be
   rechecked in the packaged artifact.

## How to measure next

- `npm run perf` (`scripts/code-perf.js`), *Developer: Startup Performance*
  and *Developer: Open Process Explorer* in a lagging session.
- `npm run perf:chat` / `perf:chat-leak` (chat simulation regression and
  leak scripts under `scripts/chat-simulation/`).
- `npm run smoke:agent` for the desktop turn smoke (screenshots are the
  proof artifact; `--keep-data` retains the run dir).
- Runtime RSS per process (main/renderer/shared/worker/webview) still
  needs a captured profile before any memory claim is made.
