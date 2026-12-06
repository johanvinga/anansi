import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Check, FileText, FolderTree, Search } from "lucide-react";
import { Badge } from "@/components/ui/badge";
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
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { ScrollArea } from "@/components/ui/scroll-area";
import { ApiError, apiRequest, errorMessage } from "../../api/client";
import { localize } from "../../api/translations";
import type { CatalogWithSupplier, Category } from "../../api/types";
import { ErrorAlert } from "../../components/error-alert";
import { FormField } from "../../components/form-field";
import { SelectField } from "../../components/select-field";
import { loadCatalogList } from "../catalogs/catalog-list";

interface CreateCategoryDialogProps {
  parentId: string | null;
  categories: Category[];
  onClose: () => void;
  onCreated: (category: Category) => void;
}

export function CreateCategoryDialog({
  parentId,
  categories,
  onClose,
  onCreated,
}: CreateCategoryDialogProps) {
  const { t, i18n } = useTranslation();
  const isFrenchUi = i18n.language === "fr";
  const [primaryName, setPrimaryName] = useState("");
  const [translation, setTranslation] = useState("");
  const [parent, setParent] = useState<string>(parentId ?? "__root__");
  const [error, setError] = useState<ApiError | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const selectedParent = useMemo(
    () => (parent === "__root__" ? null : categories.find((item) => item.id === parent) ?? null),
    [categories, parent],
  );

  const isRootCreation = selectedParent === null;
  const actionLabel = isRootCreation
    ? t("categories.newRootCategory")
    : t("categories.addSubcategory");

  const previewSegments = useMemo(() => {
    const base = selectedParent
      ? selectedParent.path.map((part) => localize(part.name))
      : [];
    const draft = primaryName.trim() || "…";
    return [...base, draft];
  }, [selectedParent, primaryName]);

  const parentOptions = useMemo(
    () => [
      { value: "__root__", label: t("categories.root") },
      ...categories.map((category) => ({
        value: category.id,
        label: category.path.map((part) => localize(part.name)).join(" / "),
      })),
    ],
    [categories, t],
  );

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedPrimary = primaryName.trim();
    const trimmedTranslation = translation.trim();
    if (!trimmedPrimary) return;

    const namePayload = isFrenchUi
      ? { en: trimmedTranslation || trimmedPrimary, fr: trimmedPrimary }
      : { en: trimmedPrimary, fr: trimmedTranslation || trimmedPrimary };

    setError(null);
    setSubmitting(true);
    try {
      const response = await apiRequest<{ category: Category }>("POST", "/categories", {
        name: namePayload,
        parentId: parent === "__root__" ? null : parent,
      });
      onCreated(response.category);
    } catch (err) {
      setError(err instanceof ApiError ? err : new ApiError(500, "INTERNAL_ERROR", errorMessage(err)));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open onOpenChange={(isOpen) => { if (!isOpen && !submitting) onClose(); }}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-5">
          <DialogHeader>
            <DialogTitle>{actionLabel}</DialogTitle>
            <DialogDescription>
              {selectedParent
                ? t("categories.createUnderParentHint", { parent: localize(selectedParent.name) })
                : t("categories.createAtRootHint")}
            </DialogDescription>
          </DialogHeader>

          <FieldGroup>
            {error && error.details.length === 0 ? <ErrorAlert message={error.message} /> : null}
            <FormField
              label={t("categories.categoryNameLabel")}
              name={isFrenchUi ? "name.fr" : "name.en"}
              value={primaryName}
              onChange={setPrimaryName}
              required
              error={error?.fieldError(isFrenchUi ? "name.fr" : "name.en") ?? error?.fieldError("name")}
              maxLength={100}
            />
            <SelectField
              label={t("categories.parent")}
              value={parent}
              onChange={(value) => setParent(value ?? "__root__")}
              required
              error={error?.fieldError("parentId")}
              options={parentOptions}
            />
            <FormField
              label={t("categories.translationOptional")}
              name={isFrenchUi ? "name.en" : "name.fr"}
              value={translation}
              onChange={setTranslation}
              helperText={t("categories.translationOptionalHint")}
              error={error?.fieldError(isFrenchUi ? "name.en" : "name.fr")}
              maxLength={100}
            />

            <div className="rounded-lg border bg-muted/40 px-3.5 py-2.5">
              <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                {t("categories.resultingPathPreview")}
              </p>
              <p className="mt-1 flex flex-wrap items-center gap-1 text-sm text-foreground">
                <FolderTree className="mr-1 size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="text-muted-foreground">{t("categories.allCategories")}</span>
                {previewSegments.map((segment, index) => (
                  <span key={`${segment}-${index}`} className="inline-flex items-center gap-1">
                    <span className="text-muted-foreground" aria-hidden="true">›</span>
                    <span className={index === previewSegments.length - 1 ? "font-medium text-foreground" : "text-muted-foreground"}>
                      {segment}
                    </span>
                  </span>
                ))}
              </p>
            </div>
          </FieldGroup>

          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline" disabled={submitting}>
                {t("common.cancel")}
              </Button>
            </DialogClose>
            <Button type="submit" disabled={submitting || !primaryName.trim()}>
              {submitting ? t("common.saving") : actionLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

interface EditCategoryDialogProps {
  category: Category;
  onClose: () => void;
  onSaved: (category: Category) => void;
}

export function EditCategoryDialog({ category, onClose, onSaved }: EditCategoryDialogProps) {
  const { t } = useTranslation();
  const [nameEn, setNameEn] = useState(category.name.en);
  const [nameFr, setNameFr] = useState(category.name.fr);
  const [error, setError] = useState<ApiError | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedEn = nameEn.trim();
    const trimmedFr = nameFr.trim() || trimmedEn;
    if (!trimmedEn) return;

    setSubmitting(true);
    setError(null);
    try {
      const response = await apiRequest<{ category: Category }>("PUT", `/categories/${category.id}`, {
        name: { en: trimmedEn, fr: trimmedFr },
      });
      onSaved(response.category);
    } catch (err) {
      setError(err instanceof ApiError ? err : new ApiError(500, "INTERNAL_ERROR", errorMessage(err)));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open onOpenChange={(isOpen) => { if (!isOpen && !submitting) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-5">
          <DialogHeader>
            <DialogTitle>{t("categories.editCategory")}</DialogTitle>
            <DialogDescription>{t("categories.editCategoryDescription")}</DialogDescription>
          </DialogHeader>
          <FieldGroup>
            {error && error.details.length === 0 ? <ErrorAlert message={error.message} /> : null}
            <FormField
              label={t("common.nameEnglish")}
              name="name.en"
              value={nameEn}
              onChange={setNameEn}
              required
              error={error?.fieldError("name.en")}
              maxLength={100}
            />
            <FormField
              label={t("common.nameFrench")}
              name="name.fr"
              value={nameFr}
              onChange={setNameFr}
              helperText={t("categories.translationOptionalHint")}
              error={error?.fieldError("name.fr")}
              maxLength={100}
            />
          </FieldGroup>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline" disabled={submitting}>
                {t("common.cancel")}
              </Button>
            </DialogClose>
            <Button type="submit" disabled={submitting || !nameEn.trim()}>
              {submitting ? t("common.saving") : t("common.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

interface MoveCategoryDialogProps {
  category: Category;
  categories: Category[];
  onClose: () => void;
  onSaved: (category: Category) => void;
}

export function MoveCategoryDialog({
  category,
  categories,
  onClose,
  onSaved,
}: MoveCategoryDialogProps) {
  const { t } = useTranslation();
  const [parent, setParent] = useState(category.parentId ?? "__root__");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const validOptions = useMemo(
    () => [
      { value: "__root__", label: t("categories.root") },
      ...categories
        .filter((item) => !item.path.some((part) => part.id === category.id))
        .map((item) => ({
          value: item.id,
          label: item.path.map((part) => localize(part.name)).join(" / "),
        })),
    ],
    [categories, category.id, t],
  );

  const targetParent = parent === "__root__"
    ? null
    : categories.find((item) => item.id === parent) ?? null;

  const previewSegments = [
    ...(targetParent ? targetParent.path.map((part) => localize(part.name)) : []),
    localize(category.name),
  ];

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const response = await apiRequest<{ category: Category }>("PUT", `/categories/${category.id}`, {
        parentId: parent === "__root__" ? null : parent,
      });
      onSaved(response.category);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={handleSubmit} className="flex flex-col gap-5">
          <DialogHeader>
            <DialogTitle>{t("categories.moveTitle", { name: localize(category.name) })}</DialogTitle>
            <DialogDescription>{t("categories.moveDescription")}</DialogDescription>
          </DialogHeader>
          <ErrorAlert message={error} />
          <SelectField
            label={t("categories.parent")}
            value={parent}
            onChange={(value) => setParent(value ?? "__root__")}
            required
            options={validOptions}
          />
          <div className="rounded-lg border bg-muted/40 px-3.5 py-2.5">
            <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
              {t("categories.resultingPathPreview")}
            </p>
            <p className="mt-1 flex flex-wrap items-center gap-1 text-sm">
              <span className="text-muted-foreground">{t("categories.allCategories")}</span>
              {previewSegments.map((segment, index) => (
                <span key={`${segment}-${index}`} className="inline-flex items-center gap-1">
                  <span className="text-muted-foreground" aria-hidden="true">›</span>
                  <span className={index === previewSegments.length - 1 ? "font-medium text-foreground" : "text-muted-foreground"}>
                    {segment}
                  </span>
                </span>
              ))}
            </p>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? t("common.saving") : t("common.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

interface DeletionImpact {
  products: number;
  suppliers: number;
  catalogs: number;
  uncategorizedProducts: number;
  children: number;
}

interface DeleteCategoryDialogProps {
  category: Category;
  categories: Category[];
  onClose: () => void;
  onDeleted: () => void;
}

export function DeleteCategoryDialog({
  category,
  categories,
  onClose,
  onDeleted,
}: DeleteCategoryDialogProps) {
  const { t } = useTranslation();
  const impact = useQuery({
    queryKey: ["categories", category.id, "deletion-impact"],
    queryFn: () => apiRequest<DeletionImpact>("GET", `/categories/${category.id}/deletion-impact`),
    staleTime: 0,
    refetchOnMount: "always",
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      await apiRequest("DELETE", `/categories/${category.id}`);
      onDeleted();
    } catch (err) {
      setError(errorMessage(err));
      void impact.refetch();
    } finally {
      setBusy(false);
    }
  }

  const children = categories.filter((item) => item.parentId === category.id);
  const destination = category.path.length > 1
    ? category.path.slice(0, -1).map((part) => localize(part.name)).join(" / ")
    : t("categories.root");

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("categories.confirmDeleteTitle", { name: localize(category.name) })}</DialogTitle>
          <DialogDescription>{t("categories.confirmDeleteDescription")}</DialogDescription>
        </DialogHeader>
        <ErrorAlert message={error ?? (impact.error ? errorMessage(impact.error) : null)} />
        {impact.isLoading ? <p role="status" className="text-sm text-muted-foreground">{t("common.loading")}</p> : null}
        {impact.isError ? (
          <Button type="button" variant="outline" onClick={() => void impact.refetch()}>
            {t("categories.filterRetry")}
          </Button>
        ) : null}
        {impact.data ? (
          <div className="space-y-2 rounded-lg border bg-muted/30 p-3.5 text-sm">
            <p>{t("categories.deleteCounts", { products: impact.data.products, suppliers: impact.data.suppliers, catalogs: impact.data.catalogs })}</p>
            <p>{t("categories.deleteUncategorized", { count: impact.data.uncategorizedProducts })}</p>
            <p>{t("categories.deleteChildren", { count: impact.data.children, destination })}</p>
            {children.length > 0 ? (
              <ul className="list-disc pl-5 text-muted-foreground">
                {children.map((child) => (
                  <li key={child.id}>{localize(child.name)}</li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={busy || !impact.isSuccess || impact.isFetching}
            onClick={() => void remove()}
          >
            {t("categories.deleteCategory")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

interface AssignCatalogDialogProps {
  category: Category;
  onClose: () => void;
  onAssigned: (catalogName: string) => void;
}

const CATALOG_SEARCH_DEBOUNCE_MS = 250;

export function AssignCatalogDialog({ category, onClose, onAssigned }: AssignCatalogDialogProps) {
  const { t } = useTranslation();
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [assigningId, setAssigningId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const trimmed = search.trim();
    if (trimmed === debouncedSearch) return;
    const timer = window.setTimeout(() => setDebouncedSearch(trimmed), CATALOG_SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [search, debouncedSearch]);

  const activeSearch = search.trim() ? debouncedSearch : "";

  const catalogsQuery = useQuery({
    queryKey: ["catalogs", "assign-picker", activeSearch],
    queryFn: () => loadCatalogList({ page: 1, pageSize: 20, search: activeSearch, status: "", categoryIds: [] }),
    placeholderData: keepPreviousData,
  });

  async function assignCatalog(catalog: CatalogWithSupplier) {
    setError(null);
    setAssigningId(catalog.id);
    try {
      const nextTags = [...new Set([...catalog.tags.map((tag) => tag.id), category.id])];
      await apiRequest("PATCH", `/catalogs/${catalog.id}`, { tags: nextTags });
      onAssigned(catalog.name);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setAssigningId(null);
    }
  }

  const items = catalogsQuery.data?.items ?? [];

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !assigningId) onClose(); }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("categories.assignCatalogTitle", { name: localize(category.name) })}</DialogTitle>
          <DialogDescription>{t("categories.assignCatalogDescription")}</DialogDescription>
        </DialogHeader>

        <ErrorAlert message={error ?? (catalogsQuery.error ? errorMessage(catalogsQuery.error) : null)} />

        <InputGroup>
          <InputGroupAddon align="inline-start">
            <Search className="size-4 text-muted-foreground" aria-hidden="true" />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            aria-label={t("categories.assignCatalogSearchPlaceholder")}
            placeholder={t("categories.assignCatalogSearchPlaceholder")}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </InputGroup>

        <ScrollArea className="max-h-80 rounded-lg border">
          {catalogsQuery.isLoading ? (
            <p role="status" className="p-6 text-center text-sm text-muted-foreground">
              {t("common.loading")}
            </p>
          ) : items.length === 0 ? (
            <p className="p-6 text-center text-sm text-muted-foreground">
              {t("categories.assignCatalogEmpty")}
            </p>
          ) : (
            <ul className="divide-y">
              {items.map((catalog) => {
                const alreadyAssigned = catalog.tags.some((tag) => tag.id === category.id);
                const busy = assigningId === catalog.id;
                return (
                  <li key={catalog.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
                        <FileText className="size-4" aria-hidden="true" />
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-foreground">{catalog.name}</p>
                        <p className="truncate text-xs text-muted-foreground">
                          {catalog.supplierName ?? t("catalogs.unassigned")}
                        </p>
                      </div>
                    </div>
                    {alreadyAssigned ? (
                      <Badge variant="secondary" className="shrink-0 gap-1">
                        <Check className="size-3" aria-hidden="true" />
                        {t("categories.assignCatalogAlreadyAssigned")}
                      </Badge>
                    ) : (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={assigningId !== null}
                        onClick={() => void assignCatalog(catalog)}
                      >
                        {busy ? t("common.saving") : t("categories.assignCatalogAction")}
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </ScrollArea>

        <DialogFooter>
          <Button type="button" variant="outline" disabled={assigningId !== null} onClick={onClose}>
            {t("common.cancel")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
