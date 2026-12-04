# Doppelgeist for Kiro

**Kiro writes the code. Doppelgeist keeps the architecture true to it.**

![Doppelgeist on a ticket-holds system: the architecture and the requirements a block serves, then Compare between two versions: the report, the diagrams side by side with what changed, and the state machine and sequence each block's code is drawn as](docs/images/doppel.gif)

Doppelgeist is a Kiro extension that turns architecture into something you review, approve and keep:
a living diagram of your system that Kiro proposes, you approve block by block, and Doppelgeist keeps
in step with the code afterwards. It is for teams building with an AI agent, where code now
arrives faster than anyone can review the design behind it.

- **Review a design, not a wall of text.** Kiro's proposals appear inside the diagram they
  change: new blocks dashed, changed ones amber, removed ones faded. Approve or reject each block.
- **Know when the code drifts.** Doppelgeist fingerprints the code of every approved block. When the
  code changes without the design (a teammate, a plain Kiro session, a hotfix), Doppelgeist shows
  which blocks moved and asks Kiro to bring the diagrams up to date.
- **See what changed, and why.** Compare any two versions of the design: requirements word by
  word, which block serves each, what each diagram changed, how the version came about and who
  approved it.

Doppelgeist was built for Kiroween 2026, with Kiro.

## How Doppelgeist uses Kiro

Doppelgeist is built on Kiro's own features. Setting up a project ("Doppelgeist: Set up this project")
writes these into its `.kiro/`, and this repository's own [`.kiro/`](.kiro) is what Doppelgeist was
developed with.

| Kiro feature | What Doppelgeist does with it |
|---|---|
| **Steering** ([`.kiro/steering/architecture.md`](.kiro/steering/architecture.md)) | Teaches Kiro to propose architecture as Mermaid diagrams Doppelgeist can review: subsystems, shared blocks and who uses them, requirements per block, the code each block maps to, and how to bring a diagram up to date from the code. |
| **Hooks in the Kiro IDE** ([`.kiro/hooks/`](.kiro/hooks)) | Check that the design and the code still match before every prompt; open the review when Kiro writes a proposal; ask Kiro to propose the architecture of a spec design it just wrote; generate code and tests for an approved diagram. |
| **Hooks in the Kiro CLI** ([`.kiro/agents/doppel.json`](.kiro/agents/doppel.json)) | The same design-and-code check before every prompt, the review opened when Kiro writes a proposal, and, when Kiro's turn ends, Doppelgeist told that its request arrived and that Kiro is done. Added to any CLI agent with **Doppelgeist: Add hooks to a Kiro CLI agent…**. |
| **MCP server** ([`mcp/server.mjs`](mcp/server.mjs)) | Gives Kiro `publish_proposal` (checks a draft and hands it to the reviewer with its reason), `check_drift`, `check_diagrams` and `list_trace`. |
| **Specs** ([`.kiro/specs/`](.kiro/specs)) | A spec's design becomes a diagram to review. Doppelgeist's own review loop was planned as a Kiro spec. |
| **Custom agent** ([`.kiro/agents/doppel.json`](.kiro/agents/doppel.json)) | Kiro's default agent plus Doppelgeist: a drift report before every prompt, and the review opens when Kiro proposes. |
| **Kiro CLI** | Ghost mode sketches a diagram from a brief, "Ask Kiro to update the diagram" sends the code changes, and Generate asks for code. Each request is typed into a Kiro CLI you can watch. |
| **Kiro IDE extension** | The review lives inside Kiro: open it from the command palette, jump from a diagram to the line of code, and from a file to its block. |

## What it does

- **Proposals in place.** A change Kiro proposes is drawn inside the approved diagram it
  changes, never in a separate view. Approving writes it to `architecture/` as Mermaid, which
  GitHub and any Mermaid viewer render too.
- **Ghost mode.** Draw a new diagram with Kiro sketching it from a one-line brief, or right-click
  a block to have Kiro draw inside it. A block with several modules opens into a component
  diagram; a single module gets its behaviour views instead.
- **Behaviour views.** State machines, sequences and activity flows, laid out for reading.
  Right-click a state, a step or a message to jump to its line of code, which is marked in the
  editor.
- **Code map and drift.** Every file belongs to a block. Doppelgeist notices code that changed since
  approval, new code no block covers, and new uses between blocks that no diagram draws.
- **Compare.** A timeline of the design's versions, each marked as designed first, found in the
  code, or mapped from it, with Kiro's reason and the approver. The report covers requirements
  word by word, blocks, links, and who serves what. Side by side, two versions zoom and move
  together, and changed blocks are filled amber, new ones green. Its Code tab diffs the code
  the two versions stand for (each keeps its git commit), block by block, and says where the
  design and the code moved together, where only the code moved, and where only the design did;
  each file opens its diff inline or side by side in the editor.
- **Traceability.** `trace.json` links each block to the requirements it serves, its code and
  its test, so a requirement can be followed down to a file.
- **Big systems.** Subsystems in frames, blocks everyone uses grouped as shared, fans of links
  drawn as buses, and diagrams that open into the next level down.

## Get started

Doppelgeist needs [Kiro](https://kiro.dev) and Node.js 22.6 or newer.

1. Download `doppel-<version>.vsix` from this repository's
   [Releases](https://github.com/thinhquoc17091989-sudo/KiroweenDoppel/releases), or build it
   yourself (below), and install it in Kiro by hand, one of three ways:
   - press **Ctrl+Shift+P** (**Cmd+Shift+P** on macOS), run **Extensions: Install from VSIX…** and
     pick the file;
   - or open the Extensions view, click **⋯** at its top and choose **Install from VSIX…**;
   - or from a terminal: `kiro --install-extension doppel-<version>.vsix`.

   Then reload the window (**Ctrl+Shift+P** → **Developer: Reload Window**).
2. Open your project, press **Ctrl+Shift+P** and run **Doppelgeist: Set up this project**. It writes
   the steering, hooks, MCP server and agent into `.kiro/`, merges into what is already there, and
   never overwrites steering you wrote.
3. Press **Ctrl+Shift+P** and run **Doppelgeist: Open architecture review**. With code and no
   architecture yet, ask Kiro to map it; with neither, start a diagram in Ghost mode.

Every Doppelgeist command is in the command palette (**Ctrl+Shift+P**, then type `Doppelgeist`):
open the review (in Kiro or in a browser), set up a project, add hooks to a Kiro CLI agent, show
the current file in the architecture, clean the architecture to start over, and stop the review
server.

To build the extension from source:

```
npm install
npm run build && npm run build:node
node extension/build.mjs
cd extension && npx @vscode/vsce package --no-dependencies
```

Doppelgeist also runs without the IDE: `node bin/doppel.mjs --root path/to/your-project` opens the
review in a browser.

Behind a proxy, Doppelgeist talks to its review server on `127.0.0.1` directly, never through the
proxy. If a Doppelgeist command still says it cannot reach the review server, add
`localhost,127.0.0.1` to `NO_PROXY`.

## Working as a team

Commit `architecture/` and `.doppel/` (the design's history, the code baselines and the
layouts): the team reviews the same design and compares against the same baseline. Each version
and each baseline is its own file, so approvals on two branches merge without conflicts.
Setup lists each person's own files (caches, the last request, Ghost sketches) in `.gitignore`.

When someone changes the code without Doppelgeist, in any tool and on any machine, Doppelgeist still
finds it after you pull, and git says who and why. The "Code changed since approved" card lists,
per block, the commits since approval that touched it (a merged pull request as one entry, and
what is not committed yet). "Ask Kiro to update the diagram" hands them to Kiro, which answers
with a line per block naming the commits. Compare keeps both, and each hash in Kiro's reason opens
its commit, so a reviewer can check the summary against its source.

## Check drift without opening the page

```
node mcp/check-drift.mjs --root path/to/your-project
```

Kiro gets the same answer from the `check_drift` MCP tool.

## Developing Doppelgeist itself

```
npm install
npm test        # the tool's own tests
npm run dev     # the review page against this repository
```

The Node side (CLI, dev server, MCP server) imports a compiled copy of the core from
`dist-node/`, built by `npm run build:node`, because Node will not strip TypeScript types for
files under `node_modules`. Before submitting, see [docs/submitting.md](docs/submitting.md).

`test/fixtures/` holds the Mermaid fixtures the parser tests run against. They describe invented
systems; no real system data is used anywhere.

## Built with

Kiro (IDE, CLI, steering, hooks, MCP, specs, custom agents) · TypeScript · Node.js · Vite ·
Mermaid · ELK (elkjs) · Model Context Protocol SDK · Zod · Vitest and fast-check

## License

MIT
