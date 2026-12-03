# doppel/review/layout-engine/line-routing/route-shapes.activity

```mermaid
flowchart TD
  %% id: start
  start((start))
  %% id: direct
  %% at: if (!pathHitsAny([start, end], obstacles)) {
  Direct{Straight line between the two boxes clear?}
  %% id: straight
  %% at: return { points: [start, end], curved: !level };
  Straight[Draw the straight line, curved unless the boxes line up]
  %% id: elbow
  %% at: const { horizontal, start, end, out, into } = legs(from, to, flow);
  Elbow[Elbow route: leave one side, arrive at the opposite]
  %% id: candidates
  %% at: const candidates = [
  Candidates[List channels: planned, midpoint, either end, outside every obstacle]
  %% id: try
  %% at: for (const channel of candidates) {
  Try[Take the next channel and build the route through it]
  %% id: clear
  %% at: if (!pathHitsAny(points, obstacles)) return points;
  Clear{Route clear of every obstacle?}
  %% id: nudge
  %% at: return nudgeClearOfBoxes(build(channel ?? (horizontal ? (out.x + into.x) / 2 : (out.y + into.y) / 2)), obstacles);
  Nudge[Build the midpoint route and shove its middle segments clear]
  %% id: pass
  %% at: for (let pass = 0; pass < 3; pass++) {
  Pass[Up to three passes over the middle segments]
  %% id: blocking
  %% at: if (!blocking.length) continue;
  Blocking{Segment cuts through a box?}
  %% id: slide
  %% at: if (cost < bestCost) { bestCost = cost; best = v; }
  Slide[Move it to the side with fewest hits, then the shortest move]
  %% id: moved
  %% at: if (!moved) break;
  Moved{Anything moved this pass?}
  %% id: square
  %% at: return squareUp(pts, points);
  Square[Put a corner into every slanted stretch]
  %% id: end
  endNode((end))
  start --> Direct
  Direct -->|yes| Straight --> endNode
  Direct -->|no| Elbow --> Candidates --> Try --> Clear
  Clear -->|yes| endNode
  Clear -->|no, more channels| Try
  Clear -->|no, none left| Nudge --> Pass --> Blocking
  Blocking -->|yes| Slide --> Moved
  Blocking -->|no| Moved
  Moved -->|yes, passes left| Pass
  Moved -->|no| Square --> endNode
```
