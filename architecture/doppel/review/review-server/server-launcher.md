# Server launcher

```mermaid
flowchart TD
  Setup[Setup]
  %% type: REST API
  ApiRoutes[API routes]
  %% detail: doppel/review/review-server/server-launcher/open-review.activity
  %% type: Function
  OpenReview[Open on proposal]
  %% type: Service
  StandaloneEntry[Standalone entry]
  %% detail: doppel/review/review-server/server-launcher/page-server.activity
  %% type: Web app
  PageServer[Page server]
  OpenReview -->|checks /api/state| ApiRoutes
  ApiRoutes -->|running or not| OpenReview
  OpenReview -->|starts when none runs| StandaloneEntry
  Setup -->|starts server| StandaloneEntry
  StandaloneEntry -->|root, port| PageServer
  PageServer -->|built page, API calls| ApiRoutes
```

| Element | Responsibility | Requirements | Status | Code |
|---|---|---|---|---|
| Setup | Setup, drawn in the overview; the other end of a line. | R7 | approved | - |
| ApiRoutes | The review's local API: loads architecture, proposals, drafts, trace and layouts, saves approvals and layouts, serves the code map, and hands generation tasks to Kiro (retrying where drift remains, tracking code built from a spec's tasks). | R1 R3 R5 R6 R8 | approved | - |
| OpenReview | Run by a hook when a proposal is written: does nothing if a server already answers on the port, otherwise starts one detached and returns at once so the agent's turn is not held. | R1 | approved | bin/open-review.mjs |
| StandaloneEntry | Starts the review server on its own from a project root and port, needing only Node and the built page, and opens the review in a window. | R1 R7 | approved | bin/review-server.mjs |
| PageServer | Serves the built page over plain node:http, falling back to index.html, and gives the API routes the three things they need from a server (port, http server, middleware) so one API implementation serves both; steps to the next port when taken. | R1 R3 | approved | bin/serve.mjs |
