# doppel/review/review-server/api-routes.activity

```mermaid
flowchart TD
  %% id: start
  start((start))
  %% id: clean-ids
  %% at: const ids = [...new Set((Array.isArray(body.ids) ? body.ids : []).map((x) => String(x)).filter((x) => /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(x)))];
  CleanIds[Keep only well-formed, distinct block ids]
  %% id: any-ids
  %% at: if (!ids.length) { sendJson(res, 200, { ok: false, hint: 'Nothing to generate: every approved block already has code that matches it.' }); return; }
  AnyIds{Any ids left?}
  %% id: nothing
  Nothing[Answer: nothing to generate]
  %% id: plan
  %% at: const plan = { ...generationPlan(ids), cliPid: Number(body.cli) || undefined };
  MakePlan[Build the request and the kiro-cli command]
  %% id: send
  %% at: if (!body.send) { sendJson(res, 200, { ok: true, ...plan, viaTerminal: canSend }); return; }
  SendAsked{Asked to send?}
  %% id: preview
  Preview[Answer with the request and command for a preview]
  %% id: deliver
  %% at: const r = await deliver(plan);
  Deliver[Hand the request to the host or a running Kiro CLI]
  %% id: reached
  %% at: if (r.where) noteBuild(root, ids);
  Reached{Did it reach a Kiro?}
  %% id: note-build
  NoteBuild[Remember the blocks until their code is committed]
  %% id: hint
  Hint[Answer with a hint: no CLI running, or still starting]
  %% id: failed
  %% at: sendJson(res, 200, { ok: false, ...plan, viaTerminal: canSend, hint: `Could not reach Kiro: ${String(err?.message ?? err)}` });
  Failed[Answer: could not reach Kiro]
  %% id: end
  end((end))
  start --> CleanIds --> AnyIds
  AnyIds -->|no| Nothing --> end
  AnyIds -->|yes| MakePlan --> SendAsked
  SendAsked -->|no| Preview --> end
  SendAsked -->|yes| Deliver
  Deliver -->|throws| Failed --> end
  Deliver --> Reached
  Reached -->|yes| NoteBuild --> end
  Reached -->|no| Hint --> end
```

| Element | Responsibility | Requirements | Status |
|---|---|---|---|
| CleanIds | Drops ids that are not plain block ids and repeats. | R5 | approved |
| AnyIds | Stops when no block needs code. | R5 | approved |
| Nothing | Says every approved block already has matching code. | R5 | approved |
| MakePlan | Writes the one-line request and its kiro-cli command, following platform.md when it exists. | R5 | approved |
| SendAsked | Separates a preview from a real send. | R5 | approved |
| Preview | Returns the request and command without sending. | R5 | approved |
| Deliver | Types the request into the host's terminal or a running Kiro CLI. | R5 | approved |
| Reached | Checks that a Kiro took the request. | R5 | approved |
| NoteBuild | Keeps the blocks until the code is committed, then that commit is their version's code. | R5 R8 | approved |
| Hint | Tells the person what to do when no CLI is running or it is not ready. | R5 | approved |
| Failed | Reports that delivery threw. | R5 | approved |