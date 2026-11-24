# platform

```mermaid
flowchart TB
  browser[/Browser or IDE window · TypeScript, Vite, Mermaid, elkjs/]
  node[Local Node process · Node 22.6 or newer, ESM, `@modelcontextprotocol/sdk`]
  ide[/IDE · JavaScript, VS Code extension API/]
  disk[(Project folder)]
  kiro[[Kiro]]
  workstation[Runs on · Developer machine]
  browser -->|HTTP · local API| node
  ide -->|spawns, window| node
  node -->|file read and write| disk
  node -->|MCP · stdio, CLI| kiro
```

| Box | Kind | Built with | Holds | Why | Source | Status |
|---|---|---|---|---|---|---|
| browser | client | TypeScript, Vite, Mermaid, elkjs | ReviewPage | Review works offline in a browser | repo | approved |
| node | runtime | Node 22.6 or newer, ESM, `@modelcontextprotocol/sdk` | ReviewServer, DiagramModel, LayoutEngine, Cli, KiroBridge, McpServer, DriftTrace | CLI, review server, MCP server and hooks load the core compiled into `dist-node/` | repo | approved |
| ide | client | JavaScript, VS Code extension API | Extension | Packed into a `.vsix` by `extension/build.mjs` | repo | approved |
| disk | store | Markdown, JSON files in git | Files | The design stays plain text in the repository | repo | approved |
| kiro | external | Kiro agent and CLI | Kiro | Not ours to build | repo | approved |
| workstation | host | Developer machine | browser, node, ide, disk | No server or paid service needed | repo | approved |
