# doppel/review/review-server/version-history.activity

```mermaid
flowchart TD
  %% id: start
  start((start))
  %% id: valid
  %% at: if (!want || !String(text ?? '').trim()) return;
  Valid{Target and text usable?}
  %% id: pick-title
  %% at: recordApproved | migrate(root, title);
  PickTitle[Find the title the diagram's proposals were kept under]
  %% id: find-version
  %% at: const v = versions.find((x) => x.at === current[title]) ?? versions[versions.length - 1];
  FindVersion[Take the version in effect, or the newest]
  %% id: draft-waiting
  %% at: if (v && !v.approved) writeVersion(root, title, { ...v, text, approved });
  DraftWaiting{A draft waits, not yet approved?}
  %% id: take-draft
  TakeDraft[The waiting draft takes the approved text and signature]
  %% id: same-design
  %% at: else if (v && sameDesign(v.text, text)) writeVersion(root, title, { ...v, approved });
  SameDesign{Same design as the version in effect?}
  %% id: sign-again
  SignAgain[Only sign that version off again]
  %% id: new-version
  %% at: writeVersion(root, title, { at: now, text, ...(head ? { head } : {}), ...extra, approved });
  NewVersion[Write the approved text as the next version]
  %% id: prune
  %% at: recordApproved | prune(root, title);
  Prune[Prune old versions]
  %% id: end
  end((end))
  start --> Valid
  Valid -->|no| end
  Valid -->|yes| PickTitle --> FindVersion --> DraftWaiting
  DraftWaiting -->|yes| TakeDraft --> end
  DraftWaiting -->|no| SameDesign
  SameDesign -->|yes| SignAgain --> end
  SameDesign -->|no| NewVersion --> Prune --> end
```

| Element | Responsibility | Requirements | Status |
|---|---|---|---|
| Valid | Ignores an approval with no usable target or text. | R8 | approved |
| PickTitle | Keeps the version under the title its proposals had, or the diagram's heading or path. | R8 | approved |
| FindVersion | Chooses the version in effect, which Restore may have set, else the newest. | R8 | approved |
| DraftWaiting | Whether Kiro's draft for this diagram is still waiting. | R8 | approved |
| TakeDraft | Hand edits belong to the draft they were made on, so it takes the approved text. | R8 | approved |
| SameDesign | Compares the two designs after accepting proposals, so only a real change makes a version. | R8 | approved |
| SignAgain | Records who approved it again without a new version. | R8 | approved |
| NewVersion | Records an approved hand edit or a new diagram as a version. | R8 | approved |
| Prune | Drops versions beyond what is kept. | R8 | approved |