# Layered engine

```mermaid
flowchart TD
  %% type: Function
  AutoSelector[Auto selector]
  %% type: Function
  ElkEngine[ELK engine]
  %% type: Function
  FlowLayout[Flow layout]
  %% type: Function
  LineRouting[Line routing]
  %% type: Function
  LabelsAndPorts[Labels and ports]
  %% type: Function
  Declutter[Buses and stubs]
  %% type: Function
  Ranking[Ranking]
  %% detail: doppel/review/layout-engine/layered-engine/placement
  %% type: Function
  Placement[Placement]
  %% type: Function
  Geometry[Geometry]
  AutoSelector -->|diagram| Placement
  Placement -->|block positions| AutoSelector
  AutoSelector -->|diagram, positions| Geometry
  Geometry -->|boxes, lines, frames| AutoSelector
  ElkEngine -->|block sizes| Placement
  ElkEngine -->|label sizes, link grouping| Geometry
  FlowLayout -->|nodes, edges| Ranking
  Ranking -->|ranks| FlowLayout
  Placement -->|nodes, edges| Ranking
  Ranking -->|ranks| Placement
  Geometry -->|positions, block sizes| Placement
  Placement -->|flow direction, sizes| Geometry
  Geometry -->|boxes, obstacles| LineRouting
  LineRouting -->|routes, paths| Geometry
  Geometry -->|links| Declutter
  Declutter -->|buses| Geometry
  Geometry -->|label asks, pills| LabelsAndPorts
  LabelsAndPorts -->|label spots, pill seats| Geometry
```

| Element | Responsibility | Requirements | Status | Code |
|---|---|---|---|---|
| AutoSelector | Lays a diagram out several ways, measures each drawing and keeps the clearest, fitted to the pane it is read in. | R4 | approved | - |
| ElkEngine | Lays a diagram out with ELK, which places blocks, gives each line its track and leaves room for labels, then straightens lines between nearly level blocks. | R4 | approved | - |
| FlowLayout | Lays out state machines and activities top to bottom, with ELK or its own ranking, and routes each transition and hand-moved line. | R4 | approved | - |
| LineRouting | Decides where each line goes (curve, elbow, channels), fixes each line's connection points on a block, and re-routes only the lines of a moved block. | R4 | approved | - |
| LabelsAndPorts | Places each link's label clear of others, and draws the rest of the system as input and output pills on a subsystem's edge. | R4 | approved | - |
| Declutter | Draws fans of links as one bus with short stubs, and lines that would tangle a dense diagram as labelled stubs. | R4 | approved | - |
| Ranking | Ranks nodes by longest path over directed edges, and pulls source nodes next to what they feed. | R4 | approved | src/core/rank.ts, test/rank.test.ts |
| Placement | Gives each block a size and a place: layers left to right or top down, spread across the screen, merged with saved positions. | R4 | approved | src/core/layout.ts, src/core/spread.ts, test/layout-cases.test.ts, test/spread.test.ts |
| Geometry | Builds what a laid-out diagram looks like: boxes, pills, frames, lines and label sizes, settling links and seating context pills, with no drawing code. | R4 | approved | src/core/geometry.ts, test/layout-clinic.test.ts, test/frame-trim.test.ts, test/settle-links.test.ts |
