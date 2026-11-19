/**
 * Longest-path ranking over a directed graph: a node with nothing pointing into it ranks
 * 0, and every other node ranks one more than the deepest thing that reaches it. Shared by
 * the static dialect's left-to-right columns (src/core/layout.ts) and the state/activity
 * dialects' top-to-bottom rows (src/core/flow.ts) — same algorithm, the caller picks which
 * axis the rank maps to (idea borrowed from a prior in-house editor's block and activity
 * auto-layout passes, as an idea only, per steering/product.md's origin rule; this
 * implementation shares no code with it).
 *
 * A cycle has no fixed point under this rule — relaxing it would raise every node in the
 * cycle forever — so the graph is **de-cycled first**: a depth-first walk in declaration
 * order, and an edge pointing back at a node still on the stack is set aside. Ranking then
 * runs over what is left, which is a DAG by construction. The set-aside edges still exist
 * and still draw; they just do not pull their target down.
 *
 * De-cycling as a separate pass, rather than guarding the recursion, is what keeps a flow
 * reading in the direction it is written. The earlier version returned 0 for a node it was
 * already visiting, which breaks the cycle wherever the memoisation happens to land rather
 * than at the edge that closes it: an activity diagram with a retry loop came out with the
 * retry treated as the forward path and the first step ranked BELOW the step it leads to,
 * so the whole flow drew upside down.
 *
 * An id with no edges at all still ranks 0, and a self-loop is ignored outright.
 */
export function rankByLongestPath(ids: string[], edges: ReadonlyArray<{ from: string; to: string }>): Map<string, number> {
  const outgoing = new Map<string, string[]>();
  for (const id of ids) outgoing.set(id, []);
  for (const e of edges) {
    if (e.from === e.to) continue;
    if (!outgoing.has(e.from) || !outgoing.has(e.to)) continue;
    outgoing.get(e.from)!.push(e.to);
  }

  // 0 unvisited, 1 on the current stack, 2 finished. An edge into a 1 closes a cycle.
  const mark = new Map<string, 0 | 1 | 2>();
  const dag: Array<[string, string]> = [];
  const visit = (id: string): void => {
    mark.set(id, 1);
    for (const to of outgoing.get(id)!) {
      const state = mark.get(to) ?? 0;
      if (state === 1) continue;
      dag.push([id, to]);
      if (state === 0) visit(to);
    }
    mark.set(id, 2);
  };
  for (const id of ids) if (!mark.get(id)) visit(id);

  const rank = new Map<string, number>(ids.map((id) => [id, 0]));
  // Relaxing a DAG to a fixpoint settles in at most one pass per node; the bound is there
  // so a caller that hands in something unexpected cannot hang the renderer.
  for (let pass = 0; pass <= ids.length; pass++) {
    let changed = false;
    for (const [from, to] of dag) {
      const want = rank.get(from)! + 1;
      if (rank.get(to)! < want) { rank.set(to, want); changed = true; }
    }
    if (!changed) break;
  }
  return rank;
}

/**
 * Pulls a node with nothing feeding it down to just before the first thing it feeds.
 *
 * Longest-path ranking puts every source in column 0, because that is what "longest path
 * from a source" means when you ARE the source. On a real diagram that strands an entry
 * point far to the left of the only thing it talks to: a redirect endpoint whose single
 * edge goes to the store three columns away is drawn beside the unrelated form, with a long
 * line crossing everything in between. Stock Mermaid does not do this, because dagre ranks
 * by minimising total edge length rather than by longest path — and on that diagram stock
 * Mermaid read better, which is the only test that matters.
 *
 * This is the cheap part of that idea: only sources move, and only forward, so no edge can
 * be reversed and nothing that longest-path pinned for a reason is disturbed. A source is
 * never anyone's successor, so one pass settles it.
 */
export function tightenSources(
  rank: Map<string, number>,
  ids: string[],
  edges: ReadonlyArray<{ from: string; to: string }>,
): Map<string, number> {
  const outgoing = new Map<string, string[]>(ids.map((id) => [id, []]));
  const hasIncoming = new Set<string>();
  for (const e of edges) {
    if (e.from === e.to) continue;
    if (!outgoing.has(e.from) || !outgoing.has(e.to)) continue;
    outgoing.get(e.from)!.push(e.to);
    hasIncoming.add(e.to);
  }

  for (const id of ids) {
    if (hasIncoming.has(id)) continue;
    const successors = outgoing.get(id)!;
    if (!successors.length) continue; // an island: leave it where it is
    const earliest = Math.min(...successors.map((s) => rank.get(s) ?? 0));
    if (earliest - 1 > (rank.get(id) ?? 0)) rank.set(id, earliest - 1);
  }
  return rank;
}
