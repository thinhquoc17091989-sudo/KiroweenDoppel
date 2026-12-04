# doppel/kiro-integration

```mermaid
flowchart TD
  KiroBridge[Kiro CLI bridge]
  McpServer[MCP server]
  DriftTrace[Drift and trace]
  Review[Review]
  Kiro[[Kiro agent]]
  Files[(Project files)]
  Review -->|tasks| KiroBridge
  Review -->|drift and coverage| DriftTrace
  KiroBridge -->|runs agent| Kiro
  Kiro -->|check_drift, publish_proposal, confirm_unchanged| McpServer
  McpServer -->|drift report| DriftTrace
  McpServer -->|versions, unchanged answers, diagram checks| Review
  McpServer -->|proposals and checks| Files
  DriftTrace -->|current commit| Review
  DriftTrace -->|reads architecture, writes trace.json| Files
```

| Element | Responsibility | Requirements | Status | Code |
|---|---|---|---|---|
| KiroBridge | Finds and runs the Kiro CLI agent and its hook so the review page can send tasks to Kiro and see acknowledgements. Types a request into a running CLI only once it can take one (not while starting or asking to trust the folder). Starts the CLI Doppelgeist opens with --trust-all-tools unless the project's switch is off (kept in .doppel/cli-trust.json), and tells whether a running CLI was started that way. | R5 R7 | approved | bin/cli-agent.mjs, bin/cli-bridge.mjs, bin/cli-hook.mjs, test/cli-agent.test.ts, test/cli-bridge.test.ts, test/cli-ready.test.ts, test/which-cli.test.ts |
| McpServer | Gives Kiro the check_drift, check_diagrams, publish_proposal and confirm_unchanged tools, publishes a checked draft to the proposals file with its request and reason, and records that a diagram still matches its code, whether a diagram or a behaviour view (.activity, .seq, .state). | R1 R4 R6 | approved | mcp/server.mjs, mcp/publish.mjs, mcp/arch-files.mjs, test/mcp-server.test.ts |
| DriftTrace | Records generated code per block in trace.json from the @doppel markers, maps code files to blocks (file patterns are tidied once and remembered), hashes each file with CRLF read as LF so a checkout does not look like drift, and reports drift, stale blocks and moved code against the baseline, including the commit checked out. | R5 R6 | approved | mcp/update-trace.mjs, mcp/check-drift.mjs, mcp/codemap.mjs, src/core/codemap.ts, src/core/trace.ts, test/trace.test.ts, test/codemap.test.ts |
| Review | Review, drawn in the overview; the other end of a line. | R1 R5 R6 | approved | - |
| Kiro | Kiro agent, drawn in the overview; the other end of a line. | R1 R5 | approved | - |
| Files | Project files, drawn in the overview; the other end of a line. | R3 R5 R8 | approved | - |
