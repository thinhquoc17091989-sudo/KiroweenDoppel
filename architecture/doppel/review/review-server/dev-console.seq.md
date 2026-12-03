# doppel/review/review-server/dev-console.seq

```mermaid
sequenceDiagram
  participant Con as Dev console
  participant Api as API routes
  participant Model as Diagram model
  participant Overlay as Review overlay
  Con->>Api: GET /api/state
  Api-->>Con: architecture files, proposals file, trace entries, orphans
  Con->>Model: parse each file
  Model-->>Con: elements and links
  Con->>Overlay: refreshLinkStatus (proposals read as pending)
  Overlay-->>Con: links marked proposed
  Con->>Api: POST /api/run (task, model)
  Api-->>Con: Kiro's output, trace entries synced, new state
  Con->>Model: parse the new files
  Model-->>Con: elements and links
```