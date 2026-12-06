import { localize } from "../../api/translations";
import type { Category } from "../../api/types";

const nameCollator = new Intl.Collator(undefined, { sensitivity: "base" });
const MAX_TREE_AUTO_EXPAND = 50;

export interface TaxonomyNode {
  category: Category;
  children: TaxonomyNode[];
  directChildCount: number;
  totalDescendantCount: number;
  depth: number;
  enNameLower: string;
  frNameLower: string;
  searchHaystack: string;
}

export interface TaxonomyIndex {
  roots: TaxonomyNode[];
  byId: Map<string, TaxonomyNode>;
  allNodes: TaxonomyNode[];
  expandableIds: string[];
  totalCount: number;
  leafCount: number;
}

export interface FilteredTaxonomyTree {
  roots: TaxonomyNode[];
  autoExpandedIds: Set<string>;
  matchCount: number;
}

/** Returns the secondary translation when EN and FR differ, or null if none is set. */
export function secondaryTranslation(category: Category): string | null {
  const primary = localize(category.name);
  const en = category.name.en.trim();
  const fr = category.name.fr.trim();
  if (!en || !fr || en.toLocaleLowerCase() === fr.toLocaleLowerCase()) {
    return null;
  }
  return primary === en ? fr : en;
}

export function categoryPathLabel(category: Category, separator = " / "): string {
  return category.path.map((part) => localize(part.name)).join(separator);
}

export function ancestorIdsOf(category: Category): string[] {
  return category.path
    .slice(0, -1)
    .map((part) => part.id);
}

function sortNodes(nodes: TaxonomyNode[]): void {
  nodes.sort((a, b) =>
    nameCollator.compare(localize(a.category.name), localize(b.category.name))
    || a.category.id.localeCompare(b.category.id),
  );
  for (const node of nodes) {
    sortNodes(node.children);
  }
}

function finalizeMetrics(node: TaxonomyNode, depth: number): number {
  node.depth = depth;
  node.directChildCount = node.children.length;
  let descendants = 0;
  for (const child of node.children) {
    descendants += 1 + finalizeMetrics(child, depth + 1);
  }
  node.totalDescendantCount = descendants;
  return descendants;
}

export function buildTaxonomyIndex(categories: Category[]): TaxonomyIndex {
  const byId = new Map<string, TaxonomyNode>();
  for (const category of categories) {
    const enNameLower = category.name.en.toLocaleLowerCase();
    const frNameLower = category.name.fr.toLocaleLowerCase();
    const fullPathEn = category.path.map((part) => part.name.en.toLocaleLowerCase()).join(" / ");
    const fullPathFr = category.path.map((part) => part.name.fr.toLocaleLowerCase()).join(" / ");
    byId.set(category.id, {
      category,
      children: [],
      directChildCount: 0,
      totalDescendantCount: 0,
      depth: 0,
      enNameLower,
      frNameLower,
      searchHaystack: `${enNameLower} ${frNameLower} ${fullPathEn} ${fullPathFr}`,
    });
  }

  const roots: TaxonomyNode[] = [];
  for (const node of byId.values()) {
    const parent = node.category.parentId ? byId.get(node.category.parentId) : undefined;
    if (parent && parent.category.id !== node.category.id) {
      parent.children.push(node);
    } else {
      roots.push(node);
    }
  }

  sortNodes(roots);
  for (const root of roots) {
    finalizeMetrics(root, 0);
  }

  const allNodes: TaxonomyNode[] = [];
  const expandableIds: string[] = [];
  let leafCount = 0;

  function visit(node: TaxonomyNode): void {
    allNodes.push(node);
    if (node.directChildCount > 0) {
      expandableIds.push(node.category.id);
    } else {
      leafCount += 1;
    }
    for (const child of node.children) {
      visit(child);
    }
  }

  for (const root of roots) {
    visit(root);
  }

  return {
    roots,
    byId,
    allNodes,
    expandableIds,
    totalCount: allNodes.length,
    leafCount,
  };
}

function matchesNodeText(node: TaxonomyNode, needle: string): boolean {
  return node.enNameLower.includes(needle) || node.frNameLower.includes(needle);
}

/** Filters the hierarchy tree while keeping ancestor paths and expanding branches that contain direct matches. */
export function filterTaxonomyTree(roots: TaxonomyNode[], rawQuery: string): FilteredTaxonomyTree {
  const needle = rawQuery.trim().toLocaleLowerCase();
  if (!needle) {
    return { roots, autoExpandedIds: new Set(), matchCount: 0 };
  }

  const autoExpandedIds = new Set<string>();
  let matchCount = 0;

  function filterNode(
    node: TaxonomyNode,
    ancestorMatched: boolean,
  ): { node: TaxonomyNode; hasDirectMatch: boolean } | null {
    const selfMatched = matchesNodeText(node, needle);
    if (selfMatched) matchCount += 1;

    const filteredChildren: TaxonomyNode[] = [];
    let hasDirectDescendantMatch = false;
    for (const child of node.children) {
      const kept = filterNode(child, ancestorMatched || selfMatched);
      if (kept) {
        filteredChildren.push(kept.node);
        if (kept.hasDirectMatch) hasDirectDescendantMatch = true;
      }
    }

    if (selfMatched || ancestorMatched || filteredChildren.length > 0) {
      // Only auto-expand ancestors leading to a direct match, not every descendant of a matched parent.
      if (hasDirectDescendantMatch) {
        autoExpandedIds.add(node.category.id);
      }
      return {
        node: {
          ...node,
          children: filteredChildren,
        },
        hasDirectMatch: selfMatched || hasDirectDescendantMatch,
      };
    }
    return null;
  }

  const filteredRoots: TaxonomyNode[] = [];
  for (const root of roots) {
    const kept = filterNode(root, false);
    if (kept) filteredRoots.push(kept.node);
  }

  // Avoid mounting huge expanded subtrees on overly broad queries.
  const boundedAutoExpanded =
    needle.length >= 2 && autoExpandedIds.size <= MAX_TREE_AUTO_EXPAND
      ? autoExpandedIds
      : new Set<string>();

  return { roots: filteredRoots, autoExpandedIds: boundedAutoExpanded, matchCount };
}

/** Searches across category names, translations, parent names, and full hierarchy paths. */
export function searchTaxonomy(index: TaxonomyIndex, rawQuery: string): TaxonomyNode[] {
  const needle = rawQuery.trim().toLocaleLowerCase();
  if (!needle) {
    return index.allNodes.slice(0, 50);
  }

  const tokens = needle.split(/\s+/).filter(Boolean);
  const scored: Array<{ node: TaxonomyNode; score: number }> = [];

  for (const node of index.allNodes) {
    const { enNameLower, frNameLower, searchHaystack } = node;

    if (!tokens.every((token) => searchHaystack.includes(token))) {
      continue;
    }

    let score = 0;
    if (enNameLower === needle || frNameLower === needle) score += 100;
    else if (enNameLower.startsWith(needle) || frNameLower.startsWith(needle)) score += 60;
    else if (enNameLower.includes(needle) || frNameLower.includes(needle)) score += 40;
    else score += 15;

    scored.push({ node, score });
  }

  scored.sort((a, b) =>
    b.score - a.score
    || nameCollator.compare(localize(a.node.category.name), localize(b.node.category.name)),
  );

  return scored.slice(0, 50).map((entry) => entry.node);
}
