# Boo

```mermaid
flowchart TD
  %% type: Web app
  ReviewApp[Review app]
  %% type: Function
  BooLayer[Boo layer]
  %% type: Function
  BooMovement[Boo movement]
  ReviewApp -->|starts it, what needs a look| BooLayer
  BooLayer -->|block poked, haunt, calm| ReviewApp
  BooLayer -->|pointer, target, time step| BooMovement
  BooMovement -->|new position, face, haunts| BooLayer
```

| Element | Responsibility | Requirements | Status | Code |
|---|---|---|---|---|
| ReviewApp | The review page itself: holds the open diagrams, tabs, selection, dragging and renaming, the version, Compare, drift and Code panels, saves approvals and layouts through the server, and wires the other parts together. Opens an HTML shell served by Vite or the plain server. | R1 R2 R3 R4 R6 R8 | approved | - |
| BooLayer | Puts Boo on the page in a layer that lets every click through: draws its three faces (happy, nosy, angry), visits the drifted blocks, stranger code, waiting proposals and unbuilt blocks one after another saying why, selects what it pokes on a click, scatters the blocks on screen only when it haunts, and calms on Ctrl+Z. | R2 | approved | src/ui/boo.ts |
| BooMovement | How Boo moves, with no page needed: wanders on its own, flees a pointer that comes near, counts a chase and says when it turns angry and haunts once, circles a target when it has one, and gives each block's scatter. | R2 | approved | src/core/boo.ts, test/boo.test.ts |
