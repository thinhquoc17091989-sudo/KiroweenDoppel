# doppel/review/review-server/review-overlay.state

```mermaid
stateDiagram-v2
  [*] --> Proposed
  %% id: proposed
  %% at: for (const p of proposal.elements) if (!remap.has(p.id) && p.status !== 'removed') elements.push({ ...p, status: 'proposed' });
  Proposed
  %% id: approved
  %% at: elements: m.elements.map((e) => (e.id === id ? { ...e, status: 'approved' } : e)),
  Approved
  %% id: modified
  %% at: return changed ? { ...next, status: e.status === 'approved' ? 'modified' : e.status } : e;
  Modified
  %% id: removed
  %% at: const takeOut = (e: Element): Element => (e.status === 'approved' || e.status === 'modified' ? { ...e, status: 'removed' } : e);
  Removed
  Proposed --> Approved: accept, or approve everything
  Proposed --> [*]: reject
  Approved --> Modified: a proposal changes its name, kind, text, requirements, code or links
  Modified --> Approved: accept
  Approved --> Removed: proposal marks it removed, or the reviewer deletes it
  Modified --> Removed: proposal marks it removed, or the reviewer deletes it
  Removed --> Approved: reject, not taken out after all
  Removed --> [*]: accept, it is dropped with its links
```