# Doppel

**You draw the architecture. Kiro writes the code and keeps it honest.**

Doppel is a Kiroween 2026 entry. It brings round-trip engineering back: an architecture
diagram that stays in sync with the code, because an AI agent does the syncing.

1. Kiro proposes an architecture as Mermaid. Proposed elements are drawn dashed, inside the
   diagram they change, so there is no separate proposals view to review.
2. You review it in the browser: inspect each element, describe it, drag it where it
   belongs, or add elements of your own. Any diagram can be changed this way.
3. Approve saves the diagram in `architecture/`. Until then every change is tentative.
4. A Kiro hook sees the change and generates one code file and one test file per element.
5. `trace.json` links every element to its requirement, code and test, so drift is visible.
6. A Kiro MCP tool checks for drift between architecture and code, so the agent can fix it.

## Install

Doppel runs against any project. It needs Node 22.6 or newer, because the CLI, the MCP
server and the review page all run locally.

```
npm install -g doppel-0.1.0.tgz
```

## Use it on your project

```
cd your-project
doppel init     # writes .kiro steering, hooks and the MCP server registration
doppel          # opens the review page for this project
```

`doppel init` never overwrites steering you have already written, and it merges its MCP
server into an existing `.kiro/settings/mcp.json` rather than replacing the file. If the
config cannot be parsed it leaves it alone and tells you what to add by hand.

Two things are worth knowing about where files land. Approved diagrams go into
`architecture/`, which Kiro steering feeds to the agent wholesale as the approved design.
Hand-placed positions go to `.doppel/layout/<diagram>.json` instead, committed with the
repo so your team opens a diagram arranged the way you left it, and deliberately kept out
of `architecture/` because pixel coordinates are not design.

## Reading a big architecture

Twenty-four boxes and thirty-eight arrows is a true picture of a system and a useless one.
Three things make it readable, and none of them changes the file:

- **Subsystems.** A `subgraph` in the Mermaid source is a subsystem, and Doppel gives each
  one its own band of the diagram with a frame around it. The grouping comes from the
  design, because only the design knows it — no tool can work out from the arrows that two
  services are "ordering" and a third is not. Steering asks Kiro to write them.
- **Buses.** A fan of plain links across one gap — a gateway calling six services, a store
  four services write to — is drawn as one trunk with a stub per endpoint. Nothing is
  hidden: every endpoint still has its own line into the bus, and the Mermaid file still
  has every link. On the sample dense diagram this merges 14 of 38 links and halves the
  crossings. The `Bus` switch in the toolbar turns it off.
- **Zoom.** The canvas fits the whole diagram by default. `+`, `−` (bottom-right of the
  canvas), the mouse wheel and dragging the background let you get close enough to read a
  block's responsibility, and `Fit` goes back.
- **Links.** Elbow (right-angle) by default; `Curved` in the toolbar switches. Both route
  around boxes.
- **Doppel layout / Stock Mermaid.** The toolbar switch shows the same file drawn by plain
  Mermaid, exactly as GitHub or any Mermaid viewer will show it. Layout controls stand down
  there, because Mermaid places the boxes itself.

Only the first of these is in the file. A bus and a zoom level are how you are looking at
the architecture, not what it says, so neither is saved into `architecture/`.

## Check drift without opening the page

```
node mcp/check-drift.mjs --root path/to/your-project
```

The same answer is available to Kiro as the `check_drift` MCP tool, which is what the hook
calls after generating code.

## Developing Doppel itself

```
npm install
npm test        # the tool's own tests
npm run dev     # the review page against this repo
```

This repository is the tool only. The Node side (CLI, dev server, MCP server) imports a
compiled copy of the core from `dist-node/`, built by `npm run build:node` and rebuilt
automatically on install and before packing. That build exists because Node refuses to
strip TypeScript types for files under `node_modules`, so an installed package cannot load
raw `.ts`.

`samples/plant-watering/` holds the Mermaid fixtures the parser tests run against. It is
an invented plant-watering controller; no real system data is used anywhere.

## License

MIT
