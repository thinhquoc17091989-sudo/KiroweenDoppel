# Before submitting the repository

What to do before the repository is pushed for review or submission, in order.

1. **Tests pass.** `npm test`
2. **The extension is packaged** from the current code: `npm run build`, `npm run build:node`,
   `node extension/build.mjs`, then `npx @vscode/vsce package` in `extension/`.
3. **The repository's own `.kiro` is in step with Doppelgeist.** `npm run check-kiro` says whether it
   is behind; `npm run sync-kiro` brings it up to date.
4. **Commit and push.**

## Why step 3

The extension never reads this repository's `.kiro`. Setup (`bin/init.mjs`) writes a fresh one
into each project it is run in, so nothing breaks when this one falls behind. It is the record
of Doppelgeist being built with Kiro: the specs in `.kiro/specs/`, the steering, the hooks and the
MCP tools Doppelgeist's own development ran with. It is what a reader of the repository opens to see
that, so it should match what the product sets up.

`sync-kiro` runs setup on a scratch folder with this repository as Doppelgeist's location, makes the
script paths relative (`mcp/server.mjs`, `bin/cli-hook.mjs`), and replaces only the files setup
writes. The specs, `product.md`, `tech.md` and the repository's own agents stay as they are.
Packaging the extension (step 2) prints a warning when `.kiro` is behind, so this is not missed.
