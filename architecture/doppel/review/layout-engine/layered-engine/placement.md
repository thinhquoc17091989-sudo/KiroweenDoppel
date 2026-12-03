# Placement

```mermaid
flowchart TD
  %% type: Function
  AutoSelector[Auto selector]
  %% type: Function
  ElkEngine[ELK engine]
  %% type: Function
  Ranking[Ranking]
  %% type: Function
  Geometry[Geometry]
  %% detail: doppel/review/layout-engine/layered-engine/placement/layered-placement.activity
  %% type: Function
  LayeredPlacement[Layered placement]
  %% detail: doppel/review/layout-engine/layered-engine/placement/spread-placement.activity
  %% type: Function
  SpreadPlacement[Spread placement]
  AutoSelector -->|diagram| LayeredPlacement
  LayeredPlacement -->|block positions| AutoSelector
  AutoSelector -->|diagram| SpreadPlacement
  SpreadPlacement -->|block positions| AutoSelector
  ElkEngine -->|block names| LayeredPlacement
  LayeredPlacement -->|block sizes| ElkEngine
  Geometry -->|positions| LayeredPlacement
  LayeredPlacement -->|flow direction, block sizes| Geometry
  LayeredPlacement -->|nodes, edges| Ranking
  Ranking -->|ranks| LayeredPlacement
  SpreadPlacement -->|nodes, edges| Ranking
  Ranking -->|ranks| SpreadPlacement
  SpreadPlacement -->|block names| LayeredPlacement
  LayeredPlacement -->|block sizes| SpreadPlacement
```

| Element | Responsibility | Requirements | Status | Code |
|---|---|---|---|---|
| AutoSelector | Lays a diagram out several ways, measures each drawing and keeps the clearest, fitted to the pane it is read in. | R4 | approved | - |
| ElkEngine | Lays a diagram out with ELK, which places blocks, gives each line its track and leaves room for labels, then straightens lines between nearly level blocks. | R4 | approved | - |
| Ranking | Ranks nodes by longest path over directed edges, and pulls source nodes next to what they feed. | R4 | approved | - |
| Geometry | Builds what a laid-out diagram looks like: boxes, pills, frames, lines and label sizes, settling links and seating context pills, with no drawing code. | R4 | approved | - |
| LayeredPlacement | Sizes each block, ranks blocks into layers, orders each layer to cut crossings, groups blocks by subsystem, turns the layout top down when the pane is tall, and merges saved positions with new blocks. | R4 | approved | src/core/layout.ts, test/layout-cases.test.ts |
| SpreadPlacement | Spreads a diagram across the screen in rows and chains the way a designer arranges it by hand, instead of one tall column. | R4 | approved | src/core/spread.ts, test/spread.test.ts |
