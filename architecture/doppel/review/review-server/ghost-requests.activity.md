# doppel/review/review-server/ghost-requests.activity

```mermaid
flowchart TD
  %% id: start
  start((start))
  %% id: views-ask
  %% at: if (ask.kind === 'inner' && ask.views) {
  ViewsAsk{An ask for a block's behaviour views?}
  %% id: views-complete
  %% at: if (!block || !parent || !code.length) return { hint: 'Nothing to ask Kiro.' };
  ViewsComplete{Block, parent and its code known?}
  %% id: views-request
  %% at: return { request, scope: `the code of ${block}`, views: true };
  ViewsRequest[Ask for the state, sequence and activity views the code really has]
  %% id: from-code
  %% at: const chosen = ask.kind === 'inner' && innerFromCode ? innerFromCode : asks[String(ask.kind)];
  Choose[Choose the wording: inside a mapped block from its code, else by kind]
  %% id: incomplete
  %% at: if (!chosen || ((ask.kind === 'next' || ask.kind === 'inner') && !block) || (ask.kind === 'inner' && !parent) || (ask.kind === 'check' && !changed.length)) {
  Incomplete{Unknown kind, or what it needs missing?}
  %% id: pack-types
  %% at: const types = pack.id === 'generic' ? ''
  PackTypes{A pack with its own terms for block types?}
  %% id: request
  %% at: return { request, scope };
  Request[Ask Kiro to edit the draft directly: at most N blocks, no publishing]
  %% id: nothing
  Nothing[Answer: nothing to ask Kiro]
  %% id: end
  end((end))
  start --> ViewsAsk
  ViewsAsk -->|yes| ViewsComplete
  ViewsComplete -->|no| Nothing --> end
  ViewsComplete -->|yes| ViewsRequest --> end
  ViewsAsk -->|no| Choose --> Incomplete
  Incomplete -->|yes| Nothing
  Incomplete -->|no| PackTypes --> Request --> end
```

| Element | Responsibility | Requirements | Status |
|---|---|---|---|
| ViewsAsk | Separates a request for behaviour views from one for blocks. | R1 | approved |
| ViewsComplete | A views request needs the block, its parent and its code. | R1 | approved |
| ViewsRequest | Names the views to draw, lists those that exist, and says to skip a view that shows nothing new. | R1 | approved |
| Choose | A block with code is drawn from that code; otherwise the wording depends on the ask: sketch, inner, next, check or review. | R1 | approved |
| Incomplete | Refuses an unknown ask or one missing its block, parent or changed blocks. | R1 | approved |
| PackTypes | Adds a "%% type:" line in the project's own terms when a pack other than generic is set. | R1 | approved |
| Request | The final one-line request with its limit on blocks. | R1 | approved |
| Nothing | Returns a hint instead of a request. | R1 | approved |