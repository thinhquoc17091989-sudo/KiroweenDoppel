# doppel/review/review-server/git-commits.activity

```mermaid
flowchart TD
  %% id: start
  start((start))
  %% id: any-files
  %% at: commitsTouching | if (!files?.length) return [];
  AnyFiles{Any files asked about?}
  %% id: rewritten
  %% at: const base = head && git(root, ['merge-base', '--is-ancestor', head, to]) === null ? git(root, ['merge-base', head, to])?.trim() : undefined;
  Rewritten{Approval commit no longer an ancestor?}
  %% id: pick-range
  %% at: : since ? [`--since=${since}`, to] : base ? [`${base}..${to}`] : [];
  PickRange[Range: head..to, else since the approval time, else from the shared commit]
  %% id: any-range
  %% at: if (!range.length) return [];
  AnyRange{A range found?}
  %% id: log
  %% at: const out = git(root, ['log', '--first-parent', '-m', '--relative', '--name-only', `--format=${RS}%H${US}%an${US}%aI${US}%s${US}%b${US}`,
  Log[Read the main line's commits that touch the files]
  %% id: any-output
  %% at: if (!out) return [];
  AnyOutput{Did git answer?}
  %% id: touched
  %% at: if (!touched.length) continue;
  Touched{Does the commit touch a file asked about?}
  %% id: seen
  %% at: if (commits.some((c) => c.hash === hash)) continue;
  Seen{Already kept?}
  %% id: keep
  %% at: commits.push({ hash, author: author ?? '', date: date ?? '', subject: titleOf(subject ?? '', body ?? ''), body: (body ?? '').trim().slice(0, 600), files: touched });
  Keep[Keep it, with a merged pull request's own title]
  %% id: more
  %% at: for (const chunk of out.split(RS)) {
  More{More commits in the output?}
  %% id: end
  end((end))
  start --> AnyFiles
  AnyFiles -->|no| end
  AnyFiles -->|yes| Rewritten --> PickRange --> AnyRange
  AnyRange -->|no| end
  AnyRange -->|yes| Log --> AnyOutput
  AnyOutput -->|no| end
  AnyOutput -->|yes| More
  More -->|no| end
  More -->|yes| Touched
  Touched -->|no| More
  Touched -->|yes| Seen
  Seen -->|yes| More
  Seen -->|no| Keep --> More
```

| Element | Responsibility | Requirements | Status |
|---|---|---|---|
| AnyFiles | Returns nothing when no file was asked about. | R6 R8 | approved |
| Rewritten | Spots a commit since amended or rebased, which is no ancestor of the target. | R6 R8 | approved |
| PickRange | Counts from the approval commit, else its time, else the commit both histories share. | R6 R8 | approved |
| AnyRange | Returns nothing when no range can be made. | R6 R8 | approved |
| Log | Asks git for the main line's commits, one entry per merged pull request. | R6 | approved |
| AnyOutput | Returns nothing when git did not answer. | R6 | approved |
| Touched | Drops commits that touch none of the asked files. | R6 | approved |
| Seen | Keeps each commit once, though a merge is listed per parent. | R6 | approved |
| Keep | Records hash, author, date, title, body and the files touched. | R6 R8 | approved |
| More | Walks the log output commit by commit. | R6 | approved |