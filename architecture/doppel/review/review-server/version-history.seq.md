# doppel/review/review-server/version-history.seq

```mermaid
sequenceDiagram
  participant Api as API routes
  participant Hist as Version history
  participant Git as Git commits
  participant Model as Diagram model
  participant Overlay as Review overlay
  participant Files as Project files
  Api->>Hist: recordVersions (proposals text)
  Hist->>Git: commits since the previous version
  Git-->>Hist: reasons and commits
  Hist->>Files: write a version under .doppel
  Api->>Hist: recordApproved (target, text)
  Hist->>Model: parse both texts
  Hist->>Overlay: accept all, approved only
  Overlay-->>Hist: comparable designs
  Hist->>Files: write the version, signed
  Api->>Hist: outsideEdits
  Hist->>Files: read architecture file
  Hist->>Git: commits that moved the file away
  Git-->>Hist: commits, uncommitted or not
  Hist-->>Api: edits made outside Doppelgeist
  Api->>Hist: settleCommitted (baselines, file hashes)
  Hist->>Git: files changed since the version's commit
  Git-->>Hist: touched files
  Hist->>Files: mark the version confirmed
  Hist-->>Api: diagrams moved to the commit
```