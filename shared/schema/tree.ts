/**
 * Walks the trees the reference data holds (countries, roles, kennel club groups), given each
 * node's parent and children as the indexes in reference.ts keep them.
 */
import { frozenList, frozenMap } from "./valueCache";

type TreeNode = Readonly<{ slug: string; parentSlug: string | null }>;

/** Every node below `slug`, each before its own children, siblings in the order given. */
export const descendantsOf = <Node extends TreeNode>(
  childrenOf: ReadonlyMap<string, readonly Node[]>,
  slug: string,
): Node[] => {
  const below: Node[] = [];
  const visit = (parent: string) => {
    for (const child of childrenOf.get(parent) ?? []) {
      below.push(child);
      visit(child.slug);
    }
  };
  visit(slug);
  return below;
};

/** Every node above `node`, from the top of the tree down to its parent. */
export const ancestorsOf = <Node extends TreeNode>(
  bySlug: ReadonlyMap<string, Node>,
  node: Node,
): Node[] => {
  const ancestors: Node[] = [];
  // The data check rejects loops; the bound only stops a broken load from hanging.
  for (
    let parent = node.parentSlug === null ? undefined : bySlug.get(node.parentSlug);
    parent && ancestors.length < bySlug.size;
    parent = parent.parentSlug === null ? undefined : bySlug.get(parent.parentSlug)
  ) {
    ancestors.unshift(parent);
  }
  return ancestors;
};

/** The children of each node, by its parent's slug, in the order given; frozen throughout. */
export const childrenIndex = <Node extends TreeNode>(
  nodes: readonly Node[],
): ReadonlyMap<string, readonly Node[]> => {
  const childrenOf = new Map<string, Node[]>();
  for (const node of nodes) {
    if (node.parentSlug === null) continue;
    const siblings = childrenOf.get(node.parentSlug);
    if (siblings) siblings.push(node);
    else childrenOf.set(node.parentSlug, [node]);
  }
  return frozenMap([...childrenOf].map(([slug, children]) => [slug, frozenList(children)]));
};
