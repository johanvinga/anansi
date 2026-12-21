import { memo, useDeferredValue, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronRight, Folder, FolderOpen, Plus, Search, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { ScrollArea } from "@/components/ui/scroll-area";
import { localize } from "../../api/translations";
import { cn } from "../../lib/utils";
import { filterTaxonomyTree, type TaxonomyIndex, type TaxonomyNode } from "./taxonomy-utils";

const TREE_FILTER_DEBOUNCE_MS = 150;

interface CategoryTreePanelProps {
  index: TaxonomyIndex;
  selectedId?: string;
  expandedIds: Set<string>;
  filterQuery: string;
  onFilterQueryChange: (query: string) => void;
  onSelect: (categoryId: string) => void;
  onToggleExpand: (categoryId: string) => void;
  onExpandAll: () => void;
  onCollapseAll: () => void;
  isAdmin: boolean;
  onCreateRoot: () => void;
  className?: string;
}

export function CategoryTreePanel({
  index,
  selectedId,
  expandedIds,
  filterQuery,
  onFilterQueryChange,
  onSelect,
  onToggleExpand,
  onExpandAll,
  onCollapseAll,
  isAdmin,
  onCreateRoot,
  className,
}: CategoryTreePanelProps) {
  const { t } = useTranslation();
  const [debouncedFilter, setDebouncedFilter] = useState(() => filterQuery.trim());

  useEffect(() => {
    const trimmed = filterQuery.trim();
    if (trimmed === debouncedFilter) return;
    const timer = window.setTimeout(() => setDebouncedFilter(trimmed), TREE_FILTER_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [filterQuery, debouncedFilter]);

  const activeFilter = filterQuery.trim() ? debouncedFilter : "";
  const deferredFilter = useDeferredValue(activeFilter);

  const filtered = useMemo(
    () => filterTaxonomyTree(index.roots, deferredFilter),
    [index.roots, deferredFilter],
  );

  const effectiveExpanded = useMemo(() => {
    if (!deferredFilter) return expandedIds;
    if (filtered.autoExpandedIds.size === 0) return expandedIds;
    const merged = new Set(expandedIds);
    for (const id of filtered.autoExpandedIds) merged.add(id);
    return merged;
  }, [deferredFilter, expandedIds, filtered.autoExpandedIds]);

  const anyExpanded = index.expandableIds.some((id) => expandedIds.has(id));

  return (
    <aside
      aria-label={t("categories.treeHeading")}
      className={cn("flex min-h-0 flex-col bg-card", className)}
    >
      <div className="flex items-center justify-between gap-2 border-b px-4 py-3">
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            {t("categories.treeHeading")}
          </span>
          <Badge
            variant="secondary"
            className="h-5 rounded px-1.5 text-[11px] font-medium tabular-nums text-muted-foreground"
            title={t("categories.rootCategoriesLabel")}
          >
            {index.roots.length}
          </Badge>
        </div>
        {index.expandableIds.length > 0 ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
            onClick={anyExpanded ? onCollapseAll : onExpandAll}
          >
            {anyExpanded ? t("categories.collapseAll") : t("categories.expandAll")}
          </Button>
        ) : null}
      </div>

      <div className="border-b px-3 py-2.5">
        <InputGroup>
          <InputGroupAddon align="inline-start">
            <Search className="size-3.5 text-muted-foreground" aria-hidden="true" />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            aria-label={t("categories.filterTreeLabel")}
            placeholder={t("categories.filterTreePlaceholder")}
            value={filterQuery}
            onChange={(event) => onFilterQueryChange(event.target.value)}
            className="h-8 bg-transparent text-xs"
          />
          {filterQuery ? (
            <InputGroupAddon align="inline-end">
              <button
                type="button"
                aria-label={t("common.clear")}
                onClick={() => onFilterQueryChange("")}
                className="flex size-5 items-center justify-center rounded-sm text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <X className="size-3.5" aria-hidden="true" />
              </button>
            </InputGroupAddon>
          ) : null}
        </InputGroup>
      </div>

      <div className="flex items-center justify-between px-4 pt-2.5 pb-1.5 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
        <span>{t("categories.treeColumnCategory")}</span>
        <span>{t("categories.treeColumnDescendants")}</span>
      </div>

      <ScrollArea className="min-h-0 flex-1">
        <div className="px-2 pb-3">
          {filtered.roots.length === 0 ? (
            <p className="px-2 py-8 text-center text-xs text-muted-foreground">
              {deferredFilter
                ? t("categories.filterTreeEmpty", { query: deferredFilter })
                : t("categories.noCategories")}
            </p>
          ) : (
            <ul role="tree" aria-label={t("categories.treeHeading")} className="space-y-0.5">
              {filtered.roots.map((node) => (
                <CategoryTreeItem
                  key={node.category.id}
                  node={node}
                  selectedId={selectedId}
                  expandedIds={effectiveExpanded}
                  onSelect={onSelect}
                  onToggleExpand={onToggleExpand}
                  isRoot
                />
              ))}
            </ul>
          )}
        </div>
      </ScrollArea>

      {isAdmin ? (
        <div className="border-t p-2.5">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="w-full justify-start gap-2 text-xs font-medium text-muted-foreground hover:text-foreground"
            onClick={onCreateRoot}
          >
            <Plus className="size-3.5" aria-hidden="true" />
            {t("categories.newRootCategory")}
          </Button>
        </div>
      ) : null}
    </aside>
  );
}

interface CategoryTreeItemProps {
  node: TaxonomyNode;
  selectedId?: string;
  expandedIds: Set<string>;
  onSelect: (categoryId: string) => void;
  onToggleExpand: (categoryId: string) => void;
  isRoot?: boolean;
}

const CategoryTreeItem = memo(function CategoryTreeItem({
  node,
  selectedId,
  expandedIds,
  onSelect,
  onToggleExpand,
  isRoot = false,
}: CategoryTreeItemProps) {
  const { t } = useTranslation();
  const hasChildren = node.children.length > 0;
  const isExpanded = hasChildren && expandedIds.has(node.category.id);
  const isSelected = selectedId === node.category.id;
  const displayName = localize(node.category.name);

  return (
    <li
      role="treeitem"
      aria-expanded={hasChildren ? isExpanded : undefined}
      aria-selected={isSelected}
      className="relative"
    >
      {!isRoot ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute top-4 -left-2.5 h-px w-2.5 bg-border"
        />
      ) : null}

      <div
        className={cn(
          "group flex items-center gap-1 rounded-md px-1.5 py-1.5 text-sm transition-colors motion-reduce:transition-none",
          isSelected
            ? "bg-primary/10 font-medium text-foreground ring-1 ring-primary/20 dark:bg-primary/20 dark:ring-primary/30"
            : "text-foreground/85 hover:bg-muted/70 hover:text-foreground",
        )}
      >
        {hasChildren ? (
          <button
            type="button"
            aria-label={
              isExpanded
                ? t("categories.collapseNodeAria", { name: displayName })
                : t("categories.expandNodeAria", { name: displayName })
            }
            aria-expanded={isExpanded}
            onClick={(event) => {
              event.stopPropagation();
              onToggleExpand(node.category.id);
            }}
            className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ChevronRight
              className={cn(
                "size-3.5 transition-transform motion-reduce:transition-none",
                isExpanded && "rotate-90",
              )}
              aria-hidden="true"
            />
          </button>
        ) : (
          <span className="size-5 shrink-0" aria-hidden="true" />
        )}

        <button
          type="button"
          onClick={() => onSelect(node.category.id)}
          className="flex min-w-0 flex-1 items-center gap-2 rounded text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {isExpanded ? (
            <FolderOpen
              className={cn(
                "size-3.5 shrink-0",
                isSelected ? "text-primary" : "text-muted-foreground group-hover:text-foreground/80",
              )}
              aria-hidden="true"
            />
          ) : (
            <Folder
              className={cn(
                "size-3.5 shrink-0",
                isSelected ? "text-primary" : "text-muted-foreground group-hover:text-foreground/80",
              )}
              aria-hidden="true"
            />
          )}
          <span className="truncate text-[13px] leading-snug" title={displayName}>
            {displayName}
          </span>
          <span
            className="ml-auto shrink-0 pl-2 text-xs tabular-nums text-muted-foreground"
            aria-label={t("categories.descendantsAria", { count: node.totalDescendantCount })}
            title={t("categories.descendantsAria", { count: node.totalDescendantCount })}
          >
            {node.totalDescendantCount}
          </span>
        </button>
      </div>

      {isExpanded ? (
        <ul
          role="group"
          className="relative mt-0.5 ml-4 space-y-0.5 border-l border-border pl-2.5"
        >
          {node.children.map((child) => (
            <CategoryTreeItem
              key={child.category.id}
              node={child}
              selectedId={selectedId}
              expandedIds={expandedIds}
              onSelect={onSelect}
              onToggleExpand={onToggleExpand}
            />
          ))}
        </ul>
      ) : null}
    </li>
  );
});
