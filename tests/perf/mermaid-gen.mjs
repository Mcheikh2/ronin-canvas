// Generated Mermaid flowcharts for the drawer's performance probe (tests/perf/mermaid-drawer.mjs) and the
// tests. Deterministic: the same arguments always give the same source.
//
// `nodes` boxes n0, n1, ... form a binary tree (node i is linked from node (i - 1) / 2, rounded down), so the
// longest path stays short (dagre recurses along paths). With `subgraphs` > 0 the nodes are split into that
// many subgraphs of consecutive nodes; the tree's links then cross the subgraphs, which makes dagre lay them
// out as clusters, the costly case (the wave-2 review measured 4.7 s for 2,999 nodes in 10 subgraphs).

/** Returns the flowchart source and its counts. */
export function generateFlowchart({ nodes, subgraphs = 0, direction = "TD" }) {
  const lines = [`flowchart ${direction}`];
  const groups = Math.max(1, subgraphs);
  const per = Math.ceil(nodes / groups);
  const indent = subgraphs ? "    " : "  ";
  for (let s = 0; s < groups; s++) {
    if (subgraphs) lines.push(`  subgraph sg${s} [Area ${s}]`);
    for (let i = s * per; i < Math.min(nodes, (s + 1) * per); i++) lines.push(`${indent}n${i}[Service ${i}]`);
    if (subgraphs) lines.push("  end");
  }
  for (let i = 1; i < nodes; i++) lines.push(`  n${Math.floor((i - 1) / 2)} --> n${i}`);
  return { source: lines.join("\n"), nodes, links: Math.max(0, nodes - 1), frames: subgraphs };
}

/**
 * Lines typed into the drawer after the generated source, one new node each: the first links from the
 * generated chart's last node (n<nodes - 1>), each next one from the one before.
 */
export function typedLines(nodes, count = 3) {
  const out = [];
  for (let k = 0; k < count; k++) out.push(`\n  ${k === 0 ? `n${nodes - 1}` : `t${k - 1}`} --> t${k}[Typed ${k}]`);
  return out;
}
