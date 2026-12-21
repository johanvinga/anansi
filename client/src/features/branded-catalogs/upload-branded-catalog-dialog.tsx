import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { apiRequest, apiUpload, errorMessage } from "../../api/client";
import type { Catalog } from "../../api/types";
import { ErrorAlert } from "../../components/error-alert";
import { PdfFileField } from "../../components/pdf-file-field";
import { SelectField } from "../../components/select-field";
import { Button } from "../../components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "../../components/ui/dialog";

interface UploadBrandedCatalogDialogProps {
  supplierId: string | null;
  catalogId?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onUploaded?: (id: string) => void;
}

export function UploadBrandedCatalogDialog({
  supplierId, catalogId, open, onOpenChange, onUploaded,
}: UploadBrandedCatalogDialogProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [selectedCatalogId, setSelectedCatalogId] = useState<string | null>(catalogId ?? null);
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const catalogs = useQuery({
    queryKey: ["catalogs", "supplier", supplierId, "all"],
    queryFn: () => {
      if (!supplierId) throw new Error("A supplier is required to list source catalogs.");
      return apiRequest<{ items: Catalog[] }>("GET", `/suppliers/${supplierId}/catalogs`);
    },
    enabled: open && !catalogId && !!supplierId,
  });

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!selectedCatalogId || !file) return;
    setBusy(true);
    setError(null);
    try {
      const form = new FormData();
      if (supplierId) form.append("supplierId", supplierId);
      form.append("file", file);
      const result = await apiUpload<{ brandedCatalog: { id: string } }>(
        `/catalogs/${selectedCatalogId}/branded-catalogs`, form,
      );
      await queryClient.invalidateQueries({ queryKey: ["branded-catalogs"] });
      onOpenChange(false);
      onUploaded?.(result.brandedCatalog.id);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!busy) onOpenChange(next); }}>
      <DialogContent>
        <DialogHeader className="flex-col">
          <DialogTitle>{t("brandedCatalogs.uploadTitle")}</DialogTitle>
          <DialogDescription>{t("brandedCatalogs.uploadDescription")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={(event) => void submit(event)} className="space-y-4">
          <ErrorAlert message={error ?? (catalogs.error ? errorMessage(catalogs.error) : null)} />
          {!catalogId ? (
            <SelectField
              label={t("brandedCatalogs.sourceCatalog")}
              placeholder={catalogs.isLoading ? t("common.loading") : t("brandedCatalogs.selectSource")}
              value={selectedCatalogId}
              onChange={setSelectedCatalogId}
              options={(catalogs.data?.items ?? []).map((catalog) => ({
                value: catalog.id,
                label: catalog.version ? `${catalog.name} (${catalog.version})` : catalog.name,
              }))}
              required
              disabled={catalogs.isLoading || busy}
              helperText={catalogs.data?.items.length === 0 ? t("brandedCatalogs.noSources") : undefined}
            />
          ) : null}
          <PdfFileField file={file} onChange={setFile} />
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={busy || !selectedCatalogId || !file}>
              {busy ? t("brandedCatalogs.uploading") : t("brandedCatalogs.uploadTitle")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
