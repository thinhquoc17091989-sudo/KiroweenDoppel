# Layout and parser cases

Small, deliberately awkward diagrams in the three dynamic dialects. Each one exists to
break something specific: either a corner of the grammar in `src/core/*.ts`, or a shape
that the first cut of the renderer drew wrong. They are fixtures, not architecture — they
belong to `test/layout-cases.test.ts`, not to any project's `architecture/` folder.

To look at one in the app rather than in a test, copy it into a scratch project's
`architecture/` folder and run `npx doppel --root <that project>`.

| File | Grammar it exercises | Layout it breaks |
| --- | --- | --- |
| `skip-rank.activity.md` | `state` declarations with aliases, `<<decision>>` branches, `-[dashed]->` proposed edges, `[*]` start / end | A branch that jumps two ranks straight to `end`. Drawn as one straight line it ran *through* the decision below it — this is the shape in the first screenshot. |
| `retry-loop.activity.md` | valid Mermaid outside Doppel's subset (`skinparam`, `note`, a styled arrow) dropped without taking the rest of the file with it | A back edge (retry) plus a rank-skipping forward edge in the same graph. |
| `three-way-triage.activity.md` | unquoted names, missing `as` alias (auto-derived), multi-id `' req:` | One decision, three guards, all long. Midpoint captions piled up into one smear. |
| `merge-and-rejoin.activity.md` | `' status: modified`, an edge whose source is declared after its target | Two branches converging on one action: the arrowheads have to fan across its top edge instead of stacking on one point. |
| `escalating-alarm.state.md` | `[*]` as both initial and final, a self-transition, a back transition, `-[dashed]->` | A loop that has to bow outside the column rather than overdraw the forward path. |
| `forecast-fetch.seq.md` | `->` and `-->` arrows, `' req:` on messages | Long captions over non-adjacent lifelines: the column gap has to grow for the caption that crosses it. |
| `retry-with-self-call.seq.md` | a self-message, a right-to-left reply | A self-message needs a taller row and room to the right of its own lifeline. |

Every file here is checked by `test/layout-cases.test.ts` for three things: it parses, it
round-trips through the printer unchanged, and the renderer draws every node and edge in
it without a route crossing a box that is not one of its own endpoints.

They are also checked by `test/samples.test.ts` for a fourth: that they stay readable by
**stock Mermaid**, not just by Doppel. Every file here renders in the real Mermaid jar —
that is a hard requirement for anything shipped as an architecture file, since it is going
to be pasted into whatever viewer the reader already has.
