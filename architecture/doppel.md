# doppel

```mermaid
flowchart TD
  Designer[/Reviewer/]
  Files[(Project files)]
  Kiro[[Kiro agent]]
  %% detail: doppel/review
  Review[Review]
  %% detail: doppel/setup
  Setup[Setup]
  %% detail: doppel/kiro-integration
  KiroIntegration[Kiro integration]
  Kiro -->|writes code and draft| Files
  Designer -->|inspects, edits, approves| Review
  Designer -->|installs, opens| Setup
  Review -->|reads and writes| Files
  Review -->|drift and coverage, tasks| KiroIntegration
  KiroIntegration -->|versions, unchanged answers, diagram checks| Review
  Setup -->|starts server, opens window| Review
  Setup -->|writes steering, hooks, MCP config| Files
  Setup -->|sends prompts| Kiro
  KiroIntegration -->|runs agent| Kiro
  Kiro -->|check_drift, publish_proposal, confirm_unchanged| KiroIntegration
  KiroIntegration -->|proposals, checks, trace.json| Files
```

| Element | Responsibility | Requirements | Status | Code |
|---|---|---|---|---|
| Designer | The person who reviews, edits and approves the architecture. | R2 R3 | approved | - |
| Files | The project's own files: approved diagrams in architecture/, proposals.md, .doppel/ (draft, history, layouts, baseline), trace.json, and .kiro/ steering and hooks. | R3 R5 R8 | approved | architecture/, proposals.md, .doppel/, .kiro/ |
| Kiro | The AI agent that proposes designs and generates code and tests. Not built here. | R1 R5 | approved | - |
| Review | The review page, its local server, the diagram model and the layout engine: shows and edits diagrams, saves approvals and versions. | R1 R2 R3 R4 R5 R6 R8 | approved | - |
| Setup | Installs Doppelgeist into a project (CLI) and into VS Code or Kiro (extension). | R7 | approved | - |
| KiroIntegration | Everything between Doppelgeist and Kiro: the CLI bridge, the MCP tools and drift and trace. | R1 R4 R5 R6 R7 | approved | - |

| Requirement | Statement |
|---|---|
| R1 | Kiro proposes an architecture as Mermaid, and proposed, modified and removed blocks are shown inside the approved diagram. |
| R2 | A reviewer can inspect, describe, move, add and remove blocks and links in the browser, offline. |
| R3 | Approve writes the diagram to architecture/ as Markdown with a Mermaid flowchart and an attributes table. |
| R4 | Large designs are split into levels and arranged readably (subsystem frames, buses, zoom, automatic layout). |
| R5 | Code and tests generated per approved block carry @doppel markers and are recorded in trace.json with their requirements. |
| R6 | Drift (code without a block, a block without code, stale blocks, changed code) is reported to the person and to Kiro through the check_drift tool. |
| R7 | Doppel installs into any project (steering, hooks, MCP registration, CLI agent) and into VS Code or Kiro as an extension. |
| R8 | Design history and a baseline are kept so any version can be compared with another. |
