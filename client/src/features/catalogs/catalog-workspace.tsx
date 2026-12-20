import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ChevronLeft, ChevronRight, FileStack, Plus, Sparkles, Trash2 } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { apiRequest, errorMessage } from "../../api/client";
import { localize } from "../../api/translations";
import type { Catalog, ProductDetail } from "../../api/types";
import { loadSettings } from "../../api/settings";
import { useAuth } from "../../auth/auth-state";
import { ErrorAlert, SuccessAlert } from "../../components/error-alert";
import { ConfirmDialog } from "../../components/confirm-dialog";
import { IconAction } from "../../components/icon-action";
import { PageHeader } from "../../components/page-header";
import { PinItemButton } from "../../components/pin-item-button";
import { ShareItemButton } from "../../components/share-item-button";
import { usePagedList } from "../../lib/use-paged-list";
import { ProductForm } from "../products/product-form";
import type { CatalogNeighbor } from "./catalog-neighbors";
import { useCatalogNeighbors } from "./use-catalog-neighbors";
import { StartBrandedCatalogDialog } from "../branded-catalogs/start-branded-catalog-dialog";

export function CatalogWorkspace() {
  const { catalogId = "" } = useParams();
  const browseId = useId();
  const queryClient = useQueryClient();
  const cleanup = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (cleanup.current) clearTimeout(cleanup.current);
    return () => {
      // Delay cleanup so StrictMode's immediate effect remount keeps the active snapshot.
      cleanup.current = setTimeout(() => {
        queryClient.removeQueries({ queryKey: ["catalog-browse", browseId] });
      }, 0);
    };
  }, [browseId, queryClient]);
  // Remount per catalog so the source page and product form start fresh.
  return <CatalogWorkspaceContent key={catalogId} catalogId={catalogId} browseId={browseId} />;
}

interface CatalogWorkspaceContentProps {
  catalogId: string;
  browseId: string;
}

function CatalogWorkspaceContent({ catalogId, browseId }: CatalogWorkspaceContentProps) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const isAdmin = user?.role === "admin";
  const [sourcePage, setSourcePage] = useState(1);
  const [productOpen, setProductOpen] = useState(false);
  const [createdProduct, setCreatedProduct] = useState<string | null>(null);
  const [populating, setPopulating] = useState(false);
  const [populateError, setPopulateError] = useState<string | null>(null);
  const [populateNotice, setPopulateNotice] = useState<string | null>(null);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [brandedCatalogDialogOpen, setBrandedCatalogDialogOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const settingsQuery = useQuery({ queryKey: ["settings"], queryFn: loadSettings });
  const analysisEnabled = settingsQuery.data?.catalogExtractionEnabled === true;
  const list = usePagedList();
  const neighbors = useCatalogNeighbors(catalogId, list, browseId);
  const catalogQuery = useQuery({
    queryKey: ["catalog", catalogId],
    queryFn: async () =>
      (await apiRequest<{ catalog: Catalog }>("GET", `/catalogs/${catalogId}`)).catalog,
    // The list row renders the header at once; the detail request still runs (and is audited) as usual.
    placeholderData: neighbors.listed,
    refetchInterval: (query) =>
      query.state.data?.analysisStatus === "queued" || query.state.data?.analysisStatus === "processing" ? 3000 : false,
  });
  const catalog = catalogQuery.data;
  const analyzing = catalog?.analysisStatus === "queued" || catalog?.analysisStatus === "processing";
  const pdfUrl = `/api/v1/catalogs/${catalogId}/view#page=${sourcePage}`;
  const browsed = (location.state as { browsed?: boolean } | null)?.browsed === true;

  // Going back through history restores the list's search, filters, and page from the URL.
  function goBack() {
    if (browsed) navigate({ pathname: "/catalogs", search: location.search }, { replace: true });
    else if (location.key === "default") navigate("/catalogs");
    else navigate(-1);
  }

  // Replaces the history entry so Back still leaves the workspace in one step.
  function openNeighbor(neighbor: CatalogNeighbor | null) {
    if (!neighbor) return;
    navigate(`/catalogs/${neighbor.catalog.id}/workspace${neighbor.search}`, {
      replace: true,
      state: { browsed: true },
    });
  }

  async function getCatalogInformation() {
    setPopulating(true);
    setPopulateError(null);
    setPopulateNotice(null);
    try {
      await neighbors.prepare(true);
      const response = await apiRequest<{ results: { catalogId: string; outcome: string }[] }>(
        "POST",
        "/catalogs/populate",
        { catalogIds: [catalogId] },
      );
      const queued = response.results.some((item) => item.outcome === "queued");
      setPopulateNotice(queued ? t("catalogs.populateQueued", { count: 1 }) : t("catalogs.populateNothing"));
      await queryClient.invalidateQueries({ queryKey: ["catalog", catalogId] });
    } catch (error) {
      setPopulateError(errorMessage(error));
    } finally {
      setPopulating(false);
    }
  }

  async function deleteCatalog() {
    if (!catalog) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      const next = (await neighbors.prepare())?.next ?? null;
      await apiRequest("DELETE", `/catalogs/${catalog.id}`);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["catalog-browse", browseId], refetchType: "none" }),
        queryClient.invalidateQueries({ queryKey: ["catalogs"], refetchType: "none" }),
        queryClient.invalidateQueries({ queryKey: ["catalog", catalogId], refetchType: "none" }),
        queryClient.invalidateQueries({ queryKey: ["supplier"] }),
        queryClient.invalidateQueries({ queryKey: ["suppliers"] }),
        queryClient.invalidateQueries({ queryKey: ["categories"] }),
      ]);
      setDeleteConfirmOpen(false);
      if (next) openNeighbor(next);
      else navigate({ pathname: "/catalogs", search: location.search }, { replace: true });
    } catch (error) {
      setDeleteConfirmOpen(false);
      setDeleteError(errorMessage(error));
    } finally {
      setDeleting(false);
    }
  }

  async function onSaved(product: ProductDetail) {
    setCreatedProduct(localize(product.name));
    setProductOpen(false);
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["products"] }),
      queryClient.invalidateQueries({ queryKey: ["suppliers"] }),
      queryClient.invalidateQueries({ queryKey: ["supplier", catalog?.supplierId] }),
    ]);
  }

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={catalog?.name ?? t("catalogs.workspaceTitle")}
        breadcrumbs={[
          { label: t("nav.catalogs"), to: "/catalogs" },
          { label: catalog?.name ?? t("catalogs.workspaceTitle") },
        ]}
      />
      <ErrorAlert message={deleteError ?? (catalogQuery.error ? errorMessage(catalogQuery.error) : neighbors.error ? errorMessage(neighbors.error) : null)} />
      {!catalog ? null : (
        <Card className="relative flex min-h-[calc(100dvh-13rem)] flex-col gap-0 overflow-hidden py-0">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
            <div className="flex min-w-0 items-center gap-3">
              <Button type="button" variant="outline" size="sm" onClick={goBack}>
                <ArrowLeft />
                {t("catalogs.back")}
              </Button>
              <div className="min-w-0">
                <h2 className="truncate font-semibold">{catalog.originalFileName}</h2>
                <p className="text-xs text-muted-foreground">{t("catalogs.browserPdfHint")}</p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              {neighbors.position ? (
                <span className="text-xs tabular-nums text-muted-foreground">
                  {t("catalogs.catalogPosition", neighbors.position)}
                </span>
              ) : null}
              <div className="flex items-center gap-1">
                <IconAction
                  label={t("catalogs.previousCatalog", { name: neighbors.previous?.catalog.name ?? "" })}
                  icon={ChevronLeft}
                  disabled={!neighbors.previous}
                  onClick={() => openNeighbor(neighbors.previous)}
                />
                <IconAction
                  label={t("catalogs.nextCatalog", { name: neighbors.next?.catalog.name ?? "" })}
                  icon={ChevronRight}
                  disabled={!neighbors.next}
                  onClick={() => openNeighbor(neighbors.next)}
                />
                <PinItemButton
                  itemType="catalog"
                  itemId={catalog.id}
                  label={catalog.name}
                  onChange={() => void queryClient.invalidateQueries({ queryKey: ["catalogs"], refetchType: "none" })}
                />
                <ShareItemButton itemType="catalog" itemId={catalog.id} itemName={catalog.name} iconOnly />
              </div>
              {isAdmin && analysisEnabled ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={populating || analyzing}
                  onClick={() => void getCatalogInformation()}
                >
                  <Sparkles />
                  {t("catalogs.getInformation")}
                </Button>
              ) : null}
              {isAdmin ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setBrandedCatalogDialogOpen(true)}
                >
                  <FileStack />
                  {t("brandedCatalogs.startConversion")}
                </Button>
              ) : null}
              {catalog.supplierId ? (
                <Button asChild type="button" variant="ghost" size="sm">
                  <Link to={`/branded-catalogs?supplierId=${encodeURIComponent(catalog.supplierId)}`}>
                    {t("brandedCatalogs.viewVersions")}
                  </Link>
                </Button>
              ) : null}
              {isAdmin ? (
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  disabled={deleting}
                  onClick={() => {
                    setDeleteError(null);
                    setDeleteConfirmOpen(true);
                  }}
                >
                  <Trash2 />
                  {t("catalogs.deleteCatalog")}
                </Button>
              ) : null}
              <label className="flex items-center gap-2 text-sm">
                <span className="whitespace-nowrap">{t("catalogs.sourcePage")}</span>
                <Input
                  className="w-20"
                  type="number"
                  min={1}
                  max={100000}
                  value={sourcePage}
                  onChange={(event) =>
                    setSourcePage(Math.max(1, Number.parseInt(event.target.value, 10) || 1))
                  }
                />
              </label>
            </div>
          </div>
          {populateError ? (
            <div className="border-b px-4 py-3">
              <ErrorAlert message={populateError} />
            </div>
          ) : null}
          {populateNotice ? (
            <div className="border-b px-4 py-3">
              <SuccessAlert message={populateNotice} />
            </div>
          ) : null}
          {createdProduct ? (
            <div className="border-b px-4 py-3">
              <SuccessAlert message={t("catalogs.productCreatedInWorkspace", { name: createdProduct })} />
            </div>
          ) : null}
          <iframe
            className="min-h-[65dvh] w-full flex-1 bg-muted"
            src={pdfUrl}
            title={t("catalogs.pdfViewerTitle", { name: catalog.name })}
          />
          {isAdmin ? (
            <Button
              type="button"
              size="lg"
              className="absolute bottom-6 right-6 rounded-full shadow-lg"
              onClick={() => {
                setCreatedProduct(null);
                setProductOpen(true);
              }}
            >
              <Plus />
              {t("products.createProduct")}
            </Button>
          ) : null}
        </Card>
      )}
      {catalog && isAdmin && productOpen ? (
        <ProductForm
          defaultSupplierId={catalog.supplierId ?? undefined}
          sourceCatalog={{ catalogId: catalog.id, pageNumbers: [sourcePage] }}
          onClose={() => setProductOpen(false)}
          onSaved={onSaved}
        />
      ) : null}
      {catalog && isAdmin ? (
        <>
          <ConfirmDialog
            open={deleteConfirmOpen}
            title={t("catalogs.confirmDeleteTitle", { name: catalog.name })}
            description={t("catalogs.confirmDeleteFileDescription")}
            confirmLabel={t("catalogs.deleteCatalog")}
            busy={deleting}
            onConfirm={() => void deleteCatalog()}
            onCancel={() => {
              if (!deleting) setDeleteConfirmOpen(false);
            }}
          />
          <StartBrandedCatalogDialog
            catalogId={catalog.id}
            open={brandedCatalogDialogOpen}
            onOpenChange={setBrandedCatalogDialogOpen}
            onStarted={(id) => {
              void Promise.all([
                queryClient.invalidateQueries({ queryKey: ["branded-catalogs"] }),
                queryClient.invalidateQueries({ queryKey: ["supplier", catalog.supplierId] }),
              ]);
              navigate(`/branded-catalogs/${id}`);
            }}
          />
        </>
      ) : null}
    </div>
  );
}
