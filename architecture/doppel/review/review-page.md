# Review page

```mermaid
flowchart TD
  Designer[/Reviewer/]
  ReviewServer[Review server]
  DiagramModel[Diagram model]
  LayoutEngine[Layout engine]
  %% detail: doppel/review/review-page/review-app
  %% type: Web app
  ReviewApp[Review app]
  %% detail: doppel/review/review-page/diagram-drawing
  %% type: Function
  DiagramDrawing[Diagram drawing]
  %% type: Function
  GhostMode[Ghost mode]
  %% type: Function
  Appearance[Appearance and themes]
  %% detail: doppel/review/review-page/boo
  %% type: Function
  Boo[Boo]
  Designer -->|inspects, edits, approves| ReviewApp
  ReviewApp -->|state, drafts, approve, asks| ReviewServer
  ReviewServer -->|files, versions, code map| ReviewApp
  ReviewApp -->|parses and prints Mermaid| DiagramModel
  ReviewApp -->|asks for positions and routes| LayoutEngine
  LayoutEngine -->|positions, routes| ReviewApp
  ReviewApp -->|model and layout to draw| DiagramDrawing
  DiagramDrawing -->|drawn diagram| ReviewApp
  DiagramDrawing -->|asks for positions and routes| LayoutEngine
  DiagramDrawing -->|colours, link styles| Appearance
  ReviewApp -->|ghost ask, blocks drawn| GhostMode
  GhostMode -->|sketched blocks and links| ReviewApp
  GhostMode -->|ghost asks| ReviewServer
  ReviewServer -->|where it went, or a hint| GhostMode
  ReviewApp -->|chosen theme and options| Appearance
  ReviewApp -->|starts, feeds pointer| Boo
```

| Element | Responsibility | Requirements | Status | Code |
|---|---|---|---|---|
| Designer | Reviewer, drawn in the overview; the other end of a line. | R2 R3 | approved | - |
| ReviewServer | Serves the review page and its local API: loads architecture, proposals, drafts, trace and layouts, saves approvals, records version history and the baseline, and hands generation tasks to Kiro. Keeps each design request with the version it leads to, lists the commits behind each changed block, and says in Compare what a file's change did by function (new, changed, gone). Tracks code Kiro builds from a spec's tasks, and retries Kiro where drift remains. Builds the request each Ghost mode ask sends Kiro (bin/ghost-request.mjs), kept apart so the evaluation harness sends exactly what the page does. An emptied layout deletes its file instead of saving {}, so automatic arrangements go to each person's layout-auto, not the shared .doppel/layout, and opening the review changes no tracked file. Reports when each file was last written with the code map, so the page can tell code written after a proposal from code it answers. Keeps a version's code in step: a commit that saves exactly the code a version was approved with becomes the version's code (dev/history.mjs). Reports when each file was last written with the code map, so the page can tell code written after a proposal from code it answers. Keeps a version's code in step: a commit that saves exactly the code a version was approved with becomes the version's code (dev/history.mjs). | R1 R3 R5 R6 R8 | approved | - |
| DiagramModel | Parses and prints the Mermaid and table format into elements, links, groups, requirements and platform boxes, and checks diagram size limits, changes between versions (a version may be a Ghost draft, not recorded) and code markers. | R1 R3 R4 R8 | approved | - |
| LayoutEngine | Places blocks and routes links: its own layered engine and ELK, both measured and the clearest kept, plus buses, ports, labels, link routes and fitting to the pane. Lays out state machines and activities with ELK (one track per transition), routes hand-moved lines the way ELK does, and straightens lines between blocks that are nearly level. | R4 | approved | - |
| ReviewApp | The review page itself: holds the open diagrams, tabs, selection, dragging and renaming, the version, Compare, drift and Code panels, saves approvals and layouts through the server, and wires the other parts together. Opens an HTML shell served by Vite or the plain server. | R1 R2 R3 R4 R6 R8 | approved | index.html, vite.config.ts, public/, src/main.ts, test/overlay.test.ts, test/declares-only.test.ts |
| DiagramDrawing | Draws a diagram as SVG: blocks, links, frames, buses and proposal styling, plus state machines, sequences and activities with their folded exits, and blocks used throughout or linked to nothing. | R1 R4 | approved | src/ui/render.ts, src/ui/render-dynamic.ts, src/core/sequence.ts, src/core/state.ts, src/core/state-fold.ts, src/core/shared-blocks.ts, test/render*.test.ts, test/sequence.test.ts, test/state.test.ts, test/activity.test.ts, test/state-fold.test.ts, test/shared-blocks.test.ts, test/compare-drawing.test.ts |
| GhostMode | Ghost mode: draws a new diagram or a block's inside with Kiro's suggestions, working out what to ask and how a block opens (components, or behaviour for a single module). Generating inside a block runs block after block under a progress bar (done of asked, the block Kiro is on, elapsed time) with a Stop that drops the blocks not yet asked. | R1 R4 | approved | src/ui/ghost.ts, src/core/ghost.ts, src/core/inner.ts, test/ghost.test.ts, test/inner.test.ts, test/inner-kind.test.ts, test/ghost-request.test.ts |
| Appearance | The look: the Kiroween Night dark theme, colour and link-style choices, and the stylesheets generated from them. | R2 | approved | src/ui/style.css, src/ui/theme-kiroween.css, src/core/appearance.ts, src/core/theme.ts, bin/gen-theme.mjs, test/appearance.test.ts, test/theme.test.ts |
| Boo | A small ghost that wanders, flees a chasing pointer and haunts once. | R2 | approved | src/ui/boo.ts, src/core/boo.ts, test/boo.test.ts |
