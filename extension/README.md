# Doppelgeist

Review the architecture Kiro proposes, approve it, and keep the code in sync with it.

Kiro proposes a design before writing any code. Doppelgeist draws that proposal over the approved
architecture it changes, so you can see what is new, what moved, and what it is for — and
nothing is generated until you approve it.

## Commands

- **Doppelgeist: Open architecture review** — the review, in a window of its own
- **Doppelgeist: Set up this project for Doppelgeist** — writes the Kiro steering, hooks and MCP
  registration this needs. It never overwrites anything you already have.
- **Doppelgeist: Clean the architecture (start over)…** — removes the design Doppelgeist keeps for this
  project (diagrams and views in `architecture/`, drafts, what `proposals.md` proposes, saved
  arrangements, versions, approval baselines) after a confirmation that lists it. Your code, the
  setup in `.kiro` and the review's look are kept.
- **Doppelgeist: Open architecture review in browser**
- **Doppelgeist: Stop the review server**

There is also a **Doppelgeist** item in the status bar once a project has an `architecture/`
folder or a `proposals.md`.

## Where it opens

By default, a window of its own: Edge or Chrome in app mode, so there are no tabs, no
address bar, and no risk of the review becoming the fourteenth tab of a browser already
full of other work. `doppel.openIn` can put it in an editor tab or an ordinary browser tab
instead.

`doppel.windowMode` sets how that window opens (Windows): `window` (the default: exactly 1920 ×
1080, the size a screen recording wants, centred the first time and then wherever you last left
it, kept within that screen) or `fullscreen` (nothing else showing; F11 leaves it).

It opens in your own Edge profile on purpose. A separate profile would be cleaner, but Edge
signs every new profile in to your Windows work account by itself and answers with a "we are
now syncing your browsing data" dialog, and no flag turns that off.

## Setting a project up

Installing the extension does not touch any project. Kiro's steering, hooks and MCP server live
in the project, so the first time you open one Doppelgeist asks whether to set it up, and nothing is
written unless you say yes. The status bar reads **Doppelgeist: set up** until it has been. Setup
never overwrites a file that already exists, and **Doppelgeist: Set up this project** does the same
thing on demand.

Once it is set up Kiro proposes an architecture before it writes code, a proposal opens the
review by itself, and a drift check runs before each prompt. If you upgrade the extension, the
paths in an existing setup are repointed at the new version automatically.

## What it needs

The review itself needs nothing: the server runs inside the IDE's own Node runtime. Kiro's hooks
and the drift MCP server are started by Kiro as `node`, so **Node 22.6 or newer has to be on
your PATH** for those.
