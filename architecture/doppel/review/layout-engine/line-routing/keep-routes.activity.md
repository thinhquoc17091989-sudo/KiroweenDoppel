# doppel/review/layout-engine/line-routing/keep-routes.activity

```mermaid
flowchart TD
  %% id: start
  start((start))
  %% id: find-moved
  %% at: if (b.x !== p.x || b.y !== p.y) moved.add(e.id);
  FindMoved[Find blocks whose box differs from their layout position]
  %% id: size-changed
  %% at: if (!b || !p || b.w !== nodeWidth(e.name)) return null;
  SizeChanged{Block count or width changed?}
  %% id: any-moved
  %% at: if (!moved.size) return null;
  AnyMoved{Did any block move?}
  %% id: links-same
  %% at: if (!m.links.every((_, i) => covered.has(i) || busCarries(drawn, i))) return null;
  LinksSame{Same links drawn, none added or removed?}
  %% id: on-bus
  %% at: if (pts.some((pt) => near(pt, was))) return null;
  OnBus{Moved block sits on a bus?}
  %% id: split-lines
  %% at: const kept = drawn.lines.filter((l) => !touches(l));
  SplitLines[Keep lines not touching a moved block, redo the rest]
  %% id: take-fresh
  %% at: for (const l of fresh.lines) {
  TakeFresh[Take each redone line from the fresh drawing]
  %% id: twice
  %% at: if (l.links.some((i) => keptLinks.has(i)) || keys.has(l.key)) return null;
  Twice{Fresh line draws a kept link again?}
  %% id: all-redrawn
  %% at: if (![...redo].every((i) => now.has(i))) return null;
  AllRedrawn{Every redone link drawn again?}
  %% id: take-boxes
  %% at: const b = fresh.boxes.get(id);
  TakeBoxes[Take each moved block's box from the fresh drawing]
  %% id: frame-grew
  %% at: if (!live && before && after && (before.x !== after.x || before.y !== after.y || before.w !== after.w || before.h !== after.h)) return null;
  FrameGrew{Outer frame changed and the drag is over?}
  %% id: frames
  %% at: return { ...drawn, boxes, lines, frames: grouped ? fresh.frames : drawn.frames };
  Merge[Return the old drawing with new boxes and lines, frames fresh if grouped]
  %% id: afresh
  Afresh[Return null: the caller draws the diagram afresh]
  %% id: end
  endNode((end))
  start --> FindMoved --> SizeChanged
  SizeChanged -->|yes| Afresh
  SizeChanged -->|no| AnyMoved
  AnyMoved -->|no| Afresh
  AnyMoved -->|yes| LinksSame
  LinksSame -->|no| Afresh
  LinksSame -->|yes| OnBus
  OnBus -->|yes| Afresh
  OnBus -->|no| SplitLines --> TakeFresh --> Twice
  Twice -->|yes| Afresh
  Twice -->|no, next line| TakeFresh
  Twice -->|no, done| AllRedrawn
  AllRedrawn -->|no| Afresh
  AllRedrawn -->|yes| TakeBoxes --> FrameGrew
  FrameGrew -->|yes| Afresh
  FrameGrew -->|no| Merge --> endNode
  Afresh --> endNode
```
