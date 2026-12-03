# doppel/review/layout-engine/layered-engine/placement/spread-placement.activity

```mermaid
flowchart TD
  %% id: start
  start((start))
  %% id: empty
  %% at: if (!m.elements.length) return {};
  Empty{Any blocks?}
  %% id: partners
  %% at: const group = partners(m);
  Partners[Gather blocks that call each other into one group of partners]
  %% id: rank
  %% at: const rank = tightenSources(rankByLongestPath(groups, edges), groups, edges);
  Rank[Rank the groups into rows by longest path]
  %% id: run
  %% at: if (ranks[i]!.length === 1 && run.length >= CHAIN_MIN) {
  Run{A run of three or more single-block ranks, each calling the next?}
  %% id: snake
  %% at: rows.push({ ids: (k / per) % 2 ? part.reverse() : part, fixed: true });
  Snake[Lay the run across in rows of at most three, every other row backwards]
  %% id: wide
  %% at: if (n === 2) {
  Wide{Row of six to ten blocks, so it wraps once?}
  %% id: wrap
  %% at: rows.push({ ids: ids.slice(top), fixed: false, under: rows.length - 1 });
  Wrap[Put the extra blocks in a row below, under the gaps of the row above]
  %% id: plain
  %% at: for (let k = 0; k < ids.length; k += per) rows.push({ ids: ids.slice(k, k + per), fixed: false });
  Plain[Keep a row of up to five as it is, split a longer one into even rows]
  %% id: order
  %% at: for (let sweep = 0; sweep < 4; sweep++) {
  Order[Four sweeps: order each free row by the middle of what its blocks link to]
  %% id: gaps
  %% at: const gaps = rows.map((r) => r.ids.map((id, k) => (k === 0 ? 0 : Math.max(GAP_X, labelBetween(r.ids[k - 1]!, id) + 64))));
  Gaps[Make each gap wide enough for the label between neighbours]
  %% id: sweeps
  %% at: for (let sweep = 0; sweep < 8; sweep++) {
  Sweeps[Eight sweeps up and down the rows, moving each block towards the middle of what it links to]
  %% id: kind
  %% at: if (r.under !== undefined) { underGaps(r); continue; }
  Kind{Which kind of row?}
  %% id: under
  %% at: const underGaps = (r: Row) => {
  Under[Centre each block under a gap of the row above]
  %% id: fixed
  %% at: const shift = want.reduce((s, w, k) => s + w - x.get(r.ids[k]!)!, 0) / want.length;
  Fixed[Move a folded run as one, keeping its spacing]
  %% id: free
  %% at: })() : settle(want, r.ids.map((id) => width.get(id)!), gaps[i]!);
  Free[Settle the row: least movement that keeps its order and gaps]
  %% id: place
  %% at: for (const id of r.ids) out[id] = { x: Math.round(x.get(id)! - left + MARGIN), y: MARGIN + i * (H + GAP_Y) };
  Place[Shift to the left margin and give each row its height]
  %% id: none
  NoLayout[Return an empty layout]
  %% id: end
  endNode((end))
  start --> Empty
  Empty -->|no| NoLayout --> endNode
  Empty -->|yes| Partners --> Rank --> Run
  Run -->|yes| Snake --> Order
  Run -->|no| Wide
  Wide -->|yes| Wrap --> Order
  Wide -->|no| Plain --> Order
  Order --> Gaps --> Sweeps --> Kind
  Kind -->|wrapped row| Under --> Place
  Kind -->|folded run| Fixed --> Place
  Kind -->|free row| Free --> Place
  Place --> endNode
```

