# Line routing

```mermaid
flowchart TD
  ReviewPage[/Review page/]
  %% type: Function
  LayeredEngine[Layered engine]
  %% type: Function
  ElkEngine[ELK engine]
  %% detail: doppel/review/layout-engine/line-routing/route-shapes.activity
  %% type: Function
  RouteShapes[Route shapes]
  %% type: Function
  ConnectionPoints[Connection points]
  %% detail: doppel/review/layout-engine/line-routing/keep-routes.activity
  %% type: Function
  KeepRoutes[Keep routes]
  LayeredEngine -->|boxes, obstacles| RouteShapes
  RouteShapes -->|routes| LayeredEngine
  ElkEngine -->|points to smooth| RouteShapes
  RouteShapes -->|paths| ElkEngine
  ElkEngine -->|line ends| ConnectionPoints
  ConnectionPoints -->|slid points| ElkEngine
  ConnectionPoints -->|points| RouteShapes
  RouteShapes -->|path| ConnectionPoints
  ReviewPage -->|moved block, drawn lines| KeepRoutes
  KeepRoutes -->|re-routed lines| ReviewPage
  KeepRoutes -->|layout| LayeredEngine
  LayeredEngine -->|block width| KeepRoutes
```

| Element | Responsibility | Requirements | Status | Code |
|---|---|---|---|---|
| ReviewPage | Draws the diagram and its proposals in the browser, handles selection, dragging, renaming, ghost suggestions, state, sequence and activity views, and the version, Compare and drift panels. Offers the Kiroween Night dark theme and Boo, a small ghost that wanders, flees a chasing pointer and haunts once. Frames blocks that are used throughout or linked to nothing, and folds shared state exits into one frame. Opens empty, saying so, when no project server answers (it carries no bundled sample). Shows code changed since approval as a callout with per-block counts, names the Kiro CLI a request will go to, and offers a diagram being drawn in Ghost mode in Compare as a "Ghost draft" before it is published, so a block whose files already exist is not listed as not built yet. | R1 R2 R4 R6 R8 | approved | - |
| LayeredEngine | Doppelgeist's own engine: ranks blocks, places them in layers or spread across the screen, and builds the geometry of boxes, frames, pills and lines. | R4 | approved | - |
| ElkEngine | Lays a diagram out with ELK, which places blocks, gives each line its track and leaves room for labels, then straightens lines between nearly level blocks. | R4 | approved | - |
| RouteShapes | Decides where a line goes between two boxes, as a curve or an elbow through planned channels clear of other boxes, tidies it and turns it into a path. | R4 | approved | src/core/route.ts, test/route.test.ts, test/tidy-route.test.ts |
| ConnectionPoints | Fixes three connection points on each face of a block, snaps each line end to one and slides a line's end along a face. | R4 | approved | src/core/connect-points.ts, test/connect-points.test.ts |
| KeepRoutes | Re-routes only the lines of a block that was moved and keeps every other line of the drawing. | R4 | approved | src/core/keep-routes.ts, test/keep-routes.test.ts |
