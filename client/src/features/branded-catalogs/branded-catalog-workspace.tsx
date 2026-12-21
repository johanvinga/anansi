import { useQuery } from "@tanstack/react-query";
import { ArrowDownToLine, ArrowLeft, ChevronLeft, ChevronRight } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { apiRequest, errorMessage } from "../../api/client";
import type { BrandedCatalog } from "../../api/types";
import { ErrorAlert } from "../../components/error-alert";
import { IconAction } from "../../components/icon-action";
import { PageHeader } from "../../components/page-header";
import { usePagedList } from "../../lib/use-paged-list";
import { PdfWorkspacePageControl, PdfWorkspaceViewer } from "../catalogs/pdf-workspace-viewer";
import { brandedCatalogNeighbors } from "./branded-catalog-neighbors";

export function BrandedCatalogWorkspace() {
  const { brandedCatalogId = "" } = useParams();
  return <BrandedCatalogWorkspaceContent key={brandedCatalogId} brandedCatalogId={brandedCatalogId} />;
}

interface BrandedCatalogWorkspaceContentProps {
  brandedCatalogId: string;
}

function BrandedCatalogWorkspaceContent({ brandedCatalogId }: BrandedCatalogWorkspaceContentProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const list = usePagedList();
  const supplierId = list.getFilter("supplierId");
  const sourceCatalogId = list.getFilter("sourceCatalogId");
  const [page, setPage] = useState(1);
  const itemQuery = useQuery({
    queryKey: ["branded-catalog", brandedCatalogId],
    queryFn: async () => (await apiRequest<{ brandedCatalog: BrandedCatalog }>(
      "GET", `/branded-catalogs/${brandedCatalogId}`,
    )).brandedCatalog,
  });
  const listQuery = useQuery({
    queryKey: ["branded-catalogs", "browse", supplierId, sourceCatalogId],
    queryFn: () => {
      const params = new URLSearchParams();
      if (supplierId) params.set("supplierId", supplierId);
      if (sourceCatalogId) params.set("sourceCatalogId", sourceCatalogId);
      const query = params.toString();
      return apiRequest<{ items: BrandedCatalog[] }>("GET", `/branded-catalogs${query ? `?${query}` : ""}`);
    },
    staleTime: Infinity,
  });
  const item = itemQuery.data;
  const neighbors = brandedCatalogNeighbors(listQuery.data?.items ?? [], brandedCatalogId, location.search, list.pageSize);
  const browsed = (location.state as { browsed?: boolean } | null)?.browsed === true;

  function goBack() {
    if (browsed) navigate({ pathname: "/branded-catalogs", search: location.search }, { replace: true });
    else if (location.key === "default") navigate("/branded-catalogs");
    else navigate(-1);
  }

  function openNeighbor(neighbor: typeof neighbors.next) {
    if (!neighbor) return;
    navigate(`/branded-catalogs/${neighbor.catalog.id}/workspace${neighbor.search}`, {
      replace: true,
      state: location.state,
    });
  }

  const title = item ? `${item.sourceCatalogName} · v${item.version}` : t("brandedCatalogs.detailTitle");
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={title} breadcrumbs={[
        { label: t("brandedCatalogs.title"), to: "/branded-catalogs" },
        { label: title },
      ]} />
      <ErrorAlert message={itemQuery.error ? errorMessage(itemQuery.error) : listQuery.error ? errorMessage(listQuery.error) : null} />
      {item ? (
        <Card className="relative flex min-h-[calc(100dvh-13rem)] flex-col gap-0 overflow-hidden py-0">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
            <div className="flex min-w-0 items-center gap-3">
              <Button type="button" variant="outline" size="sm" onClick={goBack}><ArrowLeft />{t("catalogs.back")}</Button>
              <div className="min-w-0">
                <h2 className="truncate font-semibold">{title}</h2>
                <p className="text-xs text-muted-foreground">{t("catalogs.browserPdfHint")}</p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              {neighbors.position ? <span className="text-xs tabular-nums text-muted-foreground">
                {t("catalogs.catalogPosition", neighbors.position)}
              </span> : null}
              <div className="flex items-center gap-1">
                <IconAction
                  label={t("catalogs.previousCatalog", { name: neighbors.previous?.catalog.sourceCatalogName ?? "" })}
                  icon={ChevronLeft}
                  disabled={!neighbors.previous}
                  onClick={() => openNeighbor(neighbors.previous)}
                />
                <IconAction
                  label={t("catalogs.nextCatalog", { name: neighbors.next?.catalog.sourceCatalogName ?? "" })}
                  icon={ChevronRight}
                  disabled={!neighbors.next}
                  onClick={() => openNeighbor(neighbors.next)}
                />
              </div>
              <Button asChild type="button" variant="outline" size="sm">
                <Link to={`/branded-catalogs/${item.id}`}>{t("brandedCatalogs.detailTitle")}</Link>
              </Button>
              {item.outputs.pdf ? (
                <>
                  <Button asChild type="button" variant="outline" size="sm">
                    <a href={`/api/v1/branded-catalogs/${item.id}/download`}><ArrowDownToLine />{t("brandedCatalogs.downloadPdf")}</a>
                  </Button>
                  <PdfWorkspacePageControl page={page} onChange={setPage} />
                </>
              ) : null}
            </div>
          </div>
          {item.outputs.pdf ? (
            <PdfWorkspaceViewer url={`/api/v1/branded-catalogs/${item.id}/view`} name={title} page={page} />
          ) : (
            <p className="p-6 text-sm text-muted-foreground">{t("brandedCatalogs.noPdf")}</p>
          )}
        </Card>
      ) : itemQuery.isPending ? <p role="status" className="text-sm text-muted-foreground">{t("common.loading")}</p> : null}
    </div>
  );
}
