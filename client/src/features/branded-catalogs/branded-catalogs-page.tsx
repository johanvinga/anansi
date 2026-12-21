import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ArrowDownToLine, ArrowUpRight, Trash2, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { apiRequest, errorMessage } from "../../api/client";
import type { BrandedCatalog, Page } from "../../api/types";
import { useAuth } from "../../auth/auth-state";
import { ConfirmDialog } from "../../components/confirm-dialog";
import { ErrorAlert } from "../../components/error-alert";
import { PageHeader } from "../../components/page-header";
import { PaginationControls } from "../../components/pagination-controls";
import { TableEmptyRow } from "../../components/table-empty-row";
import { usePagedList, usePageClamp } from "../../lib/use-paged-list";

function isActive(status: BrandedCatalog["status"]): boolean {
  return status === "queued" || status === "processing";
}

function statusVariant(status: BrandedCatalog["status"]): "default" | "secondary" | "destructive" {
  if (status === "completed") return "default";
  if (status === "failed") return "destructive";
  return "secondary";
}

function formatCost(value: number | null, locale: string): string {
  if (value === null) return "—";
  return new Intl.NumberFormat(locale, { style: "currency", currency: "USD", maximumFractionDigits: 4 }).format(value);
}

export function BrandedCatalogsPage() {
  const { t, i18n } = useTranslation();
  const location = useLocation();
  const list = usePagedList();
  const { page, pageSize } = list;
  const supplierId = list.getFilter("supplierId");
  const sourceCatalogId = list.getFilter("sourceCatalogId");
  const query = useQuery({
    queryKey: ["branded-catalogs", page, pageSize, supplierId, sourceCatalogId],
    queryFn: () => {
      const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
      if (supplierId) params.set("supplierId", supplierId);
      if (sourceCatalogId) params.set("sourceCatalogId", sourceCatalogId);
      return apiRequest<Page<BrandedCatalog>>("GET", `/branded-catalogs?${params.toString()}`);
    },
    placeholderData: keepPreviousData,
  });
  const result = query.data;
  usePageClamp(list, result?.total);

  return (
    <>
      <PageHeader title={t("brandedCatalogs.title")} breadcrumbs={[{ label: t("brandedCatalogs.title") }]} />
      {query.error ? <ErrorAlert message={errorMessage(query.error)} /> : null}
      <Card className="gap-0 overflow-hidden py-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("brandedCatalogs.supplier")}</TableHead>
              <TableHead>{t("brandedCatalogs.sourceCatalog")}</TableHead>
              <TableHead>{t("brandedCatalogs.version")}</TableHead>
              <TableHead>{t("brandedCatalogs.statusLabel")}</TableHead>
              <TableHead>{t("brandedCatalogs.created")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {query.isPending ? (
              <TableEmptyRow colSpan={5} message={t("common.loading")} />
            ) : result?.items.length ? result.items.map((item) => (
              <TableRow key={item.id}>
                <TableCell>
                  {item.supplierId ? (
                    <Link className="font-medium underline-offset-4 hover:underline" to={`/suppliers/${item.supplierId}`}>
                      {item.supplierName}
                    </Link>
                  ) : t("brandedCatalogs.unassigned")}
                </TableCell>
                <TableCell className="max-w-64 truncate">
                  <Link className="font-medium underline-offset-4 hover:underline" to={`/branded-catalogs/${item.id}/workspace${location.search}`} state={{ browsed: true }}>
                    {item.sourceCatalogName}
                  </Link>
                </TableCell>
                <TableCell><Link className="underline-offset-4 hover:underline" to={`/branded-catalogs/${item.id}`}>v{item.version}</Link></TableCell>
                <TableCell>
                  <div className="flex flex-col items-start gap-1">
                    <Badge variant={statusVariant(item.status)}>{t(`brandedCatalogs.status.${item.status}`)}</Badge>
                    {isActive(item.status) ? (
                      <span className="text-xs text-muted-foreground">
                        {t("brandedCatalogs.progress", {
                          stage: t(`brandedCatalogs.stage.${item.stage}`, { defaultValue: item.stage }),
                          progress: item.progress,
                        })}
                      </span>
                    ) : null}
                  </div>
                </TableCell>
                <TableCell>
                  <Link className="text-sm underline-offset-4 hover:underline" to={`/branded-catalogs/${item.id}`}>
                    {new Date(item.createdAt).toLocaleDateString(i18n.language)}
                  </Link>
                </TableCell>
              </TableRow>
            )) : (
              <TableEmptyRow colSpan={5} message={t("brandedCatalogs.empty")} />
            )}
          </TableBody>
        </Table>
        {result ? (
          <PaginationControls
            total={result.total}
            pageSize={result.pageSize}
            page={result.page}
            onPageChange={list.setPage}
          />
        ) : null}
      </Card>
    </>
  );
}

export function BrandedCatalogDetailPage() {
  const { brandedCatalogId = "" } = useParams();
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const query = useQuery({
    queryKey: ["branded-catalog", brandedCatalogId],
    queryFn: async () => (await apiRequest<{ brandedCatalog: BrandedCatalog & {
      sourceCatalog: { id: string; name: string; originalFileName: string };
    } }>("GET", `/branded-catalogs/${brandedCatalogId}`)).brandedCatalog,
    refetchInterval: (state) => isActive(state.state.data?.status ?? "cancelled") ? 2500 : false,
  });
  const item = query.data;

  async function cancelConversion() {
    setBusy(true);
    setActionError(null);
    try {
      await apiRequest("POST", `/branded-catalogs/${brandedCatalogId}/cancel`, {});
      await queryClient.invalidateQueries({ queryKey: ["branded-catalog", brandedCatalogId] });
      await queryClient.invalidateQueries({ queryKey: ["branded-catalogs"] });
    } catch (error) {
      setActionError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function deleteVersion() {
    setBusy(true);
    setActionError(null);
    try {
      await apiRequest("DELETE", `/branded-catalogs/${brandedCatalogId}`);
      setConfirmDelete(false);
      await queryClient.invalidateQueries({ queryKey: ["branded-catalogs"] });
      navigate("/branded-catalogs", { replace: true });
    } catch (error) {
      setActionError(errorMessage(error));
      setConfirmDelete(false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader
        title={item ? `${item.sourceCatalogName} · v${item.version}` : t("brandedCatalogs.detailTitle")}
        breadcrumbs={[
          { label: t("brandedCatalogs.title"), to: "/branded-catalogs" },
          { label: item ? `v${item.version}` : t("common.loading") },
        ]}
        actions={item ? (
          <>
            <Button asChild variant="outline">
              <Link to={`/catalogs/${item.sourceCatalogId}/workspace`}><ArrowUpRight />{t("brandedCatalogs.sourceCatalog")}</Link>
            </Button>
            {item.outputs.pdf ? (
              <Button asChild variant="outline">
                <Link to={`/branded-catalogs/${item.id}/workspace`}>{t("catalogs.openWorkspace")}</Link>
              </Button>
            ) : null}
            {item.outputs.pdf ? (
              <Button asChild>
                <a href={`/api/v1/branded-catalogs/${item.id}/download`}><ArrowDownToLine />{t("brandedCatalogs.downloadPdf")}</a>
              </Button>
            ) : null}
          </>
        ) : undefined}
      />
      <ErrorAlert message={actionError ?? (query.error ? errorMessage(query.error) : null)} />
      {item ? (
        <>
          <Card className="gap-0 py-0">
            <div className="grid gap-5 p-6 sm:grid-cols-2 xl:grid-cols-4">
              <div>
                <p className="text-sm text-muted-foreground">{t("brandedCatalogs.supplier")}</p>
                {item.supplierId ? (
                  <Link className="font-medium underline-offset-4 hover:underline" to={`/suppliers/${item.supplierId}`}>{item.supplierName}</Link>
                ) : <p>{t("brandedCatalogs.unassigned")}</p>}
              </div>
              <div>
                <p className="text-sm text-muted-foreground">{t("brandedCatalogs.sourceCatalog")}</p>
                <p className="font-medium">{item.sourceCatalog.name}</p>
              </div>
              <div>
                <p className="text-sm text-muted-foreground">{t("brandedCatalogs.statusLabel")}</p>
                <div className="mt-1 flex items-center gap-2">
                  <Badge variant={statusVariant(item.status)}>{t(`brandedCatalogs.status.${item.status}`)}</Badge>
                  {isActive(item.status) ? <span className="text-sm text-muted-foreground">{item.progress}%</span> : null}
                </div>
                {isActive(item.status) ? (
                  <p className="mt-1 text-sm text-muted-foreground">
                    {t(`brandedCatalogs.stage.${item.stage}`, { defaultValue: item.stage })}
                  </p>
                ) : null}
              </div>
              <div>
                <p className="text-sm text-muted-foreground">{t("brandedCatalogs.created")}</p>
                <p className="font-medium">{new Date(item.createdAt).toLocaleString(i18n.language)}</p>
              </div>
              {item.estimatedCost !== null ? <div>
                <p className="text-sm text-muted-foreground">{t("brandedCatalogs.estimatedCost")}</p>
                <p className="tabular-nums font-medium">{formatCost(item.estimatedCost, i18n.language)}</p>
              </div> : null}
              {item.actualCost !== null ? <div>
                <p className="text-sm text-muted-foreground">{t("brandedCatalogs.actualCost")}</p>
                <p className="tabular-nums font-medium">{formatCost(item.actualCost, i18n.language)}</p>
                <p className="mt-1 text-xs text-muted-foreground">{t("brandedCatalogs.actualCostHelp")}</p>
              </div> : null}
              {item.productCount > 0 ? <div>
                <p className="text-sm text-muted-foreground">{t("brandedCatalogs.products")}</p>
                <p className="tabular-nums font-medium">{item.productCount}</p>
              </div> : null}
              {item.pageCount > 0 ? <div>
                <p className="text-sm text-muted-foreground">{t("brandedCatalogs.pages")}</p>
                <p className="tabular-nums font-medium">{item.pageCount}</p>
              </div> : null}
            </div>
            {item.processingError ? (
              <div className="border-t px-6 py-4">
                <ErrorAlert message={item.processingError} />
              </div>
            ) : null}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t px-6 py-4">
              <div className="flex flex-wrap gap-2">
                {item.outputs.pdf ? (
                  <Button asChild size="sm" variant="outline">
                    <a href={`/api/v1/branded-catalogs/${item.id}/view`} target="_blank" rel="noreferrer">{t("brandedCatalogs.previewPdf")}</a>
                  </Button>
                ) : null}
                {item.outputs.productsCsv ? (
                  <Button asChild size="sm" variant="outline">
                    <a href={`/api/v1/branded-catalogs/${item.id}/products.csv`}>{t("brandedCatalogs.downloadProductsCsv")}</a>
                  </Button>
                ) : null}
                {item.outputs.reportCsv ? (
                  <Button asChild size="sm" variant="outline">
                    <a href={`/api/v1/branded-catalogs/${item.id}/report.csv`}>{t("brandedCatalogs.downloadReport")}</a>
                  </Button>
                ) : null}
              </div>
              {isAdmin ? (
                <div className="flex flex-wrap gap-2">
                  {isActive(item.status) ? (
                    <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void cancelConversion()}>
                      <X />{t("brandedCatalogs.cancel")}
                    </Button>
                  ) : null}
                  {!isActive(item.status) ? (
                    <Button type="button" size="sm" variant="destructive" disabled={busy} onClick={() => setConfirmDelete(true)}>
                      <Trash2 />{t("brandedCatalogs.deleteVersion")}
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </div>
          </Card>
          <ConfirmDialog
            open={confirmDelete}
            title={t("brandedCatalogs.deleteConfirmTitle", { version: item.version })}
            description={t("brandedCatalogs.deleteConfirmDescription")}
            confirmLabel={t("brandedCatalogs.deleteVersion")}
            busy={busy}
            onConfirm={() => void deleteVersion()}
            onCancel={() => setConfirmDelete(false)}
          />
        </>
      ) : query.isPending ? <p role="status" className="text-sm text-muted-foreground">{t("common.loading")}</p> : null}
    </>
  );
}
