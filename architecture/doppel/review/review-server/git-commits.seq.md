# doppel/review/review-server/git-commits.seq

```mermaid
sequenceDiagram
  participant Api as API routes
  participant Git as Git commits
  participant Hist as Version history
  participant Files as Project files
  Api->>Git: commitsByBlock (snapshot, changed files per block)
  Git-->>Api: commits per block and uncommitted files
  Api->>Git: commitsForKiro (those commits)
  Git-->>Api: one line per block, at most 1500 characters
  Api->>Git: noteCommits (diagram, commits)
  Git->>Files: write .doppel/change-commits.json
  Hist->>Git: readCommitsNotes
  Git->>Files: read .doppel/change-commits.json
  Git-->>Hist: commits kept for the version that comes back
  Hist->>Git: commitsTouching (approval commit, its file)
  Git-->>Hist: commits that moved the file
  Api->>Git: writtenTimes (files, uncommitted files)
  Git->>Files: read .git for HEAD, the log once per HEAD
  Git-->>Api: when each file was last written
  Api->>Git: codeRange (two versions' commits)
  Git-->>Api: files with lines, and the commits between
```