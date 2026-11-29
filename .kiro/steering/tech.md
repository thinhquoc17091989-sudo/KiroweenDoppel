# Doppelgeist: tech steering

- TypeScript, Node 22.6 or newer (it strips types itself), Vite for the review page, Vitest
  for tests, fast-check for property-based tests of the Mermaid parse and print round trip.
- Architecture files are Mermaid flowcharts in Markdown (`architecture/**/*.md`), each with an
  attributes table (Element, Responsibility, Requirements, Status, Code). State, sequence and
  activity views sit beside them as `*.state.md`, `*.seq.md`, `*.activity.md`.
- Layout: Doppelgeist's own engine and ELK (`elkjs`), measured and the clearest kept (`src/core/auto.ts`).
  Mermaid itself renders the "Stock Mermaid" view.
- Kiro integration: steering, hooks and the `doppel` CLI agent written by `bin/init.mjs`; the
  MCP server `mcp/server.mjs` (`@modelcontextprotocol/sdk`); the VS Code / Kiro extension in
  `extension/`, packed by `extension/build.mjs` into a `.vsix`.
- The Node side (CLI, review server, MCP server, hooks) loads the core compiled into
  `dist-node/` (`npm run build:node`), because Node does not strip types under `node_modules`.
- Generated metadata: `trace.json` (code generated per element), `.doppel/` (snapshots,
  version history, layouts, baseline). Everything else is plain text.
