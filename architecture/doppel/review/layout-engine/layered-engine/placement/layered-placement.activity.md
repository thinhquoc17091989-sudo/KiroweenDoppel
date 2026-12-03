# doppel/review/layout-engine/layered-engine/placement/layered-placement.activity

```mermaid
flowchart TD
  %% id: start
  start((start))
  %% id: respected
  %% at: const respected = place(m, false);
  Respected[Place the blocks keeping the order the ordering phase chose]
  %% id: rebuilt
  %% at: const rebuilt = place(m, true);
  Rebuilt[Place them again, re-sorting each column by the pull towards its parents]
  %% id: layers
  %% at: const depth = layers(m);
  Layers[Rank blocks into columns by longest path]
  %% id: bands
  %% at: const band = m.groups.length ? bandOf(m) : null;
  Bands{Does the design declare subsystems?}
  %% id: order
  %% at: orderWithinColumns(columns, m, declOrder, depth, bandRank);
  Order[Order each column to cut crossings: three starting orders, barycentre sweeps, transpose]
  %% id: best-start
  %% at: if (count < bestCount) {
  BestStart{Fewer crossings than the best start so far?}
  %% id: stack
  %% at: ids.forEach((id, i) => y.set(id, y0 + i * (H + GAP_Y)));
  Stack[Stack each column, centred, or each subsystem in its own band of rows]
  %% id: pull
  %% at: for (let pass = 0; pass < 2; pass++) {
  Pull[Two passes: pull each block to the mean height of its parents]
  %% id: resort
  %% at: if (resortByPull) {
  Resort{Re-sort by pull?}
  %% id: separate
  %% at: separate(columns.get(d)!);
  Separate[Push blocks apart until nothing overlaps; inside a band, squeeze it back into its rows]
  %% id: across
  %% at: let x = MARGIN;
  Across[Place each column as wide as its widest block, each gap wide enough for its labels]
  %% id: pick
  %% at: return crossingsOfLayout(m, rebuilt) < crossingsOfLayout(m, respected) ? rebuilt : respected;
  Pick{Rebuilt draws fewer crossings?}
  %% id: keep-rebuilt
  KeepRebuilt[Keep the rebuilt layout]
  %% id: keep-respected
  KeepRespected[Keep the order-respecting layout, also on a tie]
  %% id: end
  endNode((end))
  start --> Respected --> Layers --> Bands
  Bands -->|yes, one slice of rows per subsystem| Order
  Bands -->|no, plain layers| Order
  Order --> BestStart
  BestStart -->|yes, keep this arrangement| Stack
  BestStart -->|no, try the next start order| Order
  Stack --> Pull --> Resort
  Resort -->|yes| Separate
  Resort -->|no| Separate
  Separate -->|second pass| Pull
  Separate -->|done| Across
  Across -->|the rebuilt run, once the first is done| Rebuilt
  Across -->|both runs done| Pick
  Rebuilt --> Layers
  Pick -->|yes| KeepRebuilt --> endNode
  Pick -->|no| KeepRespected --> endNode
```

