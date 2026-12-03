# doppel/review/review-server/api-routes.seq

```mermaid
sequenceDiagram
  participant Page as Review page
  participant Api as API routes
  participant Hist as Version history
  participant Files as Project files
  participant Kiro as Kiro integration
  Page->>Api: POST /api/approve (target, text)
  Api->>Files: write architecture/target.md
  Api->>Hist: record the approved version and approver
  Api-->>Page: path written
  Page->>Api: POST /api/generate (ids)
  Api-->>Page: request and command (preview)
  Page->>Api: POST /api/generate (ids, send)
  Api->>Kiro: type the request into a Kiro CLI
  Kiro-->>Api: where it went, or not ready
  Api->>Hist: note the build for these blocks
  Api-->>Page: where it went, or a hint
```