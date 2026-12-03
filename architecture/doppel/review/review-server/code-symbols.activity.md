# doppel/review/review-server/code-symbols.activity

```mermaid
flowchart TD
  %% id: start
  start((start))
  %% id: next-line
  %% at: for (const line of diff.split(/\r?\n/)) {
  NextLine{Another diff line?}
  %% id: is-hunk
  %% at: if (h) {
  IsHunk{A hunk header?}
  %% id: only-removed
  %% at: if (count === 0) touched.push(Math.max(1, start));
  OnlyRemoved{Only removed lines?}
  %% id: touch-after
  TouchAfter[Mark the line after which they were removed]
  %% id: touch-lines
  %% at: else for (let n = start; n < start + count && touched.length < 400; n++) touched.push(n);
  TouchLines[Mark each line the hunk added or changed, at most 400]
  %% id: is-file-header
  %% at: if (line.startsWith('+++') || line.startsWith('---')) continue;
  IsFileHeader{A file header?}
  %% id: is-added
  %% at: if (line.startsWith('+')) { const d = defName(line.slice(1), path); if (d) plus.add(d); }
  IsAdded{An added line that defines a name?}
  %% id: note-plus
  NotePlus[Remember it as defined in the newer text]
  %% id: is-removed
  %% at: else if (line.startsWith('-')) { const d = defName(line.slice(1), path); if (d) minus.add(d); }
  IsRemoved{A removed line that defines a name?}
  %% id: note-minus
  NoteMinus[Remember it as defined in the older text]
  %% id: sort-out
  %% at: const added = [...plus].filter((x) => !minus.has(x));
  SortOut[Added: only in the newer text. Gone: only in the older]
  %% id: next-touched
  %% at: for (const n of touched) {
  NextTouched{Another touched line?}
  %% id: owner
  %% at: const d = owner(n);
  Owner[Find the nearest definition above it in the newer text]
  %% id: new-changed
  %% at: if (d && !added.includes(d) && !changed.includes(d)) changed.push(d);
  NewChanged{A definition not already added or listed?}
  %% id: keep-changed
  KeepChanged[List it as changed]
  %% id: cap
  %% at: return { added: added.slice(0, MAX), changed: changed.slice(0, MAX), gone: gone.slice(0, MAX) };
  Cap[Return at most six of each]
  %% id: end
  end((end))
  start --> NextLine
  NextLine -->|yes| IsHunk
  NextLine -->|no| SortOut
  IsHunk -->|yes| OnlyRemoved
  OnlyRemoved -->|yes| TouchAfter --> NextLine
  OnlyRemoved -->|no| TouchLines --> NextLine
  IsHunk -->|no| IsFileHeader
  IsFileHeader -->|yes| NextLine
  IsFileHeader -->|no| IsAdded
  IsAdded -->|yes| NotePlus --> NextLine
  IsAdded -->|no| IsRemoved
  IsRemoved -->|yes| NoteMinus --> NextLine
  IsRemoved -->|no| NextLine
  SortOut --> NextTouched
  NextTouched -->|yes| Owner --> NewChanged
  NextTouched -->|no| Cap --> end
  NewChanged -->|yes| KeepChanged --> NextTouched
  NewChanged -->|no| NextTouched
```

| Element | Responsibility | Requirements | Status |
|---|---|---|---|
| NextLine | Reads a zero-context git diff line by line. | R6 R8 | approved |
| IsHunk | Reads the newer file's line numbers from a hunk header. | R6 R8 | approved |
| OnlyRemoved | A hunk with no added lines changed the spot after its start line. | R6 R8 | approved |
| TouchAfter | Records that spot. | R6 R8 | approved |
| TouchLines | Records the lines of the newer text the hunk touched. | R6 R8 | approved |
| IsFileHeader | Skips the +++ and --- lines. | R6 R8 | approved |
| IsAdded | Finds a definition on an added line, by patterns for the file's language. | R6 R8 | approved |
| NotePlus | Keeps its name. | R6 R8 | approved |
| IsRemoved | Finds a definition on a removed line. | R6 R8 | approved |
| NoteMinus | Keeps its name. | R6 R8 | approved |
| SortOut | A name only added is new, one only removed is gone. | R6 R8 | approved |
| NextTouched | Walks the touched lines of the newer text. | R6 R8 | approved |
| Owner | Searches upward for the line that defines a name, remembering what it found. | R6 R8 | approved |
| NewChanged | A name already new or already listed is not listed again. | R6 R8 | approved |
| KeepChanged | Lists the definition as changed. | R6 R8 | approved |
| Cap | Keeps the row short: six of each. | R6 R8 | approved |