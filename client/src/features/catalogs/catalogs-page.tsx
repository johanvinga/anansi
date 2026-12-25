import { useTranslation } from "react-i18next";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, BookOpen, Download, Eye, History, MoreHorizontal, Pencil, Plus, ScanSearch, Sparkles, Trash2 } from "lucide-react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { apiRequest, errorMessage } from "../../api/client";
import { formatDateShort, formatSize } from "../../api/format";
import { loadSettings } from "../../api/settings";
import type { CatalogAnalysisStatus, CatalogWithSupplier } from "../../api/types";
import { useAuth } from "../../auth/auth-state";
import { ErrorAlert, SuccessAlert } from "../../components/error-alert";
import { BulkDeleteControls, BulkSelectItem, BulkSelectPage } from "../../components/bulk-delete";
import { useBulkDelete } from "../../hooks/use-bulk-delete";
import { DirectoryListLayout } from "../../components/directory-list-layout";
import { EntityMonogram } from "../../components/entity-monogram";
import { TagBadgeList } from "../../components/tag-badge-list";
import { CategoryTreeFilter } from "../../components/category-tree-filter";
import { PaginationControls } from "../../components/pagination-controls";
import { SelectField } from "../../components/select-field";
import { TableEmptyRow } from "../../components/table-empty-row";
import { catalogListKey, loadCatalogList } from "./catalog-list";
import { catalogSortFromParams, nextCatalogSort, type CatalogSort, type CatalogSortBy } from "./catalog-sort";
import { UploadCatalogDialog } from "./upload-catalog-dialog";
import { CatalogExtractionDialog } from "./catalog-extraction-dialog";
import { CatalogEditDialog } from "./catalog-edit-dialog";
import { BatchRunsPanel } from "./batch-runs-panel";
import { PopulateModeDialog } from "./populate-mode-dialog";
import { ConfirmDialog } from "../../components/confirm-dialog";
import { IconAction } from "../../components/icon-action";
import { PinItemButton } from "../../components/pin-item-button";
import { ShareItemButton } from "../../components/share-item-button";
import { usePagedList, usePageClamp } from "../../lib/use-paged-list";

const ANALYSIS_STATUSES: CatalogAnalysisStatus[] = ["not_processed", "queued", "batch_queued", "processing", "metadata_only", "processed", "failed"];

/** The batch option is only offered from this selection size (design decision Q4). */
const BATCH_MIN_SELECTION = 5;

interface SortableCatalogHeadProps {
  label: string;
  sortBy: CatalogSortBy;
  sort: CatalogSort;
  className: string;
  onSort: (sortBy: CatalogSortBy) => void;
}

function SortableCatalogHead({ label, sortBy, sort, className, onSort }: SortableCatalogHeadProps) {
  const { t } = useTranslation();
  const active = sort.sortBy === sortBy;
  const Icon = active ? (sort.sortOrder === "asc" ? ArrowUp : ArrowDown) : ArrowUpDown;
  return (
    <TableHead className={className} aria-sort={active ? (sort.sortOrder === "asc" ? "ascending" : "descending") : undefined}>
      <Button type="button" variant="ghost" size="sm" className="-ml-2 h-8 gap-1 px-2 text-xs font-medium" onClick={() => onSort(sortBy)} aria-label={t("catalogs.sortBy", { column: label })}>
        {label}<Icon aria-hidden="true" />
      </Button>
    </TableHead>
  );
}

interface CatalogActionsProps {
  catalog: CatalogWithSupplier;
  isAdmin: boolean;
  analysisEnabled: boolean;
  onEdit: (catalog: CatalogWithSupplier) => void;
  onDelete: (catalog: CatalogWithSupplier) => void;
  onReview: (catalog: CatalogWithSupplier) => void;
  onPopulate: (catalog: CatalogWithSupplier) => void;
  onPinChange: () => void;
}

function needsPopulating(catalog: CatalogWithSupplier): boolean {
  return !catalog.supplierId || catalog.tags.length === 0;
}

function CatalogActions({
  catalog,
  isAdmin,
  analysisEnabled,
  onEdit,
  onDelete,
  onReview,
  onPopulate,
  onPinChange,
}: CatalogActionsProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { search: listSearch } = useLocation();
  const analyzing = catalog.analysisStatus === "queued" || catalog.analysisStatus === "processing";

  return (
    <div className="flex items-center justify-end gap-1">
      {isAdmin && analysisEnabled && needsPopulating(catalog) ? (
        <IconAction
          label={t("catalogs.populate")}
          icon={Sparkles}
          disabled={analyzing}
          onClick={() => onPopulate(catalog)}
        />
      ) : null}
      <PinItemButton
        itemType="catalog"
        itemId={catalog.id}
        label={catalog.name}
        initialPinned={catalog.pinned}
        onChange={onPinChange}
      />
      <ShareItemButton itemType="catalog" itemId={catalog.id} itemName={catalog.name} iconOnly />
      <IconAction
        label={t("catalogs.viewCatalog", { name: catalog.name })}
        icon={Eye}
        onClick={() => navigate(`/catalogs/${catalog.id}/workspace${listSearch}`)}
      />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={t("suppliers.actions")}
          >
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-44">
          <DropdownMenuItem onSelect={() => onEdit(catalog)}>
            {isAdmin ? <Pencil /> : <BookOpen />}
            {isAdmin ? t("catalogs.editCatalog") : t("catalogs.catalogDetails")}
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <a href={`/api/v1/catalogs/${catalog.id}/download`}>
              <Download />
              {t("common.download")}
            </a>
          </DropdownMenuItem>
          {analysisEnabled ? (
            <DropdownMenuItem onSelect={() => onReview(catalog)}>
              <ScanSearch />
              {t("catalogs.reviewButton")}
            </DropdownMenuItem>
          ) : null}
          {isAdmin ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                variant="destructive"
                onSelect={() => onDelete(catalog)}
              >
                <Trash2 />
                {t("common.delete")}
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

/** Global catalogs list: every supplier's catalogs in one table, searchable by name/version/
 * supplier, filterable by catalog or supplier categories, and sortable (FR-CLG-22). */
export function CatalogsPage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { search: listSearch } = useLocation();
  const isAdmin = user?.role === "admin";
  const list = usePagedList();
  const { search, page, pageSize } = list;
  const categoryIds = list.getFilters("tag");
  const status = list.getFilter("status");
  const pinnedOnly = list.getFilter("pinned") === "true";
  const sort = catalogSortFromParams(list.getFilter("sortBy"), list.getFilter("sortOrder"));
  const [uploadOpen, setUploadOpen] = useState(false);
  const [reviewing, setReviewing] = useState<CatalogWithSupplier | null>(null);
  const [editing, setEditing] = useState<CatalogWithSupplier | null>(null);
  const [deleting, setDeleting] = useState<CatalogWithSupplier | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [populating, setPopulating] = useState(false);
  const [populateError, setPopulateError] = useState<string | null>(null);
  const [populateNotice, setPopulateNotice] = useState<string | null>(null);
  const [batchChoice, setBatchChoice] = useState<string[] | null>(null);
  const [runsOpen, setRunsOpen] = useState(false);
  const queryClient = useQueryClient();
  const settingsQuery = useQuery({ queryKey: ["settings"], queryFn: loadSettings });
  const analysisEnabled = settingsQuery.data?.catalogExtractionEnabled === true;
  const batchEnabled = analysisEnabled && settingsQuery.data?.catalogBatchEnabled === true;
  const showAnalysisStatus = analysisEnabled || Boolean(status);
  function loadCatalogs(targetPage: number, size: number) {
    return loadCatalogList({ page: targetPage, pageSize: size, search, status, categoryIds, pinnedOnly, ...sort });
  }
  const catalogsQuery = useQuery({
    queryKey: catalogListKey({ page, pageSize, search, status, categoryIds, pinnedOnly, ...sort }),
    queryFn: () => loadCatalogs(page, pageSize),
    placeholderData: keepPreviousData,
    // Keep the list fresh while analysis jobs fill in suppliers and tags.
    refetchInterval: (query) =>
      (analysisEnabled && Boolean(status)) || query.state.data?.items.some((item) => item.analysisStatus === "queued" || item.analysisStatus === "processing")
        ? 3000
        : false,
  });
  const result = catalogsQuery.data;
  usePageClamp(list, result?.total);
  const bulk = useBulkDelete({
    scope: JSON.stringify({ search, categoryIds, status, pinnedOnly }),
    endpoint: "catalogs",
    loadPage: async (targetPage, size) => {
      const response = await loadCatalogs(targetPage, size);
      return { total: response.total, items: response.items.map((item) => ({ id: item.id, label: item.name })) };
    },
    onDeleted: async () => {
      await Promise.all(["catalogs", "supplier", "suppliers", "categories"].map((key) => queryClient.invalidateQueries({ queryKey: [key] })));
    },
  });
  const visibleItems = (result?.items ?? []).map((item) => ({ id: item.id, label: item.name }));

  function changeSort(sortBy: CatalogSortBy) {
    list.setFilterValues({ ...nextCatalogSort(sort, sortBy) });
  }

  async function populate(ids: string[], mode: "immediate" | "batch" = "immediate") {
    setPopulating(true);
    setPopulateError(null);
    setPopulateNotice(null);
    try {
      const response = await apiRequest<{ results: { catalogId: string; outcome: string }[] }>(
        "POST",
        "/catalogs/populate",
        { catalogIds: ids, mode },
      );
      const queued = response.results.filter((item) => item.outcome === "queued").length;
      if (mode === "batch") {
        setPopulateNotice(
          queued > 0
            ? t("catalogs.batchPopulateQueued", { count: queued, skipped: ids.length - queued })
            : t("catalogs.populateNothing"),
        );
        if (queued > 0) setRunsOpen(true);
      } else {
        setPopulateNotice(queued > 0 ? t("catalogs.populateQueued", { count: queued }) : t("catalogs.populateNothing"));
      }
      setBatchChoice(null);
      await queryClient.invalidateQueries({ queryKey: ["catalogs"] });
    } catch (error) {
      setPopulateError(errorMessage(error));
    } finally {
      setPopulating(false);
    }
  }

  /** Opens the mode choice for large selections when batch is available; otherwise populates immediately. */
  function startPopulate(ids: string[]) {
    if (batchEnabled && ids.length >= BATCH_MIN_SELECTION) setBatchChoice(ids);
    else void populate(ids);
  }

  async function deleteCatalog() {
    if (!deleting) return;
    const id = deleting.id;
    setDeleting(null);
    try {
      await apiRequest("DELETE", `/catalogs/${id}`);
      bulk.remove(id);
      setDeleteError(null);
      void queryClient.invalidateQueries({ queryKey: ["catalogs"] });
    } catch (error) {
      setDeleteError(errorMessage(error));
    }
  }

  return (
    <>
      <DirectoryListLayout
        eyebrow={t("directory.catalogsEyebrow")}
        title={t("catalogs.title")}
        subtitle={t("directory.catalogsSubtitle")}
        allTabLabel={t("directory.allCatalogs")}
        allTabIcon={BookOpen}
        allTotal={result?.allTotal ?? result?.total}
        pinnedTotal={result?.pinnedTotal}
        pinnedOnly={pinnedOnly}
        onPinnedOnlyChange={(value) => list.setFilter("pinned", value ? "true" : null)}
        statusLabel={t("directory.catalogsStatus")}
        actions={
          <>
            {isAdmin && batchEnabled ? (
              <Button size="lg" variant={runsOpen ? "secondary" : "outline"} onClick={() => setRunsOpen((open) => !open)}>
                <History />
                {t("catalogs.batchRunsButton")}
              </Button>
            ) : null}
            {isAdmin ? (
              <Button size="lg" onClick={() => setUploadOpen(true)}>
                <Plus />
                {t("catalogs.uploadCatalog")}
              </Button>
            ) : null}
          </>
        }
        searchLabel={t("catalogs.searchLabel")}
        searchPlaceholder={t("catalogs.searchPlaceholder")}
        searchValue={list.searchInput}
        onSearchChange={list.setSearchInput}
        onSearchSubmit={list.submitSearch}
        onSearchClear={() => list.setSearch("")}
        filters={
          <>
            <CategoryTreeFilter selected={categoryIds} onChange={(ids) => list.setFilters("tag", ids)} />
            <div className="w-48">
              <SelectField
                hideLabel
                label={t("catalogs.statusFilter")}
                value={status}
                onChange={(value) => list.setFilter("status", value)}
                options={[
                  { value: "", label: t("catalogs.allStatuses") },
                  ...ANALYSIS_STATUSES.map((value) => ({ value, label: t(`catalogs.analysisStatus.${value}`) })),
                ]}
              />
            </div>
          </>
        }
      >

        {deleteError || populateError || catalogsQuery.error || settingsQuery.error ? (
          <div className="px-5 py-3">
            <ErrorAlert message={deleteError ?? populateError ?? (catalogsQuery.error ? errorMessage(catalogsQuery.error) : settingsQuery.error ? errorMessage(settingsQuery.error) : null)} />
          </div>
        ) : null}
        {populateNotice ? (
          <div className="px-5 py-3">
            <SuccessAlert message={populateNotice} />
          </div>
        ) : null}

        {isAdmin && batchEnabled && runsOpen ? <BatchRunsPanel /> : null}

        {isAdmin ? (
          <BulkDeleteControls
            selection={bulk}
            visibleItems={visibleItems}
            total={result?.total}
            pageSize={pageSize}
            warning={t("bulkDelete.catalogsWarning")}
            actions={analysisEnabled ? (
              <Button
                type="button"
                variant="outline"
                disabled={bulk.busy || populating}
                onClick={() => startPopulate(bulk.selected.map((item) => item.id))}
              >
                <Sparkles />{t("catalogs.populateSelected")}
              </Button>
            ) : null}
          />
        ) : null}
        <Table aria-label={t("catalogs.title")}>
          <TableHeader className="bg-muted/30">
            <TableRow>
              {isAdmin ? <TableHead className="hidden w-10 pl-5 md:table-cell"><BulkSelectPage items={visibleItems} selection={bulk} /></TableHead> : null}
              <SortableCatalogHead className={isAdmin ? "py-3 text-muted-foreground" : "py-3 pl-5 text-muted-foreground"} label={t("catalogs.catalogName")} sortBy="name" sort={sort} onSort={changeSort} />
              <SortableCatalogHead className="py-3 text-muted-foreground" label={t("catalogs.supplier")} sortBy="supplier" sort={sort} onSort={changeSort} />
              <TableHead className="hidden py-3 text-xs font-medium text-muted-foreground md:table-cell">{t("catalogs.catalogCategories")}</TableHead>
              {showAnalysisStatus ? <TableHead className="hidden py-3 text-xs font-medium text-muted-foreground md:table-cell">{t("catalogs.analysis")}</TableHead> : null}
              <SortableCatalogHead className="py-3 text-muted-foreground" label={t("directory.dateAdded")} sortBy="createdAt" sort={sort} onSort={changeSort} />
              <TableHead className="py-3 pr-5 text-right text-xs font-medium text-muted-foreground"><span className="sr-only">{t("suppliers.actions")}</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {result && result.items.length === 0 ? (
              <TableEmptyRow colSpan={(showAnalysisStatus ? 6 : 5) + (isAdmin ? 1 : 0)} message={t("catalogs.noCatalogsFound")} />
            ) : null}
            {result?.items.map((catalog) => (
              <TableRow key={catalog.id}>
                {isAdmin ? <TableCell className="hidden py-3.5 pl-5 md:table-cell"><BulkSelectItem item={{ id: catalog.id, label: catalog.name }} selection={bulk} /></TableCell> : null}
                <TableCell className={isAdmin ? "py-3.5" : "py-3.5 pl-5"}>
                  <div className="flex max-w-52 items-center gap-3 2xl:max-w-72">
                    <EntityMonogram name={catalog.name} seed={catalog.id} />
                    <div className="min-w-0 flex-1">
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Link
                            to={`/catalogs/${catalog.id}/workspace${listSearch}`}
                            className="block truncate font-medium text-foreground hover:underline"
                          >
                            {catalog.name}
                          </Link>
                        </TooltipTrigger>
                        <TooltipContent>{catalog.name}</TooltipContent>
                      </Tooltip>
                      <span className="block truncate text-xs text-muted-foreground">
                        {[catalog.version, formatSize(catalog.sizeBytes)].filter(Boolean).join(" · ")}
                      </span>
                    </div>
                  </div>
                </TableCell>
                <TableCell className="py-3.5 text-sm">
                  {catalog.supplierId && catalog.supplierName ? (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Link
                          to={`/suppliers/${catalog.supplierId}`}
                          state={{ returnTo: `/catalogs${listSearch}`, returnSource: "catalogs" }}
                          className="block max-w-44 truncate text-foreground hover:underline 2xl:max-w-60"
                        >
                          {catalog.supplierName}
                        </Link>
                      </TooltipTrigger>
                      <TooltipContent>{catalog.supplierName}</TooltipContent>
                    </Tooltip>
                  ) : (
                    <span className="text-muted-foreground">{t("catalogs.unassigned")}</span>
                  )}
                </TableCell>
                <TableCell className="hidden py-3.5 md:table-cell">
                  <div className="max-w-48 2xl:max-w-64">
                    <TagBadgeList tags={catalog.tags} maxVisible={3} />
                  </div>
                </TableCell>
                {showAnalysisStatus ? <TableCell className="hidden py-3.5 md:table-cell">
                  <Badge variant={catalog.analysisStatus === "failed" ? "destructive" : "secondary"}>
                    {t(`catalogs.analysisStatus.${catalog.analysisStatus}`)}
                  </Badge>
                </TableCell> : null}
                <TableCell className="py-3.5 text-sm text-muted-foreground tabular-nums">
                  {formatDateShort(catalog.createdAt)}
                </TableCell>
                <TableCell className="py-3.5 pr-5 text-right">
                  <CatalogActions
                    catalog={catalog}
                    isAdmin={isAdmin}
                    analysisEnabled={analysisEnabled}
                    onEdit={setEditing}
                    onDelete={setDeleting}
                    onReview={setReviewing}
                    onPopulate={(item) => void populate([item.id])}
                    onPinChange={() => void queryClient.invalidateQueries({ queryKey: ["catalogs"] })}
                  />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>

        {result ? (
          <PaginationControls total={result.total} pageSize={pageSize} page={page} onPageChange={list.setPage} />
        ) : null}
      </DirectoryListLayout>

      {uploadOpen ? (
        <UploadCatalogDialog
          onClose={() => setUploadOpen(false)}
          onUploaded={() => {
            setUploadOpen(false);
            list.replacePage(1);
            void queryClient.invalidateQueries({ queryKey: ["catalogs", "all"] });
            void queryClient.invalidateQueries({ queryKey: ["supplier"] });
            void queryClient.invalidateQueries({ queryKey: ["suppliers"] });
            void queryClient.invalidateQueries({ queryKey: ["categories"] });
          }}
        />
      ) : null}
      {editing ? <CatalogEditDialog catalog={editing} readOnly={!isAdmin} onClose={() => setEditing(null)} onSaved={() => {
        setEditing(null);
        void queryClient.invalidateQueries({ queryKey: ["catalogs"] });
        void queryClient.invalidateQueries({ queryKey: ["supplier"] });
        void queryClient.invalidateQueries({ queryKey: ["suppliers"] });
        void queryClient.invalidateQueries({ queryKey: ["categories"] });
      }} /> : null}
      <ConfirmDialog
        open={deleting !== null}
        title={t("catalogs.confirmDeleteTitle", { name: deleting?.name ?? t("nav.catalogs") })}
        description={t("catalogs.confirmDeleteFileDescription")}
        confirmLabel={t("catalogs.deleteCatalog")}
        onConfirm={() => void deleteCatalog()}
        onCancel={() => setDeleting(null)}
      />
      {batchChoice ? (
        <PopulateModeDialog
          count={batchChoice.length}
          busy={populating}
          onConfirm={(mode) => void populate(batchChoice, mode)}
          onClose={() => setBatchChoice(null)}
        />
      ) : null}
      {analysisEnabled && reviewing ? (
        <CatalogExtractionDialog
          catalog={reviewing}
          isAdmin={isAdmin}
          onClose={() => {
            setReviewing(null);
            void queryClient.invalidateQueries({ queryKey: ["catalogs", "all"] });
          }}
        />
      ) : null}
    </>
  );
}