import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { CheckCircle2, FolderTree, Plus, Search, X } from "lucide-react";
import { Navigate, useLocation, useNavigate, useParams } from "react-router-dom";
import { useDefaultLayout } from "react-resizable-panels";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@/components/ui/resizable";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import { categoriesQueryOptions, CATEGORIES_QUERY_KEY } from "../../api/categories";
import { errorMessage } from "../../api/client";
import { localize } from "../../api/translations";
import type { Category } from "../../api/types";
import { useAuth } from "../../auth/auth-state";
import { ErrorAlert } from "../../components/error-alert";
import { useIsMobile } from "../../hooks/use-mobile";
import { useListParams } from "../../lib/use-list-params";
import { CategoryDetailPanel } from "./category-detail-panel";
import {
  AssignCatalogDialog,
  CreateCategoryDialog,
  DeleteCategoryDialog,
  EditCategoryDialog,
  MoveCategoryDialog,
} from "./category-dialogs";
import { CategorySearchDialog } from "./category-search-dialog";
import { categoryLocation } from "./category-location";
import { CategoryTreePanel } from "./category-tree-panel";
import { ancestorIdsOf, buildTaxonomyIndex } from "./taxonomy-utils";

interface ToastMessage {
  id: number;
  text: string;
}

export function CategoriesPage() {
  const { categoryId } = useParams<{ categoryId: string }>();
  const { user } = useAuth();
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { search: locationSearch } = useLocation();
  const searchParams = useListParams();
  const globalQuery = searchParams.getString("q");
  const treeQuery = searchParams.getString("tree");
  const queryClient = useQueryClient();
  const isAdmin = user?.role === "admin";
  const isMobile = useIsMobile();
  const { defaultLayout, onLayoutChanged } = useDefaultLayout({
    id: "category-explorer-layout",
    storage: localStorage,
  });

  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set());
  const [searchOpen, setSearchOpen] = useState(() => Boolean(globalQuery));
  const [mobileTreeOpen, setMobileTreeOpen] = useState(false);
  const [createParentId, setCreateParentId] = useState<string | null | undefined>(undefined);
  const [editing, setEditing] = useState<Category | null>(null);
  const [moving, setMoving] = useState<Category | null>(null);
  const [deleting, setDeleting] = useState<Category | null>(null);
  const [assigningCatalogFor, setAssigningCatalogFor] = useState<Category | null>(null);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const categoriesQuery = useQuery(categoriesQueryOptions);

  const allCategories = useMemo(() => categoriesQuery.data ?? [], [categoriesQuery.data]);
  const loaded = categoriesQuery.isSuccess;
  const taxonomy = useMemo(() => buildTaxonomyIndex(allCategories), [allCategories]);
  const selectedNode = categoryId ? taxonomy.byId.get(categoryId) : undefined;

  const effectiveExpandedIds = useMemo(() => {
    const next = new Set(expandedIds);
    if (selectedNode) {
      for (const id of ancestorIdsOf(selectedNode.category)) {
        if (!collapsedIds.has(id)) next.add(id);
      }
    }
    return next;
  }, [expandedIds, collapsedIds, selectedNode]);

  const showToast = useCallback((text: string) => {
    setToast({ id: Date.now(), text });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  // Global Cmd/Ctrl + K opens taxonomy search; Escape dismisses active toast.
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearchOpen((open) => !open);
        return;
      }
      if (event.key === "Escape" && toast) {
        setToast(null);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [toast]);

  const refreshRelated = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: CATEGORIES_QUERY_KEY });
    void queryClient.invalidateQueries({ queryKey: ["suppliers"] });
    void queryClient.invalidateQueries({ queryKey: ["supplier"] });
    void queryClient.invalidateQueries({ queryKey: ["catalogs"] });
    void queryClient.invalidateQueries({ queryKey: ["products"] });
  }, [queryClient]);

  const selectCategory = useCallback(
    (nextId: string | null) => {
      if (nextId) {
        const node = taxonomy.byId.get(nextId);
        if (node) {
          const ancestors = ancestorIdsOf(node.category);
          if (ancestors.length > 0) {
            setExpandedIds((prev) => {
              const next = new Set(prev);
              for (const id of ancestors) next.add(id);
              return next;
            });
            setCollapsedIds((prev) => {
              const next = new Set(prev);
              for (const id of ancestors) next.delete(id);
              return next;
            });
          }
        }
        navigate(categoryLocation(nextId, locationSearch));
      } else {
        navigate(categoryLocation(null, locationSearch));
      }
      setMobileTreeOpen(false);
    },
    [locationSearch, navigate, taxonomy.byId],
  );

  const toggleExpand = useCallback(
    (id: string) => {
      const currentlyExpanded = effectiveExpandedIds.has(id);
      setExpandedIds((prev) => {
        const next = new Set(prev);
        if (currentlyExpanded) next.delete(id);
        else next.add(id);
        return next;
      });
      setCollapsedIds((prev) => {
        const next = new Set(prev);
        if (currentlyExpanded) next.add(id);
        else next.delete(id);
        return next;
      });
    },
    [effectiveExpandedIds],
  );

  const expandAll = useCallback(() => {
    setExpandedIds(new Set(taxonomy.expandableIds));
    setCollapsedIds(new Set());
  }, [taxonomy.expandableIds]);

  const collapseAll = useCallback(() => {
    setExpandedIds(new Set());
    setCollapsedIds(new Set(taxonomy.expandableIds));
  }, [taxonomy.expandableIds]);

  if (loaded && categoryId && !selectedNode) {
    return <Navigate to={categoryLocation(null, locationSearch)} replace />;
  }

  return (
    <div className="flex flex-col gap-5">
      {/* Page header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
            {t("categories.explorerEyebrow")}
          </p>
          <h1 className="text-3xl font-semibold tracking-tight text-foreground">
            {t("categories.explorerTitle")}
          </h1>
          <p className="text-sm text-muted-foreground">
            {t("categories.explorerSubtitle")}
          </p>
        </div>

        {isAdmin ? (
          <Button size="lg" onClick={() => setCreateParentId(null)}>
            <Plus className="size-4" aria-hidden="true" />
            {t("categories.newRootCategory")}
          </Button>
        ) : null}
      </div>

      {/* Prominent global taxonomy search trigger */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => setSearchOpen(true)}
          aria-label={t("categories.globalSearchPlaceholder")}
          className="flex h-11 min-w-0 flex-1 items-center justify-between gap-3 rounded-xl border bg-card px-4 text-left text-sm text-muted-foreground shadow-xs transition-colors hover:border-ring/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
        >
          <span className="flex min-w-0 items-center gap-2.5">
            <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="truncate">{t("categories.globalSearchPlaceholder")}</span>
          </span>
          <kbd className="hidden shrink-0 items-center gap-0.5 rounded border bg-muted px-1.5 py-0.5 font-sans text-[11px] font-medium text-muted-foreground sm:inline-flex">
            <span aria-hidden="true">⌘</span>K
          </kbd>
        </button>

        {/* Mobile category tree drawer button */}
        <Button
          type="button"
          variant="outline"
          size="lg"
          className="h-11 shrink-0 md:hidden"
          onClick={() => setMobileTreeOpen(true)}
        >
          <FolderTree className="size-4" aria-hidden="true" />
          <span className="sr-only sm:not-sr-only">{t("categories.browseTree")}</span>
        </Button>
      </div>

      {categoriesQuery.error ? (
        <ErrorAlert message={errorMessage(categoriesQuery.error)} />
      ) : null}

      {/* Two-panel taxonomy explorer */}
      <Card className="gap-0 overflow-hidden py-0">
        {categoriesQuery.isLoading ? (
          <div className="flex min-h-96 items-center justify-center p-8">
            <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
              <Spinner />
              {t("common.loading")}
            </p>
          </div>
        ) : isMobile ? (
          <div className="flex min-h-[34rem] flex-col">
            <CategoryDetailPanel
              index={taxonomy}
              selectedNode={selectedNode}
              isAdmin={isAdmin}
              onSelectCategory={selectCategory}
              onAddSubcategory={(parentId) => setCreateParentId(parentId)}
              onEditCategory={setEditing}
              onMoveCategory={setMoving}
              onDeleteCategory={setDeleting}
              onAssignCatalog={setAssigningCatalogFor}
            />
          </div>
        ) : (
          <ResizablePanelGroup
            orientation="horizontal"
            defaultLayout={defaultLayout}
            onLayoutChanged={onLayoutChanged}
            className="min-h-[34rem]"
          >
            <ResizablePanel
              id="category-tree"
              defaultSize={400}
              minSize={220}
              maxSize="55%"
              className="flex max-h-[calc(100dvh-16rem)]"
            >
              <CategoryTreePanel
                index={taxonomy}
                selectedId={categoryId}
                expandedIds={effectiveExpandedIds}
                filterQuery={treeQuery}
                onFilterQueryChange={(value) => searchParams.setString("tree", value)}
                onSelect={selectCategory}
                onToggleExpand={toggleExpand}
                onExpandAll={expandAll}
                onCollapseAll={collapseAll}
                isAdmin={isAdmin}
                onCreateRoot={() => setCreateParentId(null)}
                className="w-full"
              />
            </ResizablePanel>

            <ResizableHandle withHandle />

            <ResizablePanel id="category-detail" minSize="40%" className="flex">
              <CategoryDetailPanel
                index={taxonomy}
                selectedNode={selectedNode}
                isAdmin={isAdmin}
                onSelectCategory={selectCategory}
                onAddSubcategory={(parentId) => setCreateParentId(parentId)}
                onEditCategory={setEditing}
                onMoveCategory={setMoving}
                onDeleteCategory={setDeleting}
                onAssignCatalog={setAssigningCatalogFor}
              />
            </ResizablePanel>
          </ResizablePanelGroup>
        )}
      </Card>

      {/* Mobile category tree drawer */}
      <Sheet open={mobileTreeOpen} onOpenChange={setMobileTreeOpen}>
        <SheetContent side="left" className="flex w-[88vw] max-w-sm flex-col gap-0 p-0">
          <SheetHeader className="sr-only">
            <SheetTitle>{t("categories.treeHeading")}</SheetTitle>
            <SheetDescription>{t("categories.explorerSubtitle")}</SheetDescription>
          </SheetHeader>
          <CategoryTreePanel
            index={taxonomy}
            selectedId={categoryId}
            expandedIds={effectiveExpandedIds}
            filterQuery={treeQuery}
            onFilterQueryChange={(value) => searchParams.setString("tree", value)}
            onSelect={selectCategory}
            onToggleExpand={toggleExpand}
            onExpandAll={expandAll}
            onCollapseAll={collapseAll}
            isAdmin={isAdmin}
            onCreateRoot={() => {
              setMobileTreeOpen(false);
              setCreateParentId(null);
            }}
            className="h-full"
          />
        </SheetContent>
      </Sheet>

      {/* Global taxonomy search command dialog */}
      <CategorySearchDialog
        open={searchOpen}
        onOpenChange={setSearchOpen}
        index={taxonomy}
        query={globalQuery}
        onQueryChange={(value) => searchParams.setString("q", value)}
        onSelectCategory={selectCategory}
      />

      {/* Category management dialogs */}
      {createParentId !== undefined ? (
        <CreateCategoryDialog
          parentId={createParentId}
          categories={allCategories}
          onClose={() => setCreateParentId(undefined)}
          onCreated={(created) => {
            setCreateParentId(undefined);
            refreshRelated();
            const ancestors = ancestorIdsOf(created);
            if (ancestors.length > 0) {
              setExpandedIds((prev) => {
                const next = new Set(prev);
                for (const id of ancestors) next.add(id);
                return next;
              });
            }
            navigate(categoryLocation(created.id, locationSearch));
            showToast(t("categories.toastCreated", { name: localize(created.name) }));
          }}
        />
      ) : null}

      {editing ? (
        <EditCategoryDialog
          category={editing}
          onClose={() => setEditing(null)}
          onSaved={(updated) => {
            setEditing(null);
            refreshRelated();
            showToast(t("categories.toastUpdated", { name: localize(updated.name) }));
          }}
        />
      ) : null}

      {moving ? (
        <MoveCategoryDialog
          category={moving}
          categories={allCategories}
          onClose={() => setMoving(null)}
          onSaved={(moved) => {
            setMoving(null);
            refreshRelated();
            const ancestors = ancestorIdsOf(moved);
            if (ancestors.length > 0) {
              setExpandedIds((prev) => {
                const next = new Set(prev);
                for (const id of ancestors) next.add(id);
                return next;
              });
            }
            showToast(t("categories.toastMoved", { name: localize(moved.name) }));
          }}
        />
      ) : null}

      {deleting ? (
        <DeleteCategoryDialog
          category={deleting}
          categories={allCategories}
          onClose={() => setDeleting(null)}
          onDeleted={() => {
            const deletedName = localize(deleting.name);
            const deletedCurrent = deleting.id === categoryId;
            const parentId = deleting.parentId;
            setDeleting(null);
            refreshRelated();
            if (deletedCurrent) {
              navigate(categoryLocation(parentId, locationSearch), { replace: true });
            }
            showToast(t("categories.toastDeleted", { name: deletedName }));
          }}
        />
      ) : null}

      {assigningCatalogFor ? (
        <AssignCatalogDialog
          category={assigningCatalogFor}
          onClose={() => setAssigningCatalogFor(null)}
          onAssigned={(catalogName) => {
            const targetName = localize(assigningCatalogFor.name);
            setAssigningCatalogFor(null);
            refreshRelated();
            showToast(
              t("categories.toastCatalogAssigned", {
                catalog: catalogName,
                category: targetName,
              }),
            );
          }}
        />
      ) : null}

      {/* Accessible confirmation toast */}
      {toast ? (
        <div
          role="status"
          aria-live="polite"
          className="fixed right-5 bottom-5 z-50 flex max-w-sm items-center gap-2.5 rounded-lg border bg-card px-4 py-3 text-sm text-foreground shadow-lg"
        >
          <CheckCircle2 className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
          <span className="flex-1">{toast.text}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label={t("categories.dismissNotification")}
            className="flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X className="size-3.5" aria-hidden="true" />
          </button>
        </div>
      ) : null}
    </div>
  );
}

