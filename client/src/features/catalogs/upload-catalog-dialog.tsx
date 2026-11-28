import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FieldGroup } from "@/components/ui/field";
import { ApiError, apiRequest, apiUpload, errorMessage } from "../../api/client";
import type { Supplier } from "../../api/types";
import { ErrorAlert } from "../../components/error-alert";
import { FormField } from "../../components/form-field";
import { PdfFileField } from "../../components/pdf-file-field";
import { ScrollArea } from "../../components/ui/scroll-area";
import { SelectField } from "../../components/select-field";
import { TagSelector } from "../../components/tag-selector";
import { loadCatalogSuppliers } from "./supplier-picker";

interface UploadCatalogDialogProps {
  onClose: () => void;
  onUploaded: () => void;
}

/** Uploads a catalog PDF to an existing supplier or a brand-new one created here. */
export function UploadCatalogDialog({ onClose, onUploaded }: UploadCatalogDialogProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState("");
  const [version, setVersion] = useState("");
  const [supplierId, setSupplierId] = useState<string | null>(null);
  const [addNewSupplier, setAddNewSupplier] = useState(false);
  const [newSupplierName, setNewSupplierName] = useState("");
  const [supplierTags, setSupplierTags] = useState<string[]>([]);
  const [catalogTags, setCatalogTags] = useState<string[]>([]);
  const [creatingTag, setCreatingTag] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const suppliersQuery = useQuery({
    queryKey: ["suppliers", "catalog-picker"],
    queryFn: loadCatalogSuppliers,
  });
  const suppliers = suppliersQuery.data ?? [];

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting || creatingTag) return;
    setError(null);
    if (!file) {
      setError(t("suppliers.choosePdf"));
      return;
    }
    if (addNewSupplier) {
      if (!newSupplierName.trim()) {
        setError(t("suppliers.nameRequired"));
        return;
      }
    }
    setSubmitting(true);
    try {
      let targetId = supplierId;
      if (addNewSupplier) {
        const created = await apiRequest<{ supplier: Supplier }>("POST", "/suppliers", {
          name: newSupplierName.trim(),
          tags: supplierTags,
        });
        targetId = created.supplier.id;
        await queryClient.invalidateQueries({ queryKey: ["suppliers"] });
      }
      const form = new FormData();
      form.append("file", file);
      if (name.trim()) form.append("name", name.trim());
      if (version.trim()) form.append("version", version.trim());
      if (targetId) form.append("supplierId", targetId);
      form.append("tags", JSON.stringify(catalogTags));
      await apiUpload("/catalogs", form);
      onUploaded();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent className="flex max-h-[90dvh] flex-col overflow-hidden sm:max-w-lg">
        <form onSubmit={handleSubmit} noValidate className="flex min-h-0 flex-1 flex-col gap-6">
          <DialogHeader>
            <DialogTitle>{t("catalogs.uploadCatalog")}</DialogTitle>
            <DialogDescription>
              {t("catalogs.uploadDescription")}
            </DialogDescription>
          </DialogHeader>
          <ScrollArea className="min-h-0 flex-1">
            <FieldGroup className="px-1 pb-1">
              <ErrorAlert message={error ?? (suppliersQuery.error ? errorMessage(suppliersQuery.error) : null)} />
              {addNewSupplier ? (
                <div className="flex flex-col gap-4 rounded-lg border p-4">
                  <FormField
                    label={t("catalogs.supplierName")}
                    name="newSupplierName"
                    value={newSupplierName}
                    onChange={setNewSupplierName}
                    required
                  />
                  <p>{t("catalogs.supplierTags")}</p>
                  <TagSelector label={t("catalogs.supplierTags")} value={supplierTags} onChange={setSupplierTags} disabled={submitting || creatingTag} onCreatingChange={setCreatingTag} />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={submitting || creatingTag}
                    onClick={() => {
                      setAddNewSupplier(false);
                      setNewSupplierName("");
                      setSupplierTags([]);
                    }}
                  >
                    {t("catalogs.existingSupplier")}
                  </Button>
                </div>
              ) : (
                <>
                  <SelectField
                    label={t("catalogs.supplier")}
                    options={[{ value: "", label: t("catalogs.unassigned") }, ...suppliers.map((supplier) => ({ value: supplier.id, label: supplier.name }))]}
                    value={supplierId ?? ""}
                    onChange={(value) => setSupplierId(value || null)}
                    disabled={!suppliersQuery.data}
                  />
                  <Button
                    type="button"
                    variant="link"
                    className="justify-start px-0 -mt-4"
                    disabled={submitting || creatingTag}
                    onClick={() => setAddNewSupplier(true)}
                  >
                    {t("catalogs.addNewSupplier")}
                  </Button>
                </>
              )}

              <PdfFileField file={file} onChange={setFile} />
              <div className="grid gap-4 md:grid-cols-2">
                <FormField label={t("catalogs.catalogNameOptional")} name="name" value={name} onChange={setName} />
                <FormField label={t("catalogs.versionOptional")} name="version" value={version} onChange={setVersion} />
              </div>
              <p>{t("catalogs.catalogCategories")}</p>
              <TagSelector label={t("catalogs.catalogCategories")} value={catalogTags} onChange={setCatalogTags} disabled={submitting || creatingTag} onCreatingChange={setCreatingTag} />
            </FieldGroup>
          </ScrollArea>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline">{t("common.cancel")}</Button>
            </DialogClose>
            <Button type="submit" disabled={submitting || creatingTag}>
              {submitting ? t("catalogs.uploading") : t("suppliers.upload")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}