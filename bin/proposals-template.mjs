/**
 * What an empty proposals scratchpad says.
 *
 * Shared by `doppel init`, which writes it into a new project, and by the approve path,
 * which rewrites it once everything in it has been approved. They were separate copies, and
 * the copies disagreed in the one way that mattered: the heading.
 *
 * The heading is not decoration. An agent filling this in keeps whatever heading it finds,
 * and that heading decides which diagram the proposal is reviewed against and approved
 * into — so a file headed `# proposals` sent a link shortener to
 * `architecture/proposals.md`, a diagram named after the scratchpad it arrived in. Fixing
 * that in the starter alone fixed only the first feature of a project; every approval after
 * that rewrote the poisoned heading back. Hence one copy, here.
 */
export const PROPOSALS_SCRATCHPAD = `# Nothing proposed

This file is a scratchpad, not a diagram. Kiro writes a proposed change here; Doppelgeist shows
it inside the approved diagram it belongs to, and Approve saves it there and empties this
file again.

**Replace the heading above with the name of the diagram the proposal is for.** It is what
decides where the proposal lands: a change headed \`# link-shortener\` is reviewed against
\`architecture/link-shortener.md\` and approved into it. Never leave it as "proposals" or
"nothing proposed".

**Key the table by the mermaid key, exactly.** If the diagram says \`ShortenApi[Shorten API]\`,
the row is \`| ShortenApi | ... |\` — not \`src/shorten-api.ts\`, and not \`Shorten API\`. The
diagram and the table are two halves of one element, joined by that key.
`;
