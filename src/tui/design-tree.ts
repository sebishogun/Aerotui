/**
 * Design history DAG — pure layout logic for the gallery's tree view.
 *
 * Snapshots with a parentId form a genealogy (restore an old state, modify,
 * save → the new snapshot is that state's CHILD, i.e. a fork). Pre-fork
 * snapshots have no parentId: they are stitched into a single linear chain
 * in save order, which is faithful to how they were made.
 *
 * The layout is a DFS with box-drawing connectors (├─ └─ │) — the same
 * visual language as `git log --graph`, deterministic and unit-tested.
 */

import type { DesignSnapshot } from "./design-snapshots";

export interface TreeNode {
	snap: DesignSnapshot;
	children: TreeNode[];
	/** Depth from its root (root = 0). */
	depth: number;
}

export interface TreeLine {
	/** Snapshot id at this line. */
	id: string;
	/** Connector prefix (│ ├─ └─ …), ready to print before the label. */
	prefix: string;
	/** True when this node has ≥2 children (a fork point). */
	fork: boolean;
	depth: number;
}

/**
 * Build the forest from a snapshot list (any order). Legacy snapshots
 * (no parentId) are chained oldest→newest so pre-fork history stays one
 * readable line instead of exploding into disconnected roots.
 */
export function buildDesignForest(snaps: DesignSnapshot[]): TreeNode[] {
	const byId = new Map<string, TreeNode>();
	const sorted = [...snaps].sort((a, b) => a.savedAt - b.savedAt);
	for (const s of sorted) byId.set(s.id, { snap: s, children: [], depth: 0 });

	const roots: TreeNode[] = [];
	let prevLegacy: TreeNode | null = null;
	for (const s of sorted) {
		const node = byId.get(s.id);
		if (!node) continue;
		const parent = s.parentId ? byId.get(s.parentId) : undefined;
		if (parent) {
			parent.children.push(node);
		} else if (!s.parentId && prevLegacy) {
			// legacy chain: each parent-less snapshot hangs off the previous one
			prevLegacy.children.push(node);
		} else {
			roots.push(node);
		}
		if (!s.parentId) prevLegacy = node;
	}

	// depths via DFS
	const stack: TreeNode[] = [...roots];
	while (stack.length) {
		const n = stack.pop();
		if (!n) continue;
		for (const c of n.children) {
			c.depth = n.depth + 1;
			stack.push(c);
		}
	}
	return roots;
}

/** Flatten the forest to printable lines, children newest-last (DFS). */
export function layoutForest(roots: TreeNode[]): TreeLine[] {
	const lines: TreeLine[] = [];
	const walk = (node: TreeNode, ancestorsLast: boolean[]): void => {
		const prefix = ancestorsLast
			.slice(0, -1)
			.map((last) => (last ? "   " : "│  "))
			.join("")
			.concat(
				ancestorsLast.length === 0
					? ""
					: ancestorsLast[ancestorsLast.length - 1]
						? "└─ "
						: "├─ ",
			);
		lines.push({
			id: node.snap.id,
			prefix,
			fork: node.children.length > 1,
			depth: node.depth,
		});
		node.children.forEach((child, i) =>
			walk(child, [...ancestorsLast, i === node.children.length - 1]),
		);
	};
	for (const root of roots) walk(root, []);
	return lines;
}

/** Convenience: snapshots → printable lines in one call. */
export function designTreeLines(snaps: DesignSnapshot[]): TreeLine[] {
	return layoutForest(buildDesignForest(snaps));
}
