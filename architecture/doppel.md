# doppel

```mermaid
flowchart TD
  Designer[/Reviewer/]
  ReviewPage[/Review page/]
  ReviewServer[Review server]
  DiagramModel[Diagram model]
  LayoutEngine[Layout engine]
  Cli[Doppel CLI and setup]
  KiroBridge[Kiro CLI bridge]
  McpServer[MCP server]
  DriftTrace[Drift and trace]
  Extension[IDE extension]
  Files[(Project files)]
  Kiro[[Kiro agent]]
  Designer -->|inspects, edits, approves| ReviewPage
  Designer -->|installs, opens| Extension
  ReviewPage -->|parses and prints Mermaid| DiagramModel
  ReviewPage -->|asks for positions and routes| LayoutEngine
  ReviewPage -->|state, drafts, approve| ReviewServer
  ReviewServer -->|reads and writes| Files
  ReviewServer -->|parses designs| DiagramModel
  ReviewServer -->|drift and coverage| DriftTrace
  ReviewServer -->|sends tasks| KiroBridge
  Extension -->|starts server, opens window| ReviewServer
  Extension -->|sends prompts| Kiro
  Cli -->|writes steering, hooks, MCP config| Files
  Cli -->|starts| ReviewServer
  KiroBridge -->|runs agent| Kiro
  Kiro -->|check_drift, publish_proposal| McpServer
  McpServer -->|proposals and checks| Files
  McpServer -->|checks diagram size| DiagramModel
  McpServer -->|drift report| DriftTrace
  Kiro -->|writes code and draft| Files
  DriftTrace -->|reads architecture, writes trace.json| Files
```

| Element | Responsibility | Requirements | Status | Code |
|---|---|---|---|---|
| Designer | The person who reviews, edits and approves the architecture. | R2 R3 | approved | - |
| ReviewPage | Draws the diagram and its proposals in the browser, handles selection, dragging, renaming, ghost suggestions, state, sequence and activity views, and the version and drift panels. Opens empty, saying so, when no project server answers (it carries no bundled sample). Shows code changed since approval as a callout with per-block counts, and names the Kiro CLI a request will go to. | R1 R2 R4 R6 R8 | approved | index.html, vite.config.ts, public/, src/main.ts, src/ui/**, src/core/ghost.ts, src/core/appearance.ts, src/core/inner.ts, src/core/sequence.ts, src/core/state.ts, test/render*.test.ts, test/ghost.test.ts, test/appearance.test.ts, test/inner.test.ts, test/sequence.test.ts, test/state.test.ts, test/activity.test.ts, test/overlay.test.ts |
| ReviewServer | Serves the review page and its local API: loads architecture, proposals, drafts, trace and layouts, saves approvals, records version history and the baseline, and hands generation tasks to Kiro. | R1 R3 R5 R6 R8 | approved | dev/**, bin/review-server.mjs, bin/serve.mjs, bin/open-review.mjs, src/core/review.ts, test/review.test.ts, test/history.test.ts, test/draft.test.ts, test/generate-handoff.test.ts |
| DiagramModel | Parses and prints the Mermaid and table format into elements, links, groups, requirements and platform boxes, and checks diagram size limits, changes between versions and code markers. | R1 R3 R4 R8 | approved | src/core/mermaid.ts, src/core/mermaid-dsl.ts, src/core/mermaid-edges.ts, src/core/model.ts, src/core/paths.ts, src/core/proposals.ts, src/core/platform.ts, src/core/packs.ts, src/core/markers.ts, src/core/match.ts, src/core/limits.ts, src/core/compare.ts, src/core/changes.ts, src/core/activity.ts, samples/**, test/mermaid.test.ts, test/paths.test.ts, test/platform.test.ts, test/markers.test.ts, test/limits.test.ts, test/compare.test.ts, test/changes.test.ts, test/removed.test.ts, test/samples.test.ts |
| LayoutEngine | Places blocks and routes links: its own layered engine and ELK, both measured and the clearest kept, plus buses, ports, labels, link routes and fitting to the pane. | R4 | approved | src/core/layout.ts, src/core/flow.ts, src/core/fit.ts, src/core/elk.ts, src/core/auto.ts, src/core/geometry.ts, src/core/labels.ts, src/core/ports.ts, src/core/rank.ts, src/core/bus.ts, src/core/keep-routes.ts, src/core/connect-points.ts, src/core/route.ts, src/core/spread.ts, src/core/stubs.ts, test/auto.test.ts, test/bus.test.ts, test/connect-points.test.ts, test/flow-invariants.test.ts, test/keep-routes.test.ts, test/layout-*.test.ts, test/ports-and-flow.test.ts, test/rank.test.ts, test/rearrange.test.ts, test/route.test.ts, test/spread.test.ts, test/tidy-route.test.ts, test/sequence-layout.test.ts, test/render-dynamic.test.ts |
| Cli | The doppel command: init writes steering, hooks and MCP registration without overwriting the project's own, imports spec designs, and opens the review. Its hooks use only trigger names Kiro knows, including one that runs when the agent stops. | R7 | approved | bin/doppel.mjs, bin/init.mjs, bin/import-design.mjs, bin/proposals-template.mjs, bin/sync-own-kiro.mjs, src/core/spec-import.ts, test/init.test.ts, test/import-design.test.ts, test/spec-import.test.ts, test/hooks.test.ts |
| KiroBridge | Finds and runs the Kiro CLI agent and its hook so the review page can send tasks to Kiro and see acknowledgements. | R5 R7 | approved | bin/cli-agent.mjs, bin/cli-bridge.mjs, bin/cli-hook.mjs, test/cli-agent.test.ts, test/cli-bridge.test.ts, test/which-cli.test.ts |
| McpServer | Gives Kiro the check_drift, check_diagrams and publish_proposal tools, and publishes a checked draft to the proposals file. | R1 R4 R6 | approved | mcp/server.mjs, mcp/publish.mjs, mcp/arch-files.mjs, test/mcp-server.test.ts |
| DriftTrace | Records generated code per block in trace.json from the @doppel markers, maps code files to blocks, and reports drift, stale blocks and moved code against the baseline. | R5 R6 | approved | mcp/update-trace.mjs, mcp/check-drift.mjs, mcp/codemap.mjs, src/core/codemap.ts, src/core/trace.ts, test/trace.test.ts, test/codemap.test.ts |
| Extension | The VS Code and Kiro extension: starts the review server, opens the review in a window, sets up a project, and sends prompts to Kiro chat. | R7 | approved | extension/**, test/extension-*.test.ts |
| Files | The project's own files: approved diagrams in architecture/, proposals.md, .doppel/ (draft, history, layouts, baseline), trace.json, and .kiro/ steering and hooks. | R3 R5 R8 | approved | architecture/, proposals.md, .doppel/, .kiro/ |
| Kiro | The AI agent that proposes designs and generates code and tests. Not built here. | R1 R5 | approved | - |

| Requirement | Statement |
|---|---|
| R1 | Kiro proposes an architecture as Mermaid, and proposed, modified and removed blocks are shown inside the approved diagram. |
| R2 | A reviewer can inspect, describe, move, add and remove blocks and links in the browser, offline. |
| R3 | Approve writes the diagram to architecture/ as Markdown with a Mermaid flowchart and an attributes table. |
| R4 | Large designs are split into levels and arranged readably (subsystem frames, buses, zoom, automatic layout). |
| R5 | Code and tests generated per approved block carry @doppel markers and are recorded in trace.json with their requirements. |
| R6 | Drift (code without a block, a block without code, stale blocks, changed code) is reported to the person and to Kiro through the check_drift tool. |
| R7 | Doppel installs into any project (steering, hooks, MCP registration, CLI agent) and into VS Code or Kiro as an extension. |
| R8 | Design history and a baseline are kept so any version can be compared with another. |
