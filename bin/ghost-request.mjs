/**
 * What Ghost mode asks Kiro, word for word: the request /api/ghost-ask sends for each kind of ask
 * (dev/api-plugin.mjs). Kept apart from the server so the evaluation harness sends Kiro exactly
 * what the page does (DoppelEval/tools/eval.mjs, stage `inner`).
 */
import { KINDS, PACKS, isPackId } from '../dist-node/core/packs.js';

const clean = (s, n = 80) => String(s ?? '').replace(/["`$\r\n]+/g, ' ').trim().slice(0, n);

/**
 * The request for one ask, or a reason there is none.
 * `path` is the draft the ask is about (drafts/<diagram>.md). For a block's behaviour views
 * (`ask.views`) nothing is drawn in a draft: the views are written beside it, under architecture/.
 */
export function ghostRequest({ path, ask = {}, pack: packId }) {
  const block = clean(ask.block);
  const changed = (Array.isArray(ask.changed) ? ask.changed : []).slice(-12).map((x) => clean(x, 60)).filter(Boolean);
  const parent = clean(ask.parent, 160);
  // A block of a mapped project names its code: its inside is mapped from that code, not
  // designed, so it matches what is really there.
  const code = (Array.isArray(ask.code) ? ask.code : []).slice(0, 40).map((x) => clean(x, 160)).filter(Boolean);
  const target = path.replace(/^drafts\//, '').replace(/\.md$/i, '');
  // The behaviour views the project has already: a state machine one block defines and another
  // drives was drawn once for each (the hotel's housekeeping tasks, under Domain and Housekeeping).
  const existing = (Array.isArray(ask.existing) ? ask.existing : []).slice(0, 40).map((x) => clean(x, 160)).filter(Boolean);
  const already = existing.length
    ? `These behaviour views exist already: ${existing.join(', ')}. Do not draw one of them again: draw only what they do not show. `
    : '';

  // One module: drawing inside it as blocks only drew it again, so its behaviour is drawn instead
  // (core/inner.ts, innerKindOf). Only the views its code really has, each from the code.
  if (ask.kind === 'inner' && ask.views) {
    if (!block || !parent || !code.length) return { hint: 'Nothing to ask Kiro.' };
    const request = `Doppelgeist: draw the behaviour of ${block}, a block of ${parent} whose code is one module: ${code.join(', ')}. `
      + `Splitting one module into blocks would only draw ${block} again, so do not write a component diagram for it. `
      + 'Read that code and draw the views it really has, at most one of each, every state, message and step taken from the code: '
      + `a state machine (states with a transition table or a switch) as architecture/${target}.state.md, each state preceded by a "%% id:" line and a "%% at:" line holding the line of code that handles it, copied exactly; `
      + `the order it works in with its neighbours in ${parent} (what it calls, the events it sends and receives, a periodic step) as architecture/${target}.seq.md, with those blocks as participants; `
      + `an algorithm or decision logic as architecture/${target}.activity.md, a mermaid flowchart TD of its steps [Step] and decisions {Question?} from start((start)) to end((end)), each node preceded by a "%% id:" line and a "%% at:" line holding the line of code it is ("%% at: if self.waypoints.is_empty() {"), copied exactly from the file, so a click on it lands there (a line the file has more than once, with its function first: "%% at: update | if !self.initialised {"). `
      + already
      // A 50-line module that looks a status up and returns it got a three-step flow and a
      // sequence of one call (the hotel's reservation state machine): files nobody needs to review.
      + 'Draw a view only when it shows a reviewer something the names do not: a flow with a decision or a loop, '
      + 'messages across at least two other blocks, or more than two states. Code that only looks something up and returns it needs none, '
      + 'and neither does behaviour an existing view already shows: then write no file. '
      + 'Follow .kiro/steering/architecture.md "Behaviour" for the state and sequence formats. Do not change any code; write each file in small steps, '
      + 'and name each one you wrote in your reply, or say that the existing views already show it all.';
    return { request, scope: `the code of ${block}`, views: true };
  }

  const innerFromCode = code.length
    ? [`This file is the inner diagram of ${block}, a block of ${parent} whose code is ${code.join(', ')}. The blocks in it so far are ${block}'s neighbours there, as context: keep them exactly as they are, `
      // Kiro filled in a neighbour's Code (the pump's application, inside Safety): its files were then in two diagrams.
      + 'their Code column "-", since their code belongs to them on the level above. '
      + `Read that code and draw what is inside ${block} as it is: one block per real part, as few as tell how it works (8 or fewer is best, 10 at most; modules that only serve each other are one block), each with a Code row listing its own files, `
      + 'linked to one another and to the context blocks only where the code really calls or imports them, each new link with a short label. '
      // An estimator the controller calls and reads looked like a dead end with one arrow in.
      + 'Where the caller uses what comes back, add a link the other way labelled with what is returned (to a context block too: it becomes an output on the edge). '
      + `Every one of those files belongs to exactly one block. Do not change any code. `
      // Only the blocks. Behaviour views came along when Kiro judged the code had a state machine or
      // a flow: more cost and files nobody asked for, and never the same twice. They are asked for
      // block by block (Generate behaviour views), so what one ask gives is known in advance.
      + already
      + 'Draw only this component diagram: write no behaviour view (no .state.md, .seq.md or .activity.md) in this request; the reviewer asks for those block by block.', 10, `the code of ${block}`]
    : null;
  const asks = {
    // A sketch from the brief gives what Kiro's Spec mode gives from the same words: numbered
    // requirements, each served by a block, and a top level sized as any design is (8 or fewer is
    // best, 10 at most). Six at most dropped the payment provider of a haunted-ride queue, and with no
    // requirements there was nothing to review the design against.
    sketch: ['They wrote what the system is for in its "%% brief:" lines. From that brief, write its requirements first, as the requirements table .kiro/steering/architecture.md describes: '
      + 'R1, R2, …, one testable statement each, everything the brief asks and nothing it does not. Then sketch the top level: the main blocks and how they connect, each new link with a short label, '
      + 'outside systems the brief names as external blocks, and each block\'s Requirements column naming the ids it serves, so every requirement is served by at least one block. '
      + 'Use as few blocks as tell how the system works: 8 or fewer is best.', 10, 'the brief'],
    inner: [`This file is the inner diagram of ${block}, a block of ${parent}. The blocks in it so far are ${block}'s neighbours there, as context: keep them exactly as they are. Read ${parent} (its "%% brief:" lines say what the system is for), then add the blocks inside ${block}, linked to one another and to those context blocks, each new link with a short label.`, 6, `inside ${block}`],
    next: [`They asked what comes next from ${block}: propose the blocks it needs, each linked to ${block} or to another new block, with a short label on each new link.`, 3, `${block} and its neighbours`],
    check: [`They just changed ${changed.join(', ')}. Look at only those and what they touch, and fix what is wrong or missing; if nothing is, leave the file as it is.`, 2, `only the ${changed.length} changed blocks`],
    review: ['They asked for a review of the whole diagram: fix real problems only.', 4, 'the whole diagram'],
  };
  const chosen = ask.kind === 'inner' && innerFromCode ? innerFromCode : asks[String(ask.kind)];
  if (!chosen || ((ask.kind === 'next' || ask.kind === 'inner') && !block) || (ask.kind === 'inner' && !parent) || (ask.kind === 'check' && !changed.length)) {
    return { hint: 'Nothing to ask Kiro.' };
  }
  const [what, most, scope] = chosen;
  const pack = PACKS[isPackId(packId) ? packId : 'generic'];
  const types = pack.id === 'generic' ? ''
    : ` and a "%% type:" line in ${pack.label} terms (${KINDS.flatMap((k) => pack.subtypes[k] ?? []).join(', ')})`;
  const request = `Doppelgeist Ghost mode: the reviewer is drawing a new diagram in ${path}. ${what} `
    + 'Edit that file directly, in the format .kiro/steering/architecture.md describes: keep every block and link already in it, and its "%% brief:" lines, '
    + `add or change at most ${most} blocks, each with Status proposed and a one-line responsibility${types}. Save the file; do not publish a proposal.`;
  return { request, scope };
}
