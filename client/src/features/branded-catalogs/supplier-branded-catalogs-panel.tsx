import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Plus } from "lucide-react";
import { apiRequest, errorMessage } from "../../api/client";
import type { BrandedCatalog } from "../../api/types";
import { ErrorAlert } from "../../components/error-alert";
import { TableEmptyRow } from "../../components/table-empty-row";
import { Button } from "../../components/ui/button";
import { Card } from "../../components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../../components/ui/table";
import { DEFAULT_PAGE_SIZE } from "../../lib/use-paged-list";
import { UploadBrandedCatalogDialog } from "./upload-branded-catalog-dialog";

interface SupplierBrandedCatalogsPanelProps {
  supplierId: string;
  isAdmin: boolean;
}

export function SupplierBrandedCatalogsPanel({ supplierId, isAdmin }: SupplierBrandedCatalogsPanelProps) {
  const { t, i18n } = useTranslation();
  const [uploading, setUploading] = useState(false);
  const query = useQuery({
    queryKey: ["branded-catalogs", "supplier", supplierId],
    queryFn: () => apiRequest<{ items: BrandedCatalog[] }>("GET", `/suppliers/${supplierId}/branded-catalogs`),
  });
  return (
    <div className="flex flex-col gap-4">
      {isAdmin ? (
        <div className="flex justify-end">
          <Button onClick={() => setUploading(true)}><Plus />{t("brandedCatalogs.uploadTitle")}</Button>
        </div>
      ) : null}
      <ErrorAlert message={query.error ? errorMessage(query.error) : null} />
      <Card className="gap-0 overflow-hidden py-0">
        <Table>
          <TableHeader><TableRow>
            <TableHead>{t("brandedCatalogs.sourceCatalog")}</TableHead>
            <TableHead>{t("brandedCatalogs.version")}</TableHead>
            <TableHead>{t("brandedCatalogs.created")}</TableHead>
          </TableRow></TableHeader>
          <TableBody>
            {query.isPending ? <TableEmptyRow colSpan={3} message={t("common.loading")} /> :
              query.data?.items.length ? query.data.items.map((item, index) => (
                <TableRow key={item.id}>
                  <TableCell><Link className="font-medium underline-offset-4 hover:underline" to={`/branded-catalogs/${item.id}/workspace?supplierId=${encodeURIComponent(supplierId)}${index >= DEFAULT_PAGE_SIZE ? `&page=${Math.floor(index / DEFAULT_PAGE_SIZE) + 1}` : ""}`}>{item.sourceCatalogName}</Link></TableCell>
                  <TableCell><Link className="underline-offset-4 hover:underline" to={`/branded-catalogs/${item.id}`}>v{item.version}</Link></TableCell>
                  <TableCell>{new Date(item.createdAt).toLocaleDateString(i18n.language)}</TableCell>
                </TableRow>
              )) : <TableEmptyRow colSpan={3} message={t("brandedCatalogs.empty")} />}
          </TableBody>
        </Table>
      </Card>
      {uploading ? <UploadBrandedCatalogDialog supplierId={supplierId} open onOpenChange={setUploading} /> : null}
    </div>
  );
}
