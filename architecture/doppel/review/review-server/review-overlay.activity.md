# doppel/review/review-server/review-overlay.activity

```mermaid
flowchart TD
  %% id: start
  start((start))
  %% id: next-link
  %% at: for (const l of proposal.links) {
  NextLink{Another link in the proposal?}
  %% id: taken-out
  %% at: if (!there.has(next.from) || !there.has(next.to)) continue; // to a block it takes out
  TakenOut{Does an end go to a block it takes out?}
  %% id: already
  %% at: if (seen.has(key(next))) continue;
  Already{Same link, ends and label, already drawn?}
  %% id: relabel-find
  %% at: const old = links.findIndex((x, i) => i < base.links.length && !relabelled.has(i) && ends(x) === ends(next) && !restated.has(key(x)) && sameThing(x.label, next.label));
  FindOld[Look for an approved link between the same blocks saying the same thing]
  %% id: found-old
  %% at: if (old >= 0) {
  FoundOld{Found one?}
  %% id: relabel
  %% at: links[old] = { ...links[old]!, label: next.label };
  Relabel[Replace its label, no second line]
  %% id: add
  %% at: links.push(next);
  Add[Draw it as a new link]
  %% id: both-approved
  %% at: if (known.has(next.from) && known.has(next.to)) {
  BothApproved{Both ends approved before?}
  %% id: mark-modified
  %% at: if (from?.status === 'approved') from.status = 'modified';
  MarkModified[Mark the caller modified so the change is reviewed]
  %% id: end
  end((end))
  start --> NextLink
  NextLink -->|no| end
  NextLink -->|yes| TakenOut
  TakenOut -->|yes| NextLink
  TakenOut -->|no| Already
  Already -->|yes| NextLink
  Already -->|no| FindOld --> FoundOld
  FoundOld -->|yes| Relabel --> BothApproved
  FoundOld -->|no| Add --> BothApproved
  BothApproved -->|no| NextLink
  BothApproved -->|yes| MarkModified --> NextLink
```

| Element | Responsibility | Requirements | Status |
|---|---|---|---|
| NextLink | Walks the proposal's links one by one. | R1 | approved |
| TakenOut | Skips a link to a block the proposal removes. | R1 | approved |
| Already | Skips a link the diagram already draws. | R1 | approved |
| FindOld | Finds an approved link between the same blocks whose label says the same, by shared parts, words or 60% of words. | R1 | approved |
| FoundOld | Chooses between relabelling and adding. | R1 | approved |
| Relabel | Keeps one line with the new label instead of parallel lines. | R1 | approved |
| Add | Draws the link as proposed. | R1 | approved |
| BothApproved | Tests whether the link joins two approved blocks. | R1 | approved |
| MarkModified | A new link between approved blocks changes what the caller does, so it shows as changed. | R1 | approved |