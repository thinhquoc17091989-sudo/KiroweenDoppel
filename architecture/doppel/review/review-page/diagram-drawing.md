# Diagram drawing

```mermaid
flowchart TD
  LayoutEngine[Layout engine]
  %% type: Web app
  ReviewApp[Review app]
  %% type: Function
  Appearance[Appearance and themes]
  %% type: Function
  BlockRenderer[Block diagram renderer]
  %% type: Function
  BehaviourRenderer[Behaviour renderer]
  %% type: Function
  BehaviourDialects[State and sequence dialects]
  %% type: Function
  StateFolding[State folding]
  %% type: Function
  SharedFrames[Shared and unlinked frames]
  ReviewApp -->|model, layout to draw| BlockRenderer
  BlockRenderer -->|SVG, where each block sits| ReviewApp
  ReviewApp -->|state, sequence or activity text| BehaviourRenderer
  BehaviourRenderer -->|SVG, positions| ReviewApp
  BlockRenderer -->|asks for positions and routes| LayoutEngine
  LayoutEngine -->|positions, routes| BlockRenderer
  BlockRenderer -->|colours, link styles| Appearance
  BehaviourRenderer -->|asks for flow positions and routes| LayoutEngine
  LayoutEngine -->|flow positions, routes| BehaviourRenderer
  BehaviourRenderer -->|box fitting| BlockRenderer
  BehaviourRenderer -->|reads state and sequence text| BehaviourDialects
  BehaviourDialects -->|states, transitions, messages| BehaviourRenderer
  BehaviourRenderer -->|states and exits| StateFolding
  StateFolding -->|frame and drawn-once exits| BehaviourRenderer
  ReviewApp -->|blocks and links| SharedFrames
  SharedFrames -->|used-throughout and unlinked frames| ReviewApp
```

| Element | Responsibility | Requirements | Status | Code |
|---|---|---|---|---|
| LayoutEngine | Places blocks and routes links: its own layered engine and ELK, both measured and the clearest kept, plus buses, ports, labels, link routes and fitting to the pane. Lays out state machines and activities with ELK (one track per transition), routes hand-moved lines the way ELK does, and straightens lines between blocks that are nearly level. | R4 | approved | - |
| ReviewApp | The review page itself: holds the open diagrams, tabs, selection, dragging and renaming, the version, Compare, drift and Code panels, saves approvals and layouts through the server, and wires the other parts together. Opens an HTML shell served by Vite or the plain server. | R1 R2 R3 R4 R6 R8 | approved | - |
| Appearance | The look: the Kiroween Night dark theme, colour and link-style choices, and the stylesheets generated from them. | R2 | approved | - |
| BlockRenderer | Draws a block diagram as SVG: blocks by kind, links, frames, buses, notes, ports and proposal styling (dashed new, amber changed, faded removed), and remembers where it drew each block. | R1 R4 | approved | src/ui/render.ts, test/render.test.ts, test/compare-drawing.test.ts |
| BehaviourRenderer | Draws state machines, activities and sequences as SVG, laid out for reading with one track per transition. | R4 | approved | src/ui/render-dynamic.ts, test/render-dynamic.test.ts |
| BehaviourDialects | Parses and prints Doppelgeist's state and sequence dialects (*.state.md, *.seq.md), with the id, req and status of each state and message. | R1 R3 | approved | src/core/state.ts, src/core/sequence.ts, test/state.test.ts, test/sequence.test.ts, test/activity.test.ts |
| StateFolding | Folds the exits a state machine shares into one frame, drawing each shared exit once. | R4 | approved | src/core/state-fold.ts, test/state-fold.test.ts |
| SharedFrames | Frames blocks that are used throughout and blocks linked to nothing, for the drawing only. | R4 | approved | src/core/shared-blocks.ts, test/shared-blocks.test.ts |
