# Layout engine

```mermaid
flowchart TD
  ReviewPage[/Review page/]
  %% type: Function
  AutoSelector[Auto selector]
  %% detail: doppel/review/layout-engine/layered-engine
  %% type: Function
  LayeredEngine[Layered engine]
  %% type: Function
  ElkEngine[ELK engine]
  %% detail: doppel/review/layout-engine/flow-layout
  %% type: Function
  FlowLayout[Flow layout]
  %% detail: doppel/review/layout-engine/line-routing
  %% type: Function
  LineRouting[Line routing]
  %% type: Function
  LabelsAndPorts[Labels and ports]
  %% type: Function
  Declutter[Buses and stubs]
  ReviewPage -->|diagram, pane size| AutoSelector
  AutoSelector -->|best drawing| ReviewPage
  ReviewPage -->|state, activity graph| FlowLayout
  FlowLayout -->|boxes, routes| ReviewPage
  ReviewPage -->|moved block| LineRouting
  LineRouting -->|re-routed lines| ReviewPage
  AutoSelector -->|diagram| LayeredEngine
  AutoSelector -->|diagram| ElkEngine
  LayeredEngine -->|drawing| AutoSelector
  ElkEngine -->|drawing| AutoSelector
  AutoSelector -->|dense links| Declutter
  AutoSelector -->|label and port checks| LabelsAndPorts
  LayeredEngine -->|links| LineRouting
  LayeredEngine -->|fans of links| Declutter
  LayeredEngine -->|label spots, pills| LabelsAndPorts
  ElkEngine -->|node sizes, ranks| LayeredEngine
  ElkEngine -->|line shapes| LineRouting
  ElkEngine -->|label spots, pills| LabelsAndPorts
  FlowLayout -->|ranks| LayeredEngine
  Declutter -->|stub label boxes| LabelsAndPorts
```

| Element | Responsibility | Requirements | Status | Code |
|---|---|---|---|---|
| ReviewPage | Draws the diagram and its proposals in the browser, handles selection, dragging, renaming, ghost suggestions, state, sequence and activity views, and the version, Compare and drift panels. Offers the Kiroween Night dark theme and Boo, a small ghost that wanders, flees a chasing pointer and haunts once. Frames blocks that are used throughout or linked to nothing, and folds shared state exits into one frame. Opens empty, saying so, when no project server answers (it carries no bundled sample). Shows code changed since approval as a callout with per-block counts, names the Kiro CLI a request will go to, and offers a diagram being drawn in Ghost mode in Compare as a "Ghost draft" before it is published, so a block whose files already exist is not listed as not built yet. | R1 R2 R4 R6 R8 | approved | - |
| AutoSelector | Lays a diagram out several ways, measures each drawing and keeps the clearest, fitted to the pane it is read in. | R4 | approved | src/core/auto.ts, src/core/fit.ts, test/auto.test.ts, test/rearrange.test.ts |
| LayeredEngine | Doppelgeist's own engine: ranks blocks, places them in layers or spread across the screen, and builds the geometry of boxes, frames, pills and lines. | R4 | approved | src/core/layout.ts, src/core/spread.ts, src/core/rank.ts, src/core/geometry.ts, test/layout-*.test.ts, test/spread.test.ts, test/rank.test.ts, test/frame-trim.test.ts, test/settle-links.test.ts |
| ElkEngine | Lays a diagram out with ELK, which places blocks, gives each line its track and leaves room for labels, then straightens lines between nearly level blocks. ELK, shared with the flow layout, runs in a Web Worker off the page thread, and gives way to the page thread when the worker does not answer in 5 seconds. | R4 | approved | src/core/elk.ts, src/core/unjog.ts, test/unjog.test.ts, src/core/elk-engine.ts |
| FlowLayout | Lays out state machines and activities top to bottom, with ELK or its own ranking, and draws a state machine round its main cycle as a ring only when the ring reads (no line across it, not many more lines than states). Routes each transition and hand-moved line. | R4 | approved | src/core/flow.ts, src/core/flow-elk.ts, src/core/flow-route.ts, test/flow-invariants.test.ts, test/render-dynamic.test.ts, test/sequence-layout.test.ts, test/self-loops.test.ts, test/flow-ring.test.ts |
| LineRouting | Decides where each line goes (curve, elbow, channels), fixes each line's connection points on a block, and re-routes only the lines of a moved block. | R4 | approved | src/core/route.ts, src/core/connect-points.ts, src/core/keep-routes.ts, test/route.test.ts, test/tidy-route.test.ts, test/connect-points.test.ts, test/keep-routes.test.ts |
| LabelsAndPorts | Places each link's label clear of others, and draws the rest of the system as input and output pills on a subsystem's edge. | R4 | approved | src/core/labels.ts, src/core/ports.ts, test/ports-and-flow.test.ts |
| Declutter | Draws fans of links as one bus with short stubs, and lines that would tangle a dense diagram as labelled stubs. | R4 | approved | src/core/bus.ts, src/core/stubs.ts, test/bus.test.ts |
