# doppel/review

```mermaid
flowchart TD
  Designer[/Reviewer/]
  ReviewPage[/Review page/]
  ReviewServer[Review server]
  DiagramModel[Diagram model]
  %% detail: doppel/review/layout-engine
  LayoutEngine[Layout engine]
  Setup[Setup]
  KiroIntegration[Kiro integration]
  Files[(Project files)]
  Designer -->|inspects, edits, approves| ReviewPage
  ReviewPage -->|parses and prints Mermaid| DiagramModel
  ReviewPage -->|asks for positions and routes| LayoutEngine
  ReviewPage -->|state, drafts, approve| ReviewServer
  ReviewServer -->|reads and writes| Files
  ReviewServer -->|parses designs| DiagramModel
  ReviewServer -->|drift and coverage, tasks| KiroIntegration
  DiagramModel -->|approved-file test| KiroIntegration
  KiroIntegration -->|versions, unchanged answers| ReviewServer
  KiroIntegration -->|diagram checks| DiagramModel
  Setup -->|starts server, opens window| ReviewServer
```

| Element | Responsibility | Requirements | Status | Code |
|---|---|---|---|---|
| Designer | Reviewer, drawn in the overview; the other end of a line. | R2 R3 | approved | - |
| ReviewPage | Draws the diagram and its proposals in the browser, handles selection, dragging, renaming, ghost suggestions, state, sequence and activity views, and the version, Compare and drift panels. Offers the Kiroween Night dark theme and Boo, a small ghost that wanders, flees a chasing pointer and haunts once. Frames blocks that are used throughout or linked to nothing, and folds shared state exits into one frame. Opens empty, saying so, when no project server answers (it carries no bundled sample). Shows code changed since approval as a callout with per-block counts, names the Kiro CLI a request will go to, and offers a diagram being drawn in Ghost mode in Compare as a "Ghost draft" before it is published, so a block whose files already exist is not listed as not built yet. | R1 R2 R4 R6 R8 | approved | index.html, vite.config.ts, public/, src/main.ts, src/ui/**, src/core/ghost.ts, src/core/appearance.ts, src/core/inner.ts, src/core/sequence.ts, src/core/state.ts, src/core/theme.ts, src/core/boo.ts, src/core/shared-blocks.ts, src/core/state-fold.ts, bin/gen-theme.mjs, test/boo.test.ts, test/render*.test.ts, test/ghost.test.ts, test/appearance.test.ts, test/inner.test.ts, test/sequence.test.ts, test/state.test.ts, test/activity.test.ts, test/overlay.test.ts, test/compare-drawing.test.ts, test/declares-only.test.ts, test/ghost-request.test.ts, test/inner-kind.test.ts, test/shared-blocks.test.ts, test/state-fold.test.ts, test/theme.test.ts |
| ReviewServer | Serves the review page and its local API: loads architecture, proposals, drafts, trace and layouts, saves approvals, records version history and the baseline, and hands generation tasks to Kiro. Keeps each design request with the version it leads to, lists the commits behind each changed block, and says in Compare what a file's change did by function (new, changed, gone). Tracks code Kiro builds from a spec's tasks, and retries Kiro where drift remains. | R1 R3 R5 R6 R8 | approved | dev/**, bin/review-server.mjs, bin/serve.mjs, bin/open-review.mjs, src/core/review.ts, src/core/code-symbols.ts, test/built-code.test.ts, test/review.test.ts, test/history.test.ts, test/draft.test.ts, test/generate-handoff.test.ts, test/code-anchor.test.ts, test/code-symbols.test.ts, test/commits.test.ts, test/delete-diagram.test.ts |
| DiagramModel | Parses and prints the Mermaid and table format into elements, links, groups, requirements and platform boxes, and checks diagram size limits, changes between versions (a version may be a Ghost draft, not recorded) and code markers. | R1 R3 R4 R8 | approved | src/core/mermaid.ts, src/core/mermaid-dsl.ts, src/core/mermaid-edges.ts, src/core/model.ts, src/core/paths.ts, src/core/proposals.ts, src/core/platform.ts, src/core/packs.ts, src/core/markers.ts, src/core/match.ts, src/core/limits.ts, src/core/compare.ts, src/core/changes.ts, src/core/activity.ts, samples/**, test/mermaid.test.ts, test/paths.test.ts, test/platform.test.ts, test/markers.test.ts, test/limits.test.ts, test/compare.test.ts, test/changes.test.ts, test/removed.test.ts, test/samples.test.ts, test/separate-platform.test.ts |
| LayoutEngine | Places blocks and routes links: its own layered engine and ELK, both measured and the clearest kept, plus buses, ports, labels, link routes and fitting to the pane. Lays out state machines and activities with ELK (one track per transition), routes hand-moved lines the way ELK does, and straightens lines between blocks that are nearly level. | R4 | approved | src/core/layout.ts, src/core/flow.ts, src/core/fit.ts, src/core/elk.ts, src/core/auto.ts, src/core/geometry.ts, src/core/labels.ts, src/core/ports.ts, src/core/rank.ts, src/core/bus.ts, src/core/keep-routes.ts, src/core/connect-points.ts, src/core/route.ts, src/core/spread.ts, src/core/stubs.ts, src/core/flow-elk.ts, src/core/flow-route.ts, src/core/unjog.ts, test/auto.test.ts, test/bus.test.ts, test/connect-points.test.ts, test/flow-invariants.test.ts, test/keep-routes.test.ts, test/layout-*.test.ts, test/ports-and-flow.test.ts, test/rank.test.ts, test/rearrange.test.ts, test/route.test.ts, test/spread.test.ts, test/tidy-route.test.ts, test/sequence-layout.test.ts, test/render-dynamic.test.ts, test/frame-trim.test.ts, test/self-loops.test.ts, test/settle-links.test.ts, test/unjog.test.ts |
| Setup | Setup, drawn in the overview; the other end of a line. | R7 | approved | - |
| KiroIntegration | Kiro integration, drawn in the overview; the other end of a line. | R5 R6 | approved | - |
| Files | Project files, drawn in the overview; the other end of a line. | R3 R5 R8 | approved | - |
