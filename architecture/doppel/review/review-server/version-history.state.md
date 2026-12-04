# doppel/review/review-server/version-history.state

```mermaid
stateDiagram-v2
  [*] --> Proposed
  %% id: proposed
  %% at: writeVersion(root, d.title, { at, text,...(head ? { head } : {}), ...reasonsSince(root, versions[versions.length - 1]?.at, d.title) });
  Proposed
  %% id: approved
  %% at: if (v && !v.approved) writeVersion(root, title, { ...v, text, approved });
  Approved
  %% id: built
  %% at: markBuilt(root, target, hit.hash);
  Built
  %% id: confirmed
  %% at: markCode(root, defaultTarget(title), 'confirmed', { committed: true });
  Confirmed
  Proposed --> Approved: approved in the review, text kept exactly
  Approved --> Built: commit after Generate touches its files, none left uncommitted; never to an earlier commit than the one it has
  Approved --> Confirmed: Looks the same, Kiro's no update needed, or the approved code is committed as it was
  Built --> Confirmed: Looks the same, Kiro's no update needed, or the approved code is committed as it was
  Approved --> Proposed: a changed proposal is recorded as the next version
  Built --> Proposed: a changed proposal is recorded as the next version
  Confirmed --> Proposed: a changed proposal is recorded as the next version
```