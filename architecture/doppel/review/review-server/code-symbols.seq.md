# doppel/review/review-server/code-symbols.seq

```mermaid
sequenceDiagram
  participant Page as Review page
  participant Api as API routes
  participant Git as Git commits
  participant Sym as Code symbols
  Page->>Api: POST /api/code-symbols (from, to, up to 40 paths)
  loop each path
    Api->>Git: fileChange (from, to, path)
    Git-->>Api: zero-context diff and the newer text, or nothing
    Api->>Sym: symbolsOfChange (path, diff, text)
    Sym-->>Api: new, changed and gone definitions
  end
  Api-->>Page: symbols per path, shown on each file's row
```