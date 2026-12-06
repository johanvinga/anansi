import { localize } from "../../api/translations";
import type { Category } from "../../api/types";

export interface TaxonomyNode {
  category: Category;
  children: TaxonomyNode[];
  directChildCount: number;
  totalDescendantCount: number;
  depth: number;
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
    localize(a.category.name).localeCompare(localize(b.category.name), undefined, { sensitivity: "base" })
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
    byId.set(category.id, {
      category,
      children: [],
      directChildCount: 0,
      totalDescendantCount: 0,
      depth: 0,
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

function matchesCategoryText(category: Category, needle: string): boolean {
  if (category.name.en.toLocaleLowerCase().includes(needle)) return true;
  if (category.name.fr.toLocaleLowerCase().includes(needle)) return true;
  return false;
}

/** Filters the hierarchy tree while keeping ancestor paths and expanding branches that contain matches. */
export function filterTaxonomyTree(roots: TaxonomyNode[], rawQuery: string): FilteredTaxonomyTree {
  const needle = rawQuery.trim().toLocaleLowerCase();
  if (!needle) {
    return { roots, autoExpandedIds: new Set(), matchCount: 0 };
  }

  const autoExpandedIds = new Set<string>();
  let matchCount = 0;

  function filterNode(node: TaxonomyNode, ancestorMatched: boolean): TaxonomyNode | null {
    const selfMatched = matchesCategoryText(node.category, needle);
    if (selfMatched) matchCount += 1;

    const filteredChildren: TaxonomyNode[] = [];
    for (const child of node.children) {
      const kept = filterNode(child, ancestorMatched || selfMatched);
      if (kept) filteredChildren.push(kept);
    }

    if (selfMatched || ancestorMatched || filteredChildren.length > 0) {
      if (filteredChildren.length > 0) {
        autoExpandedIds.add(node.category.id);
      }
      return {
        ...node,
        children: filteredChildren,
      };
    }
    return null;
  }

  const filteredRoots: TaxonomyNode[] = [];
  for (const root of roots) {
    const kept = filterNode(root, false);
    if (kept) filteredRoots.push(kept);
  }

  return { roots: filteredRoots, autoExpandedIds, matchCount };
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
    const { category } = node;
    const enName = category.name.en.toLocaleLowerCase();
    const frName = category.name.fr.toLocaleLowerCase();
    const fullPathEn = category.path.map((part) => part.name.en.toLocaleLowerCase()).join(" / ");
    const fullPathFr = category.path.map((part) => part.name.fr.toLocaleLowerCase()).join(" / ");
    const haystack = `${enName} ${frName} ${fullPathEn} ${fullPathFr}`;

    if (!tokens.every((token) => haystack.includes(token))) {
      continue;
    }

    let score = 0;
    if (enName === needle || frName === needle) score += 100;
    else if (enName.startsWith(needle) || frName.startsWith(needle)) score += 60;
    else if (enName.includes(needle) || frName.includes(needle)) score += 40;
    else score += 15;

    scored.push({ node, score });
  }

  scored.sort((a, b) =>
    b.score - a.score
    || localize(a.node.category.name).localeCompare(localize(b.node.category.name), undefined, { sensitivity: "base" }),
  );

  return scored.slice(0, 50).map((entry) => entry.node);
}
