import { Link, Navigate, useLocation, useNavigate, useParams } from "react-router-dom";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, Eye, Plus } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { apiRequest, errorMessage } from "../../api/client";
import { formatDateShort } from "../../api/format";
import type { Page, Supplier } from "../../api/types";
import { useAuth } from "../../auth/auth-state";
import { ErrorAlert } from "../../components/error-alert";
import { BulkDeleteControls, BulkSelectItem, BulkSelectPage } from "../../components/bulk-delete";
import { useBulkDelete } from "../../hooks/use-bulk-delete";
import { DirectoryListLayout } from "../../components/directory-list-layout";
import { EntityMonogram } from "../../components/entity-monogram";
import { TagBadgeList } from "../../components/tag-badge-list";
import { CategoryTreeFilter } from "../../components/category-tree-filter";
import { IconAction } from "../../components/icon-action";
import { PageHeader } from "../../components/page-header";
import { PaginationControls } from "../../components/pagination-controls";
import { TableEmptyRow } from "../../components/table-empty-row";
import { SupplierDetail, type DetailTab } from "./supplier-detail";
import { SupplierForm } from "./supplier-form";
import { PinItemButton } from "../../components/pin-item-button";
import { ShareItemButton } from "../../components/share-item-button";
import { usePagedList, usePageClamp } from "../../lib/use-paged-list";

const DETAIL_TAB_KEYS: readonly DetailTab[] = ["details", "categories", "assets", "catalogs", "branded-catalogs", "products"];

function isDetailTab(value: string): value is DetailTab {
  return DETAIL_TAB_KEYS.includes(value as DetailTab);
}

function websiteHost(url: string | null): string | null {
  if (!url) return null;
  return url.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/.*$/, "") || null;
}

export function SuppliersPage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const navigate = useNavigate();
  const isAdmin = user?.role === "admin";
  const list = usePagedList();
  const { search, page, pageSize } = list;
  const categoryIds = list.getFilters("tag");
  const pinnedOnly = list.getFilter("pinned") === "true";
  const queryClient = useQueryClient();
  async function loadSuppliers(targetPage: number, size: number) {
    const params = new URLSearchParams({ page: String(targetPage), pageSize: String(size) });
    if (search) params.set("q", search);
    if (pinnedOnly) params.set("pinned", "true");
    for (const id of categoryIds) params.append("tag", id);
    return apiRequest<Page<Supplier>>("GET", `/suppliers?${params.toString()}`);
  }
  const suppliersQuery = useQuery({
    queryKey: ["suppliers", "list", { page, pageSize, search, categoryIds, pinnedOnly }],
    queryFn: () => loadSuppliers(page, pageSize),
    placeholderData: keepPreviousData,
  });
  const result = suppliersQuery.data;
  usePageClamp(list, result?.total);
  const bulk = useBulkDelete({
    scope: JSON.stringify({ search, categoryIds, pinnedOnly }),
    endpoint: "suppliers",
    loadPage: async (targetPage, size) => {
      const response = await loadSuppliers(targetPage, size);
      return { total: response.total, items: response.items.map((item) => ({ id: item.id, label: item.name })) };
    },
    onDeleted: async () => {
      await Promise.all(["suppliers", "supplier", "catalogs", "categories"].map((key) => queryClient.invalidateQueries({ queryKey: [key] })));
    },
  });
  const visibleItems = (result?.items ?? []).map((item) => ({ id: item.id, label: item.name }));

  return (
    <DirectoryListLayout
      eyebrow={t("directory.suppliersEyebrow")}
      title={t("suppliers.title")}
      subtitle={t("directory.suppliersSubtitle")}
      allTabLabel={t("directory.allSuppliers")}
      allTabIcon={Building2}
      allTotal={result?.allTotal ?? result?.total}
      pinnedTotal={result?.pinnedTotal}
      pinnedOnly={pinnedOnly}
      onPinnedOnlyChange={(value) => list.setFilter("pinned", value ? "true" : null)}
      statusLabel={t("directory.suppliersStatus")}
      actions={
        isAdmin ? (
          <Button size="lg" onClick={() => navigate("/suppliers/new")}>
            <Plus />
            {t("suppliers.createSupplier")}
          </Button>
        ) : null
      }
      searchLabel={t("suppliers.searchLabel")}
      searchPlaceholder={t("suppliers.searchPlaceholder")}
      searchValue={list.searchInput}
      onSearchChange={list.setSearchInput}
      onSearchSubmit={list.submitSearch}
      onSearchClear={() => list.setSearch("")}
      filters={
        <CategoryTreeFilter selected={categoryIds} onChange={(ids) => list.setFilters("tag", ids)} />
      }
    >
      {suppliersQuery.error ? (
        <div className="px-5 py-3">
          <ErrorAlert message={errorMessage(suppliersQuery.error)} />
        </div>
      ) : null}

      {isAdmin ? <BulkDeleteControls selection={bulk} visibleItems={visibleItems} total={result?.total} pageSize={pageSize} warning={t("bulkDelete.suppliersWarning")} /> : null}
      <Table aria-label={t("suppliers.title")}>
        <TableHeader className="bg-muted/30">
          <TableRow>
            {isAdmin ? <TableHead className="hidden w-10 pl-5 md:table-cell"><BulkSelectPage items={visibleItems} selection={bulk} /></TableHead> : null}
            <TableHead className={isAdmin ? "py-3 text-xs font-medium text-muted-foreground" : "py-3 pl-5 text-xs font-medium text-muted-foreground"}>{t("suppliers.name")}</TableHead>
            <TableHead className="hidden py-3 text-xs font-medium text-muted-foreground md:table-cell">{t("directory.location")}</TableHead>
            <TableHead className="hidden py-3 text-xs font-medium text-muted-foreground md:table-cell">{t("suppliers.categoriesLabel")}</TableHead>
            <TableHead className="hidden py-3 text-xs font-medium text-muted-foreground lg:table-cell">{t("directory.dateAdded")}</TableHead>
            <TableHead className="py-3 pr-5 text-right text-xs font-medium text-muted-foreground"><span className="sr-only">{t("suppliers.actions")}</span></TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {result && result.items.length === 0 ? <TableEmptyRow colSpan={isAdmin ? 6 : 5} message={t("suppliers.noSuppliers")} /> : null}
          {result?.items.map((supplier) => {
            const host = websiteHost(supplier.website);
            return (
              <TableRow key={supplier.id}>
                {isAdmin ? <TableCell className="hidden py-3.5 pl-5 md:table-cell"><BulkSelectItem item={{ id: supplier.id, label: supplier.name }} selection={bulk} /></TableCell> : null}
                <TableCell className={isAdmin ? "py-3.5" : "py-3.5 pl-5"}>
                  <div className="flex items-center gap-3">
                    <EntityMonogram name={supplier.name} seed={supplier.id} />
                    <div className="min-w-0">
                      <Link to={`/suppliers/${supplier.id}`} className="block truncate font-medium text-foreground hover:underline">
                        {supplier.name}
                      </Link>
                      {host ? (
                        <span className="block truncate text-xs text-muted-foreground">{host}</span>
                      ) : null}
                    </div>
                  </div>
                </TableCell>
                <TableCell className="hidden py-3.5 md:table-cell">
                  {supplier.city || supplier.country ? (
                    <div className="flex flex-col">
                      <span className="text-sm text-foreground">{supplier.city ?? supplier.country}</span>
                      {supplier.city && supplier.country ? (
                        <span className="text-xs text-muted-foreground">{supplier.country}</span>
                      ) : null}
                    </div>
                  ) : "—"}
                </TableCell>
                <TableCell className="hidden py-3.5 md:table-cell">
                  <TagBadgeList tags={supplier.tags} />
                </TableCell>
                <TableCell className="hidden py-3.5 text-sm text-muted-foreground tabular-nums lg:table-cell">
                  {formatDateShort(supplier.createdAt)}
                </TableCell>
                <TableCell className="py-3.5 pr-5 text-right">
                  <div className="flex items-center justify-end gap-1">
                    <PinItemButton
                      itemType="supplier"
                      itemId={supplier.id}
                      label={supplier.name}
                      initialPinned={supplier.pinned}
                      onChange={() => void queryClient.invalidateQueries({ queryKey: ["suppliers"] })}
                    />
                    <ShareItemButton itemType="supplier" itemId={supplier.id} itemName={supplier.name} iconOnly />
                    <IconAction
                      label={t("suppliers.viewSupplier", { name: supplier.name })}
                      icon={Eye}
                      onClick={() => navigate(`/suppliers/${supplier.id}`)}
                    />
                  </div>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>

      {result ? (
        <PaginationControls total={result.total} pageSize={pageSize} page={page} onPageChange={list.setPage} />
      ) : null}
    </DirectoryListLayout>
  );
}

export function SupplierNewPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  return (
    <>
      <PageHeader
        title={t("suppliers.createSupplier")}
        breadcrumbs={[{ label: t("suppliers.title"), to: "/suppliers" }, { label: t("suppliers.createSupplier") }]}
      />
      <SupplierForm
        onCancel={() => navigate("/suppliers")}
        onSaved={(supplier) => navigate(`/suppliers/${supplier.id}`)}
      />
    </>
  );
}

interface SupplierReturnState {
  returnTo?: string;
  returnSource?: "catalogs";
}

function readReturnState(state: unknown): SupplierReturnState {
  if (!state || typeof state !== "object") return {};
  const record = state as Record<string, unknown>;
  const returnTo = typeof record.returnTo === "string" && record.returnTo.startsWith("/") ? record.returnTo : undefined;
  const returnSource = record.returnSource === "catalogs" ? "catalogs" : undefined;
  return { returnTo, returnSource };
}

export function SupplierDetailPage() {
  const { t } = useTranslation();
  const { supplierId, tab } = useParams<{ supplierId: string; tab?: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const { returnTo, returnSource } = readReturnState(location.state);

  if (!supplierId) {
    return <Navigate to="/suppliers" replace />;
  }
  if (tab !== undefined && !isDetailTab(tab)) {
    return <Navigate to={`/suppliers/${supplierId}`} replace />;
  }

  const activeTab: DetailTab = tab ?? "details";
  const fromCatalogs = returnSource === "catalogs" && returnTo !== undefined;
  return (
    <SupplierDetail
      supplierId={supplierId}
      tab={activeTab}
      backLabel={fromCatalogs ? t("catalogs.backToCatalogs") : undefined}
      parentBreadcrumb={fromCatalogs ? { label: t("catalogs.title"), to: returnTo } : undefined}
      onTabChange={(nextTab) =>
        navigate(
          nextTab === "details" ? `/suppliers/${supplierId}` : `/suppliers/${supplierId}/${nextTab}`,
          { state: location.state },
        )
      }
      onBack={() => navigate(returnTo ?? "/suppliers")}
      onDeleted={() => navigate(returnTo ?? "/suppliers", { replace: true })}
    />
  );
}
