# Quantum Agent architecture

Quantum Agent is a first-party IDE feature. It is registered by the workbench
and does not use extension activation or an Agent extension manifest. The
existing conversation UI remains a bundled webview.

## Workbench layers

- `workbench/common` contains service identifiers and contracts shared across
  workbench layers. It must not depend on Electron implementations or the GUI.
- `workbench/browser` registers portable workbench contributions: the view
  container, commands, keybindings, settings, and browser integrations.
- `workbench/electron-browser` owns the desktop view pane and renderer-side
  services that communicate with the shared process.
- `workbench/electron-main` owns the per-window Agent worker lifecycle and IPC.
- `workbench/runtime` owns the Node worker entry point, Core source and
  service implementations. Core and services build into the runtime bundle.

The Agent view pane is registered by the desktop entry point. Browser
contributions depend only on contracts from `workbench/common`; they must not
import Electron service implementations.

## Current runtime ownership

- The workbench persists the active session identity, and Core owns transcript
  history on disk. The webview renders a Redux projection and performs
  one-step model and tool execution in `gui/src/redux/thunks`.
- `workbench/runtime/core` owns prompts, tool and MCP implementations, and
  history storage. `workbench/runtime/services` owns provider adapters,
  configuration, fetch, model metadata and terminal policy.
  `workbench/runtime/core/llm/prompting` owns message assembly and the base
  system message (webview re-exports it). `workbench/common/agentTurnPolicy.ts`
  owns shared turn decisions, and `workbench/common/agentSessionStore.ts`
  defines the session-store seam the turn driver operates through.
- `workbench/electron-browser` maps Agent requests to IDE services such as
  editors, files, terminals, SCM, browser views, and secret storage.
- `workbench/electron-main` creates and disposes the worker for each window.
- `workbench/common/agentToolHistory.ts` owns tool lookup and the
  continuation gate. `workbench/common/agentToolBatch.ts` schedules
  independent calls together and serializes writes and terminal calls.
  The webview supplies execution and continuation callbacks.

The workbench routes history list/load/save/delete/clear operations, stores the
active session id, and restores the selected session before passing it to the
webview; Core stores transcript, todo, and plan data. The turn driver
(`gui/src/redux/thunks/streamModelTurn.ts`) performs every session read and
write through `IAgentSessionStore`; `ReduxAgentSessionStore` is the current
backend and a parity suite proves it identical to direct dispatch. The
tool-execution thunks still take the dispatch pair and migrate next. Moving
the chat surface and session mutations into native workbench code remains
unfinished, but the driver is backend-agnostic: a native store implements the
same seam without driver changes.

## Runtime constraints

- Keep Node-only provider and tool dependencies out of the workbench renderer.
- Keep long-running model and tool work off the UI thread.
- Coalesce adjacent runtime stream yields in bounded batches before crossing
  worker IPC; preserve each logical chunk when delivering it to the webview.
- Preserve the per-window worker lifecycle and dispose pending operations when
  its owning window closes.
- On window close, abort outstanding completions and host requests, await Core
  cleanup, then terminate the worker after acknowledgement or a bounded timeout.
- Treat session history and tool approval state as user data; migrate their
  ownership only with compatibility and recovery behavior preserved.
- Preserve the current conversation UI while changing its runtime contract.
- Keep source maps in watch builds; minify the packaged Node runtime without
  emitting maps.

Startup time, memory, and packaged size have not been measured against a
pre-migration baseline. Record those measurements before making performance or
size claims.

## Bundle baseline (2026-11-29, dev build with source maps)

`npm run esbuild` emits `out/agent/meta/esbuild.json`; `npm run
esbuild:visualize` renders it. First recorded baseline:

- `runtime/AgentRuntime.js` 18.3 MB (28.9 MB map), `agentRuntimeWorker.js`
  ~8 KB (worker shell only).
- Largest input groups: `js-tiktoken` 5.5 MB (token counting for
  gpt-family models — the active code path, not dead weight),
  agent core ~1.4 MB, `@google/genai` 0.8 MB, `@xenova/transformers`
  0.8 MB, `zod` 0.7 MB, `@smithy/core` 0.7 MB (AWS SDK chain).
- The former separate package outputs totaled 1.3 MB.
- Core vitest suite: 113 files / 1739 tests in ~43 s; `tsc:check` ~4.5 s.

Cold-start and resident-memory numbers still need an app-level run; use
this bundle data as the size reference point until those are recorded.
