# Flow layout

```mermaid
flowchart TD
  ReviewPage[/Review page/]
  %% type: Function
  LayeredEngine[Layered engine]
  %% type: Function
  OwnFlow[Own flow layout]
  %% type: Function
  ElkFlow[ELK flow layout]
  %% type: Function
  FlowRouting[Flow routing]
  ReviewPage -->|state, activity graph| OwnFlow
  OwnFlow -->|boxes, routes| ReviewPage
  ReviewPage -->|graph, hand-moved boxes| ElkFlow
  ElkFlow -->|boxes, routes| ReviewPage
  ReviewPage -->|moved box| FlowRouting
  FlowRouting -->|re-routed line| ReviewPage
  OwnFlow -->|nodes, edges| LayeredEngine
  LayeredEngine -->|ranks| OwnFlow
  ElkFlow -->|label sizes, shapes| OwnFlow
  ElkFlow -->|line to route| FlowRouting
  FlowRouting -->|route, label spots| ElkFlow
  FlowRouting -->|label sizes| OwnFlow
```

| Element | Responsibility | Requirements | Status | Code |
|---|---|---|---|---|
| ReviewPage | Draws the diagram and its proposals in the browser, handles selection, dragging, renaming, ghost suggestions, state, sequence and activity views, and the version, Compare and drift panels. Offers the Kiroween Night dark theme and Boo, a small ghost that wanders, flees a chasing pointer and haunts once. Frames blocks that are used throughout or linked to nothing, and folds shared state exits into one frame. Opens empty, saying so, when no project server answers (it carries no bundled sample). Shows code changed since approval as a callout with per-block counts, names the Kiro CLI a request will go to, and offers a diagram being drawn in Ghost mode in Compare as a "Ghost draft" before it is published, so a block whose files already exist is not listed as not built yet. | R1 R2 R4 R6 R8 | approved | - |
| LayeredEngine | Doppelgeist's own engine: ranks blocks, places them in layers or spread across the screen, and builds the geometry of boxes, frames, pills and lines. | R4 | approved | - |
| OwnFlow | Ranks the steps or states, places them in rows and routes each line after, with shared types and label sizing for every flow layout, and the rounded line path. | R4 | approved | src/core/flow.ts, test/flow-invariants.test.ts, test/render-dynamic.test.ts, test/sequence-layout.test.ts |
| ElkFlow | Lays out a state machine or activity with ELK, one track per transition, or round its main cycle as a ring. | R4 | approved | src/core/flow-elk.ts, test/self-loops.test.ts |
| FlowRouting | Routes one line between boxes already placed, by ELK's rules, and places its label clear of the others. | R4 | approved | src/core/flow-route.ts |
