# Review server

```mermaid
flowchart TD
  ReviewPage[/Review page/]
  DiagramModel[Diagram model]
  Setup[Setup]
  KiroIntegration[Kiro integration]
  Files[(Project files)]
  %% detail: doppel/review/review-server/server-launcher
  %% type: Function
  ServerLauncher[Server launcher]
  %% detail: doppel/review/review-server/api-routes.activity
  %% type: REST API
  ApiRoutes[API routes]
  %% detail: doppel/review/review-server/version-history.state
  %% type: Service
  VersionHistory[Version history]
  %% detail: doppel/review/review-server/git-commits.activity
  %% type: Service
  GitCommits[Git commits]
  %% detail: doppel/review/review-server/review-overlay.state
  %% type: Service
  ReviewOverlay[Review overlay]
  %% detail: doppel/review/review-server/code-symbols.activity
  %% type: Service
  CodeSymbols[Code symbols]
  %% detail: doppel/review/review-server/ghost-requests.activity
  %% type: Service
  GhostRequests[Ghost requests]
  %% detail: doppel/review/review-server/dev-console.activity
  %% type: Web app
  DevConsole[Dev console]
  Setup -->|starts server| ServerLauncher
  ServerLauncher -->|serves page and API| ApiRoutes
  ReviewPage -->|state, drafts, approve| ApiRoutes
  ApiRoutes -->|files, versions, code map| ReviewPage
  ApiRoutes -->|record and read versions| VersionHistory
  VersionHistory -->|versions, outside edits| ApiRoutes
  ApiRoutes -->|commits behind changes| GitCommits
  GitCommits -->|commits, diffs| ApiRoutes
  VersionHistory -->|who changed what| GitCommits
  ApiRoutes -->|changed files| CodeSymbols
  CodeSymbols -->|functions new, changed, gone| ApiRoutes
  ApiRoutes -->|ghost ask| GhostRequests
  GhostRequests -->|request text| ApiRoutes
  VersionHistory -->|overlay, accept, approved only| ReviewOverlay
  ApiRoutes -->|parses designs| DiagramModel
  VersionHistory -->|parses and prints| DiagramModel
  ReviewOverlay -->|reads elements and links| DiagramModel
  DevConsole -->|parses, refreshes links| DiagramModel
  ApiRoutes -->|reads and writes| Files
  VersionHistory -->|reads and writes .doppel| Files
  ApiRoutes -->|drift and coverage, tasks| KiroIntegration
  KiroIntegration -->|versions, unchanged answers| ApiRoutes
```

| Element | Responsibility | Requirements | Status | Code |
|---|---|---|---|---|
| ReviewPage | Draws the diagram and its proposals in the browser, handles selection, dragging, renaming, ghost suggestions, state, sequence and activity views, and the version, Compare and drift panels. Offers the Kiroween Night dark theme and Boo, a small ghost that wanders, flees a chasing pointer and haunts once. Frames blocks that are used throughout or linked to nothing, and folds shared state exits into one frame. Opens empty, saying so, when no project server answers (it carries no bundled sample). Shows code changed since approval as a callout with per-block counts, names the Kiro CLI a request will go to, and offers a diagram being drawn in Ghost mode in Compare as a "Ghost draft" before it is published, so a block whose files already exist is not listed as not built yet. In Compare's Code tab, a block that opens into its own diagram and whose parts' code changed says "changed inside" instead of matching, and the summary counts matches the right way round. Saves an arrangement that no longer fits as no layout, not an empty one. Marks a diagram whose code changed since approval with a warning on its tab and in the file tree, opens a tab for each such diagram when the code map first arrives, counts a block with no code of its own as drifting while its subsystem does, and treats a proposal as answering only the code written before it. Asks Kiro about a block's inside with the texts of the diagrams under it. Marks a diagram whose code changed since approval with a warning on its tab and in the file tree, opens a tab for each such diagram when the code map first arrives, counts a block with no code of its own as drifting while its subsystem does, and treats a proposal as answering only the code written before it. Asks Kiro about a block's inside with the texts of the diagrams under it. | R1 R2 R4 R6 R8 | approved | - |
| DiagramModel | Parses and prints the Mermaid and table format into elements, links, groups, requirements and platform boxes, and checks diagram size limits, changes between versions (a version may be a Ghost draft, not recorded) and code markers. | R1 R3 R4 R8 | approved | - |
| Setup | Setup, drawn in the overview; the other end of a line. | R7 | approved | - |
| KiroIntegration | Kiro integration, drawn in the overview; the other end of a line. | R5 R6 | approved | - |
| Files | Project files, drawn in the overview; the other end of a line. | R3 R5 R8 | approved | - |
| ServerLauncher | Starts the local HTTP server that serves the review page and mounts the API, and opens the review in a window or browser unless one is already open. | R1 R3 | approved | bin/review-server.mjs, bin/serve.mjs, bin/open-review.mjs |
| ApiRoutes | The review's local API: loads architecture, proposals, drafts, trace and layouts, saves approvals and layouts, serves the code map with the version history as settling left it, and hands generation tasks to Kiro (retrying where drift remains, tracking code built from a spec's tasks). Starts the Kiro CLI with or without trust-all-tools as the project's switch says, writes the link of a block that now opens into what was drawn inside it straight into the approved diagram, asks Kiro in one request to update diagrams, redraw their views and place files in no block, and records Kiro's no update needed with its reason. Does not announce Approve's own clearing of proposals.md as a new proposal, records every view written in one burst, and with DOPPEL_TIMING=1 logs how long each request and code map step took. | R1 R3 R5 R6 R8 | approved | dev/api-plugin.mjs, test/built-code.test.ts, test/generate-handoff.test.ts |
| VersionHistory | Records each design request with the version it leads to, versions, approvals and confirmations (the reviewer's, or Kiro's with its reason), notices approved diagrams edited outside Doppelgeist, and settles a version onto the commit that saved its approved code. A build only moves a version's code forward, never back to an earlier commit, and a block that only gained a link to its inside is the same design. Asks git once for what is not committed, and remembers which commits touched the files. | R3 R8 | approved | dev/history.mjs, test/history.test.ts, test/draft.test.ts, test/delete-diagram.test.ts |
| GitCommits | Asks git for the commits behind each changed block, file contents at a commit, diffs and uncommitted files, and keeps notes on them. Reads HEAD from .git without a git process, asks git status once per code map, remembers when each file was last committed per HEAD, and reads scripts in bin/ and obj/ as code, not build output. | R6 R8 | approved | dev/commits.mjs, test/commits.test.ts |
| ReviewOverlay | Draws a proposal over the approved diagram: which blocks and links are new, changed or removed, and what accepting it or taking only the approved part gives. | R1 R3 | approved | src/core/review.ts, test/review.test.ts |
| CodeSymbols | Says what a file's change did by function: new, changed or gone. | R6 R8 | approved | src/core/code-symbols.ts, test/code-symbols.test.ts, test/code-anchor.test.ts |
| GhostRequests | Builds, word for word, the request each Ghost mode ask sends Kiro, apart from the server so the evaluation harness sends the same. | R1 | approved | bin/ghost-request.mjs |
| DevConsole | A read-only page for a quick look at the architecture after a Kiro run, drawn with the product's own parser and renderer. | R2 | approved | dev/console.html, dev/console.ts |
