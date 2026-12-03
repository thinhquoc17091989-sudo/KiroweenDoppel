# doppel/review/review-server/server-launcher/page-server.seq

```mermaid
sequenceDiagram
  participant Entry as Standalone entry
  participant Srv as Page server
  participant Api as API routes
  participant Page as Review page
  Entry->>Srv: startDoppel (root, port)
  Srv->>Api: doppelDevApi, then configureServer (shim)
  Srv-->>Entry: address and close
  Page->>Srv: GET /api/state
  Srv->>Api: run handlers in order
  Api-->>Page: JSON answer
  Page->>Srv: GET /assets/app.js
  Srv->>Api: run handlers in order
  Api-->>Srv: none answers
  Srv-->>Page: file from dist/, or index.html
```