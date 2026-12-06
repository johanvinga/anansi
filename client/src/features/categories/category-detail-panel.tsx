import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FileText,
  FolderInput,
  FolderOpen,
  FolderPlus,
  FolderTree,
  MoreHorizontal,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import { Link } from "react-router-dom";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { errorMessage } from "../../api/client";
import { formatDateShort } from "../../api/format";
import { localize } from "../../api/translations";
import type { Category } from "../../api/types";
import { EntityMonogram } from "../../components/entity-monogram";
import { ErrorAlert } from "../../components/error-alert";
import { PaginationControls } from "../../components/pagination-controls";
import { TagBadgeList } from "../../components/tag-badge-list";
import { loadCatalogList } from "../catalogs/catalog-list";
import { secondaryTranslation, type TaxonomyIndex, type TaxonomyNode } from "./taxonomy-utils";

type DetailTab = "overview" | "subcategories" | "catalogs";

const PAGE_SIZE = 20;

interface CategoryDetailPanelProps {
  index: TaxonomyIndex;
  selectedNode?: TaxonomyNode;
  isAdmin: boolean;
  onSelectCategory: (categoryId: string | null) => void;
  onAddSubcategory: (parentId: string | null) => void;
  onEditCategory: (category: Category) => void;
  onMoveCategory: (category: Category) => void;
  onDeleteCategory: (category: Category) => void;
  onAssignCatalog: (category: Category) => void;
}

export function CategoryDetailPanel({
  index,
  selectedNode,
  isAdmin,
  onSelectCategory,
  onAddSubcategory,
  onEditCategory,
  onMoveCategory,
  onDeleteCategory,
  onAssignCatalog,
}: CategoryDetailPanelProps) {
  if (!selectedNode) {
    return (
      <TaxonomyRootOverview
        index={index}
        isAdmin={isAdmin}
        onSelectCategory={onSelectCategory}
        onAddRoot={() => onAddSubcategory(null)}
        onEditCategory={onEditCategory}
        onMoveCategory={onMoveCategory}
        onAddSubcategory={onAddSubcategory}
        onDeleteCategory={onDeleteCategory}
      />
    );
  }

  return (
    <SelectedCategoryDetail
      key={selectedNode.category.id}
      node={selectedNode}
      isAdmin={isAdmin}
      onSelectCategory={onSelectCategory}
      onAddSubcategory={onAddSubcategory}
      onEditCategory={onEditCategory}
      onMoveCategory={onMoveCategory}
      onDeleteCategory={onDeleteCategory}
      onAssignCatalog={onAssignCatalog}
    />
  );
}

interface SelectedCategoryDetailProps {
  node: TaxonomyNode;
  isAdmin: boolean;
  onSelectCategory: (categoryId: string | null) => void;
  onAddSubcategory: (parentId: string | null) => void;
  onEditCategory: (category: Category) => void;
  onMoveCategory: (category: Category) => void;
  onDeleteCategory: (category: Category) => void;
  onAssignCatalog: (category: Category) => void;
}

function SelectedCategoryDetail({
  node,
  isAdmin,
  onSelectCategory,
  onAddSubcategory,
  onEditCategory,
  onMoveCategory,
  onDeleteCategory,
  onAssignCatalog,
}: SelectedCategoryDetailProps) {
  const { t } = useTranslation();
  const { category } = node;
  const isLeaf = node.directChildCount === 0;
  const initialCatalogCount = category.catalogCount ?? 0;

  const [selectedTab, setSelectedTab] = useState<DetailTab | null>(null);
  const [subcategoriesPage, setSubcategoriesPage] = useState(1);
  const [catalogsPage, setCatalogsPage] = useState(1);

  const catalogsQuery = useQuery({
    queryKey: ["catalogs", "category", category.id, { page: catalogsPage, pageSize: PAGE_SIZE }],
    queryFn: () =>
      loadCatalogList({
        page: catalogsPage,
        pageSize: PAGE_SIZE,
        search: "",
        status: "",
        categoryIds: [category.id],
      }),
    placeholderData: keepPreviousData,
  });

  const connectedCatalogCount = catalogsQuery.data?.total ?? initialCatalogCount;
  const defaultTab: DetailTab = isLeaf
    ? (connectedCatalogCount > 0 ? "catalogs" : "overview")
    : "subcategories";
  const activeTab = selectedTab ?? defaultTab;

  const displayName = localize(category.name);
  const translation = secondaryTranslation(category);
  const updatedAt = category.updatedAt ?? category.createdAt;

  const healthStatus = translation
    ? {
        tone: "healthy" as const,
        label: t("categories.healthHealthy"),
        hint: t("categories.healthHealthyHint"),
      }
    : isLeaf
      ? {
          tone: "healthy" as const,
          label: t("categories.healthLeaf"),
          hint: t("categories.healthLeafHint"),
        }
      : {
          tone: "attention" as const,
          label: t("categories.healthNeedsTranslation"),
          hint: t("categories.healthNeedsTranslationHint"),
        };

  const pagedChildren = node.children.slice(
    (subcategoriesPage - 1) * PAGE_SIZE,
    subcategoriesPage * PAGE_SIZE,
  );

  function handleTabChange(next: string) {
    setSelectedTab(next as DetailTab);
  }

  return (
    <section aria-label={displayName} className="flex min-w-0 flex-1 flex-col bg-card">
      {/* Breadcrumb + Header */}
      <div className="flex flex-col gap-5 px-6 pt-5 pb-4">
        <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
          <button
            type="button"
            onClick={() => onSelectCategory(null)}
            className="rounded px-0.5 transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
          >
            {t("categories.allCategories")}
          </button>
          {category.path.map((part, idx) => {
            const isLast = idx === category.path.length - 1;
            const partLabel = localize(part.name);
            return (
              <span key={part.id} className="inline-flex items-center gap-1">
                <ChevronRight className="size-3.5 shrink-0 text-muted-foreground/70" aria-hidden="true" />
                {isLast ? (
                  <span className="font-medium text-foreground">{partLabel}</span>
                ) : (
                  <button
                    type="button"
                    onClick={() => onSelectCategory(part.id)}
                    className="rounded px-0.5 transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
                  >
                    {partLabel}
                  </button>
                )}
              </span>
            );
          })}
        </nav>

        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 items-center gap-3.5">
            <EntityMonogram
              name={displayName}
              seed={category.id}
              className="size-11 rounded-xl text-sm"
            />
            <div className="min-w-0">
              <h2 className="truncate text-2xl font-semibold tracking-tight text-foreground">
                {displayName}
              </h2>
              <p className="mt-0.5 truncate text-sm text-muted-foreground">
                {translation ?? t("categories.noTranslationAdded")}
              </p>
            </div>
          </div>

          {isAdmin ? (
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button type="button" variant="outline" size="default">
                    {t("categories.actions")}
                    <ChevronDown className="size-4 text-muted-foreground" aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-52">
                  <DropdownMenuItem onSelect={() => onEditCategory(category)}>
                    <Pencil className="size-4" aria-hidden="true" />
                    {t("categories.editCategory")}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => onMoveCategory(category)}>
                    <FolderInput className="size-4" aria-hidden="true" />
                    {t("categories.moveCategory")}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => onAddSubcategory(category.id)}>
                    <FolderPlus className="size-4" aria-hidden="true" />
                    {t("categories.addSubcategory")}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    variant="destructive"
                    onSelect={() => onDeleteCategory(category)}
                  >
                    <Trash2 className="size-4" aria-hidden="true" />
                    {t("categories.deleteCategory")}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>

              <Button type="button" onClick={() => onAddSubcategory(category.id)}>
                <Plus className="size-4" aria-hidden="true" />
                {t("categories.addSubcategory")}
              </Button>
            </div>
          ) : null}
        </div>

        {/* Metrics & Health strip */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-t pt-4">
          <div className="flex flex-wrap items-center gap-6 sm:gap-10">
            <MetricStat
              value={node.directChildCount}
              label={t("categories.directSubcategoriesLabel")}
            />
            <MetricStat
              value={node.totalDescendantCount}
              label={t("categories.totalDescendantsLabel")}
            />
            <MetricStat
              value={connectedCatalogCount}
              label={t("categories.connectedCatalogsLabel")}
            />
          </div>

          <div className="flex items-center gap-2.5">
            <span
              className={
                healthStatus.tone === "healthy"
                  ? "flex size-7 shrink-0 items-center justify-center rounded-full bg-emerald-500/12 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300"
                  : "flex size-7 shrink-0 items-center justify-center rounded-full bg-amber-500/15 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300"
              }
              aria-hidden="true"
            >
              {healthStatus.tone === "healthy" ? (
                <CheckCircle2 className="size-4" />
              ) : (
                <AlertCircle className="size-4" />
              )}
            </span>
            <div className="leading-tight">
              <p className="text-xs font-medium text-foreground">{healthStatus.label}</p>
              <p className="text-[11px] text-muted-foreground">{healthStatus.hint}</p>
            </div>
          </div>
        </div>
      </div>

      {/* Tabs */}
      <Tabs value={activeTab} onValueChange={handleTabChange} className="flex min-w-0 flex-1 flex-col gap-0">
        <div className="border-b px-6">
          <TabsList variant="line" className="h-10 gap-5 p-0">
            <TabsTrigger value="overview" className="px-0.5 py-2 text-sm">
              {t("categories.tabOverview")}
            </TabsTrigger>
            <TabsTrigger value="subcategories" className="px-0.5 py-2 text-sm">
              <span>{t("categories.tabSubcategories")}</span>
              <Badge
                variant="secondary"
                className="h-5 rounded px-1.5 text-[11px] font-normal tabular-nums text-muted-foreground"
              >
                {node.directChildCount}
              </Badge>
            </TabsTrigger>
            <TabsTrigger value="catalogs" className="px-0.5 py-2 text-sm">
              <span>{t("categories.tabCatalogs")}</span>
              <Badge
                variant="secondary"
                className="h-5 rounded px-1.5 text-[11px] font-normal tabular-nums text-muted-foreground"
              >
                {connectedCatalogCount}
              </Badge>
            </TabsTrigger>
          </TabsList>
        </div>

        {/* 1. Overview tab */}
        <TabsContent value="overview" className="p-6">
          <div className="space-y-6">
            <div className="rounded-lg border bg-muted/25 p-4">
              <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                {t("categories.overviewSummary")}
              </p>
              <p className="mt-1.5 text-sm leading-relaxed text-foreground">
                {isLeaf
                  ? t("categories.overviewLeafSummary", { name: displayName })
                  : t("categories.overviewBranchSummary", {
                      name: displayName,
                      direct: node.directChildCount,
                      descendants: node.totalDescendantCount,
                      catalogs: connectedCatalogCount,
                    })}
              </p>
            </div>

            <dl className="grid gap-5 sm:grid-cols-2">
              <div className="space-y-1">
                <dt className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                  {t("categories.overviewFullPath")}
                </dt>
                <dd className="flex flex-wrap items-center gap-1 text-sm text-foreground">
                  {category.path.map((part, idx) => (
                    <span key={part.id} className="inline-flex items-center gap-1">
                      {idx > 0 ? (
                        <ChevronRight className="size-3.5 text-muted-foreground" aria-hidden="true" />
                      ) : null}
                      {idx < category.path.length - 1 ? (
                        <button
                          type="button"
                          onClick={() => onSelectCategory(part.id)}
                          className="rounded hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          {localize(part.name)}
                        </button>
                      ) : (
                        <span className="font-medium">{localize(part.name)}</span>
                      )}
                    </span>
                  ))}
                </dd>
              </div>

              <div className="space-y-1">
                <dt className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                  {t("categories.overviewTranslation")}
                </dt>
                <dd className="text-sm text-foreground">
                  {translation ? (
                    <span>
                      {category.name.en}
                      <span className="mx-1.5 text-muted-foreground">/</span>
                      {category.name.fr}
                    </span>
                  ) : (
                    <span className="text-muted-foreground">{t("categories.noTranslationAdded")}</span>
                  )}
                </dd>
              </div>

              <div className="space-y-1">
                <dt className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                  {t("categories.overviewCreated")}
                </dt>
                <dd className="text-sm tabular-nums text-foreground">
                  {formatDateShort(category.createdAt)}
                </dd>
              </div>

              <div className="space-y-1">
                <dt className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                  {t("categories.overviewLastUpdated")}
                </dt>
                <dd className="text-sm tabular-nums text-foreground">
                  {formatDateShort(updatedAt)}
                </dd>
              </div>
            </dl>
          </div>
        </TabsContent>

        {/* 2. Subcategories tab */}
        <TabsContent value="subcategories" className="p-0">
          {node.children.length === 0 ? (
            <div className="p-8">
              <Empty className="border bg-muted/15 py-10">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <FolderOpen className="size-5" aria-hidden="true" />
                  </EmptyMedia>
                  <EmptyTitle>
                    {t("categories.subcategoriesEmptyTitle", { name: displayName })}
                  </EmptyTitle>
                  <EmptyDescription>
                    {t("categories.subcategoriesEmptyDescription")}
                  </EmptyDescription>
                </EmptyHeader>
                {isAdmin ? (
                  <EmptyContent>
                    <Button type="button" onClick={() => onAddSubcategory(category.id)}>
                      <Plus className="size-4" aria-hidden="true" />
                      {t("categories.addSubcategory")}
                    </Button>
                  </EmptyContent>
                ) : null}
              </Empty>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table aria-label={t("categories.tabSubcategories")}>
                <TableHeader className="bg-muted/30">
                  <TableRow>
                    <TableHead className="py-3 pl-6 text-xs font-medium text-muted-foreground">
                      {t("categories.name")}
                    </TableHead>
                    <TableHead className="py-3 text-xs font-medium text-muted-foreground">
                      {t("categories.subcategoriesColumnDirect")}
                    </TableHead>
                    <TableHead className="py-3 text-xs font-medium text-muted-foreground">
                      {t("categories.subcategoriesColumnCatalogs")}
                    </TableHead>
                    <TableHead className="hidden py-3 text-xs font-medium text-muted-foreground sm:table-cell">
                      {t("directory.dateAdded")}
                    </TableHead>
                    {isAdmin ? (
                      <TableHead className="py-3 pr-6 text-right text-xs font-medium text-muted-foreground">
                        <span className="sr-only">{t("categories.actions")}</span>
                      </TableHead>
                    ) : null}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {pagedChildren.map((childNode) => (
                    <SubcategoryTableRow
                      key={childNode.category.id}
                      childNode={childNode}
                      isAdmin={isAdmin}
                      onSelect={() => onSelectCategory(childNode.category.id)}
                      onEdit={() => onEditCategory(childNode.category)}
                      onMove={() => onMoveCategory(childNode.category)}
                      onAddSubcategory={() => onAddSubcategory(childNode.category.id)}
                      onDelete={() => onDeleteCategory(childNode.category)}
                    />
                  ))}
                </TableBody>
              </Table>
              {node.children.length > PAGE_SIZE ? (
                <PaginationControls
                  total={node.children.length}
                  pageSize={PAGE_SIZE}
                  page={subcategoriesPage}
                  onPageChange={setSubcategoriesPage}
                />
              ) : null}
            </div>
          )}
        </TabsContent>

        {/* 3. Catalogs tab */}
        <TabsContent value="catalogs" className="p-0">
          <div className="flex flex-wrap items-center justify-between gap-3 px-6 pt-5 pb-4">
            <div>
              <h3 className="text-sm font-semibold text-foreground">
                {t("categories.connectedCatalogsTitle")}
              </h3>
              <p className="text-xs text-muted-foreground">
                {t("categories.connectedCatalogsSubtitle", { name: displayName })}
              </p>
            </div>
            {isAdmin ? (
              <Button type="button" variant="outline" size="sm" onClick={() => onAssignCatalog(category)}>
                <Plus className="size-4" aria-hidden="true" />
                {t("categories.assignCatalog")}
              </Button>
            ) : null}
          </div>

          {catalogsQuery.error ? (
            <div className="px-6 pb-4">
              <ErrorAlert message={errorMessage(catalogsQuery.error)} />
            </div>
          ) : null}

          {catalogsQuery.isLoading ? (
            <p role="status" className="px-6 py-8 text-sm text-muted-foreground">
              {t("common.loading")}
            </p>
          ) : catalogsQuery.data && catalogsQuery.data.items.length === 0 ? (
            <div className="px-6 pb-8">
              <Empty className="border bg-muted/15 py-10">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <FileText className="size-5" aria-hidden="true" />
                  </EmptyMedia>
                  <EmptyTitle>{t("categories.noCatalogsInCategory")}</EmptyTitle>
                </EmptyHeader>
                {isAdmin ? (
                  <EmptyContent>
                    <Button type="button" variant="outline" onClick={() => onAssignCatalog(category)}>
                      <Plus className="size-4" aria-hidden="true" />
                      {t("categories.assignCatalog")}
                    </Button>
                  </EmptyContent>
                ) : null}
              </Empty>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table aria-label={t("categories.connectedCatalogsTitle")}>
                <TableHeader className="bg-muted/30">
                  <TableRow>
                    <TableHead className="py-2.5 pl-6 text-xs font-medium text-muted-foreground">
                      {t("catalogs.catalogName")}
                    </TableHead>
                    <TableHead className="hidden py-2.5 text-xs font-medium text-muted-foreground lg:table-cell">
                      {t("catalogs.catalogCategories")}
                    </TableHead>
                    <TableHead className="hidden py-2.5 text-xs font-medium text-muted-foreground sm:table-cell">
                      {t("categories.lastUpdatedColumn")}
                    </TableHead>
                    <TableHead className="py-2.5 pr-6 text-right text-xs font-medium text-muted-foreground">
                      <span className="sr-only">{t("categories.actions")}</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {catalogsQuery.data?.items.map((catalog) => (
                    <TableRow key={catalog.id} className="group">
                      <TableCell className="py-3.5 pl-6">
                        <div className="flex items-center gap-3">
                          <span
                            className="flex size-9 shrink-0 items-center justify-center rounded-lg border bg-muted/40 text-muted-foreground"
                            aria-hidden="true"
                          >
                            <FileText className="size-4" />
                          </span>
                          <div className="min-w-0">
                            <Link
                              to={`/catalogs/${catalog.id}/workspace`}
                              className="block truncate font-medium text-foreground hover:underline"
                            >
                              {catalog.name}
                            </Link>
                            <span className="block truncate text-xs text-muted-foreground">
                              {catalog.supplierName ?? t("catalogs.unassigned")}
                            </span>
                          </div>
                        </div>
                      </TableCell>
                      <TableCell className="hidden py-3.5 lg:table-cell">
                        <TagBadgeList tags={catalog.tags} maxVisible={3} />
                      </TableCell>
                      <TableCell className="hidden py-3.5 text-xs tabular-nums text-muted-foreground sm:table-cell">
                        {formatDateShort(catalog.updatedAt)}
                      </TableCell>
                      <TableCell className="py-3.5 pr-6 text-right">
                        <Button variant="ghost" size="icon-sm" asChild>
                          <Link
                            to={`/catalogs/${catalog.id}/workspace`}
                            aria-label={t("categories.openCatalogAria", { name: catalog.name })}
                          >
                            <ArrowRight className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-foreground motion-reduce:transition-none" />
                          </Link>
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              {catalogsQuery.data && catalogsQuery.data.total > PAGE_SIZE ? (
                <PaginationControls
                  total={catalogsQuery.data.total}
                  pageSize={PAGE_SIZE}
                  page={catalogsPage}
                  onPageChange={setCatalogsPage}
                />
              ) : null}
            </div>
          )}
        </TabsContent>
      </Tabs>
    </section>
  );
}

interface MetricStatProps {
  value: number;
  label: string;
}

function MetricStat({ value, label }: MetricStatProps) {
  return (
    <div className="flex flex-col">
      <span className="text-xl font-semibold tabular-nums text-foreground">{value}</span>
      <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
        {label}
      </span>
    </div>
  );
}

interface SubcategoryTableRowProps {
  childNode: TaxonomyNode;
  isAdmin: boolean;
  onSelect: () => void;
  onEdit: () => void;
  onMove: () => void;
  onAddSubcategory: () => void;
  onDelete: () => void;
}

function SubcategoryTableRow({
  childNode,
  isAdmin,
  onSelect,
  onEdit,
  onMove,
  onAddSubcategory,
  onDelete,
}: SubcategoryTableRowProps) {
  const { t } = useTranslation();
  const { category } = childNode;
  const displayName = localize(category.name);
  const translation = secondaryTranslation(category);
  const catalogCount = category.catalogCount ?? 0;

  return (
    <TableRow className="group">
      <TableCell className="py-3.5 pl-6">
        <button
          type="button"
          onClick={onSelect}
          className="flex w-full min-w-0 items-center gap-3 rounded text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <EntityMonogram name={displayName} seed={category.id} />
          <div className="min-w-0">
            <span className="flex items-center gap-1 font-medium text-foreground group-hover:underline">
              <span className="truncate">{displayName}</span>
              <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            </span>
            {translation ? (
              <span className="block truncate text-xs text-muted-foreground">{translation}</span>
            ) : null}
          </div>
        </button>
      </TableCell>
      <TableCell className="py-3.5 text-sm tabular-nums text-foreground">
        {childNode.directChildCount}
      </TableCell>
      <TableCell className="py-3.5 text-sm tabular-nums text-foreground">
        {catalogCount}
      </TableCell>
      <TableCell className="hidden py-3.5 text-sm tabular-nums text-muted-foreground sm:table-cell">
        {formatDateShort(category.createdAt)}
      </TableCell>
      {isAdmin ? (
        <TableCell className="py-3.5 pr-6 text-right">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={t("categories.actionsMenuAria", { name: displayName })}
              >
                <MoreHorizontal className="size-4" aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              <DropdownMenuItem onSelect={onSelect}>
                <FolderOpen className="size-4" aria-hidden="true" />
                {t("categories.openCategory")}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={onEdit}>
                <Pencil className="size-4" aria-hidden="true" />
                {t("categories.editCategory")}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={onMove}>
                <FolderInput className="size-4" aria-hidden="true" />
                {t("categories.moveCategory")}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={onAddSubcategory}>
                <FolderPlus className="size-4" aria-hidden="true" />
                {t("categories.addSubcategory")}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={onDelete}>
                <Trash2 className="size-4" aria-hidden="true" />
                {t("categories.deleteCategory")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </TableCell>
      ) : null}
    </TableRow>
  );
}

interface TaxonomyRootOverviewProps {
  index: TaxonomyIndex;
  isAdmin: boolean;
  onSelectCategory: (categoryId: string | null) => void;
  onAddRoot: () => void;
  onEditCategory: (category: Category) => void;
  onMoveCategory: (category: Category) => void;
  onAddSubcategory: (parentId: string | null) => void;
  onDeleteCategory: (category: Category) => void;
}

function TaxonomyRootOverview({
  index,
  isAdmin,
  onSelectCategory,
  onAddRoot,
  onEditCategory,
  onMoveCategory,
  onAddSubcategory,
  onDeleteCategory,
}: TaxonomyRootOverviewProps) {
  const { t } = useTranslation();
  const [page, setPage] = useState(1);
  const pagedRoots = index.roots.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  return (
    <section aria-label={t("categories.allCategories")} className="flex min-w-0 flex-1 flex-col bg-card">
      <div className="flex flex-col gap-5 border-b px-6 pt-5 pb-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <span
              className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"
              aria-hidden="true"
            >
              <FolderTree className="size-5" />
            </span>
            <div>
              <h2 className="text-2xl font-semibold tracking-tight text-foreground">
                {t("categories.allCategories")}
              </h2>
              <p className="mt-0.5 text-sm text-muted-foreground">
                {t("categories.rootOverviewSubtitle")}
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-6 border-t pt-4 sm:gap-10">
          <MetricStat value={index.roots.length} label={t("categories.rootCategoriesLabel")} />
          <MetricStat value={index.totalCount} label={t("categories.totalCategoriesLabel")} />
          <MetricStat value={index.leafCount} label={t("categories.leafCategoriesLabel")} />
        </div>
      </div>

      {index.roots.length === 0 ? (
        <div className="p-8">
          <Empty className="border bg-muted/15 py-10">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <FolderTree className="size-5" aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>{t("categories.noCategories")}</EmptyTitle>
              <EmptyDescription>{t("categories.createAtRootHint")}</EmptyDescription>
            </EmptyHeader>
            {isAdmin ? (
              <EmptyContent>
                <Button type="button" onClick={onAddRoot}>
                  <Plus className="size-4" aria-hidden="true" />
                  {t("categories.newRootCategory")}
                </Button>
              </EmptyContent>
            ) : null}
          </Empty>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <Table aria-label={t("categories.rootCategoriesLabel")}>
            <TableHeader className="bg-muted/30">
              <TableRow>
                <TableHead className="py-3 pl-6 text-xs font-medium text-muted-foreground">
                  {t("categories.name")}
                </TableHead>
                <TableHead className="py-3 text-xs font-medium text-muted-foreground">
                  {t("categories.subcategoriesColumnDirect")}
                </TableHead>
                <TableHead className="py-3 text-xs font-medium text-muted-foreground">
                  {t("categories.subcategoriesColumnCatalogs")}
                </TableHead>
                <TableHead className="hidden py-3 text-xs font-medium text-muted-foreground sm:table-cell">
                  {t("directory.dateAdded")}
                </TableHead>
                {isAdmin ? (
                  <TableHead className="py-3 pr-6 text-right text-xs font-medium text-muted-foreground">
                    <span className="sr-only">{t("categories.actions")}</span>
                  </TableHead>
                ) : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {pagedRoots.map((rootNode) => (
                <SubcategoryTableRow
                  key={rootNode.category.id}
                  childNode={rootNode}
                  isAdmin={isAdmin}
                  onSelect={() => onSelectCategory(rootNode.category.id)}
                  onEdit={() => onEditCategory(rootNode.category)}
                  onMove={() => onMoveCategory(rootNode.category)}
                  onAddSubcategory={() => onAddSubcategory(rootNode.category.id)}
                  onDelete={() => onDeleteCategory(rootNode.category)}
                />
              ))}
            </TableBody>
          </Table>
          {index.roots.length > PAGE_SIZE ? (
            <PaginationControls
              total={index.roots.length}
              pageSize={PAGE_SIZE}
              page={page}
              onPageChange={setPage}
            />
          ) : null}
        </div>
      )}
    </section>
  );
}
