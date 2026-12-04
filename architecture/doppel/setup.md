# doppel/setup

```mermaid
flowchart TD
  Designer[/Reviewer/]
  Cli[Doppel CLI and setup]
  Extension[IDE extension]
  Review[Review]
  Files[(Project files)]
  Kiro[[Kiro agent]]
  Designer -->|installs, opens| Extension
  Cli -->|writes steering, hooks, MCP config| Files
  Cli -->|starts| Review
  Extension -->|starts server, opens window| Review
  Extension -->|sends prompts| Kiro
```

| Element | Responsibility | Requirements | Status | Code |
|---|---|---|---|---|
| Designer | Reviewer, drawn in the overview; the other end of a line. | R2 R3 | approved | - |
| Cli | The doppel command: init writes steering, hooks and MCP registration without overwriting the project's own, imports spec designs, opens the review, and cleans the architecture (drafts, layouts, versions and baselines) when it is deleted. Its hooks use only trigger names Kiro knows, including one that runs when the agent stops. Puts a launcher (.kiro/doppel/run.mjs, from bin/project-run.mjs) and where.json in the project, so hooks and settings name the launcher, not the folder Doppelgeist is installed in; in Doppelgeist's own repo it leaves where.json alone. | R7 | approved | bin/doppel.mjs, bin/project-launcher.mjs, bin/project-run.mjs, bin/init.mjs, bin/import-design.mjs, bin/proposals-template.mjs, bin/sync-own-kiro.mjs, bin/clean-architecture.mjs, src/core/spec-import.ts, test/clean-architecture.test.ts, test/init.test.ts, test/import-design.test.ts, test/spec-import.test.ts, test/hooks.test.ts, test/team-files.test.ts |
| Extension | The VS Code and Kiro extension: starts the review server, opens the review in a window, sets up a project, and sends prompts to Kiro chat. Moves an older setup onto the launcher, and leaves where.json alone in Doppelgeist's own repo, which runs its own code. Calls the review server on this machine straight over node:http, never through a proxy, and only on loopback addresses. | R7 | approved | extension/**, test/extension-*.test.ts, bin/local-call.mjs, test/local-call.test.ts |
| Review | Review, drawn in the overview; the other end of a line. | R1 R2 R3 R4 R5 R6 R8 | approved | - |
| Files | Project files, drawn in the overview; the other end of a line. | R3 R5 R8 | approved | - |
| Kiro | Kiro agent, drawn in the overview; the other end of a line. | R1 R5 | approved | - |
