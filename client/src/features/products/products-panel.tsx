import { useTranslation } from "react-i18next";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Package, Pencil, Plus, Trash2 } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { apiRequest, errorMessage } from "../../api/client";
import { localize } from "../../api/translations";
import { formatDateShort, formatMoney } from "../../api/format";
import type { Page, ProductDetail, ProductSummary, Supplier } from "../../api/types";
import { ConfirmDialog } from "../../components/confirm-dialog";
import { BulkDeleteControls, BulkSelectItem, BulkSelectPage } from "../../components/bulk-delete";
import { useBulkDelete } from "../../hooks/use-bulk-delete";
import { DirectoryListLayout } from "../../components/directory-list-layout";
import { EntityMonogram } from "../../components/entity-monogram";
import { ErrorAlert, SuccessAlert } from "../../components/error-alert";
import { TagFilter } from "../../components/tag-filter";
import { IconAction } from "../../components/icon-action";
import { PageLayout } from "../../components/page-layout";
import { PaginationControls } from "../../components/pagination-controls";
import { SearchForm } from "../../components/search-form";
import { SelectField } from "../../components/select-field";
import { TableEmptyRow } from "../../components/table-empty-row";
import { ProductForm } from "./product-form";
import { ProductImageGallery } from "./product-image-gallery";
import { PinItemButton } from "../../components/pin-item-button";
import { ShareItemButton } from "../../components/share-item-button";
import { usePagedList, usePageClamp } from "../../lib/use-paged-list";

function productSelectionItem(product: ProductSummary) {
  const sku = product.supplierSku ? ` (${product.supplierSku})` : "";
  return { id: product.id, label: `${localize(product.name)}${sku}` };
}

interface ProductsPanelProps {
  /** When set, the panel lists only this supplier's products and creates new ones for it. */
  supplierId?: string;
  isAdmin: boolean;
  initialProductId?: string;
}

/** Product list with search and pagination, plus create, edit, and delete for admins (FR-PRD-01..09). */
export function ProductsPanel({ supplierId, isAdmin, initialProductId }: ProductsPanelProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const list = usePagedList();
  const { search, page, pageSize } = list;
  const supplierFilter = list.getFilter("supplier") || null;
  const categoryIds = list.getFilters("tag");
  const uncategorized = list.getFilter("uncategorized") === "true";
  const pinnedOnly = !supplierId && list.getFilter("pinned") === "true";
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<ProductDetail | "new" | null>(null);
  const [viewingId, setViewingId] = useState<string | null>(initialProductId ?? null);
  const [deleting, setDeleting] = useState<ProductSummary | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const queryClient = useQueryClient();


  const effectiveSupplier = supplierId ?? supplierFilter ?? undefined;
  async function loadProducts(targetPage: number, size: number) {
    const params = new URLSearchParams({ page: String(targetPage), pageSize: String(size) });
    if (search) params.set("q", search);
    if (effectiveSupplier) params.set("supplierId", effectiveSupplier);
    if (pinnedOnly) params.set("pinned", "true");
    for (const id of categoryIds) params.append("tag", id);
    if (uncategorized) params.set("uncategorized", "true");
    return apiRequest<Page<ProductSummary>>("GET", `/products?${params.toString()}`);
  }
  const productsQuery = useQuery({
    queryKey: ["products", { page, pageSize, search, supplierId: effectiveSupplier, categoryIds, uncategorized, pinnedOnly }],
    queryFn: () => loadProducts(page, pageSize),
    placeholderData: keepPreviousData,
  });
  const suppliersQuery = useQuery({
    queryKey: ["suppliers", "picker", 100],
    enabled: !supplierId,
    queryFn: async () =>
      (await apiRequest<Page<Supplier>>("GET", "/suppliers?pageSize=100")).items,
  });
  const detailQuery = useQuery({
    queryKey: ["product", viewingId],
    enabled: viewingId !== null,
    queryFn: async () =>
      (await apiRequest<{ product: ProductDetail }>("GET", `/products/${viewingId}`)).product,
  });
  const result = productsQuery.data;
  usePageClamp(list, result?.total);
  const suppliers = suppliersQuery.data ?? [];
  const viewing = detailQuery.data;
  const bulk = useBulkDelete({
    scope: JSON.stringify({ search, effectiveSupplier, categoryIds, uncategorized, pinnedOnly }),
    endpoint: "products",
    loadPage: async (targetPage, size) => {
      const response = await loadProducts(targetPage, size);
      return { total: response.total, items: response.items.map(productSelectionItem) };
    },
    onDeleted: async () => {
      await Promise.all(["products", "suppliers", "supplier", "catalogs"].map((key) => queryClient.invalidateQueries({ queryKey: [key] })));
    },
  });
  const visibleItems = (result?.items ?? []).map(productSelectionItem);

  async function confirmDelete() {
    if (!deleting) return;
    const target = deleting;
    setDeleting(null);
    try {
      await apiRequest<void>("DELETE", `/products/${target.id}`);
      bulk.remove(target.id);
      setStatus(`${localize(target.name)} was deleted.`);
      await queryClient.invalidateQueries({ queryKey: ["products"] });
      await queryClient.invalidateQueries({ queryKey: ["suppliers"] });
      await queryClient.invalidateQueries({ queryKey: ["supplier"] });
      await queryClient.invalidateQueries({ queryKey: ["catalogs"] });
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function openEdit(summary: ProductSummary) {
    try {
      const detail = await queryClient.fetchQuery({
        queryKey: ["product", summary.id],
        queryFn: async () =>
          (await apiRequest<{ product: ProductDetail }>("GET", `/products/${summary.id}`)).product,
      });
      setEditing(detail);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  const localizedDescription = viewing
    ? localize({ en: viewing.description.en ?? "", fr: viewing.description.fr ?? "" })
    : "";
  const columnCount = (supplierId ? 6 : 7) + (isAdmin ? 1 : 0);

  const filterControls = (
    <>
      <TagFilter
        selected={categoryIds}
        onChange={(ids) => list.setFilters("tag", ids)}
        uncategorized={uncategorized}
        onUncategorizedChange={(value) => list.setFilter("uncategorized", value ? "true" : null)}
      />
      {supplierId ? null : (
        <div className="w-48">
          <SelectField
            label="Supplier"
            hideLabel
            placeholder={t("products.allSuppliers")}
            options={[{ value: "", label: t("products.allSuppliers") }, ...suppliers.map((s) => ({ value: s.id, label: s.name }))]}
            value={supplierFilter ?? ""}
            onChange={(value) => list.setFilter("supplier", value || null)}
          />
        </div>
      )}
    </>
  );

  const tableContent = (
    <>
      {error || status || productsQuery.error || suppliersQuery.error ? (
        <div className="flex flex-col gap-2 px-5 py-3">
          <ErrorAlert message={error ?? (productsQuery.error ? errorMessage(productsQuery.error) : suppliersQuery.error ? errorMessage(suppliersQuery.error) : null)} />
          {status ? <SuccessAlert message={status} /> : null}
        </div>
      ) : null}

      {isAdmin ? <BulkDeleteControls selection={bulk} visibleItems={visibleItems} total={result?.total} pageSize={pageSize} warning={t("bulkDelete.productsWarning")} /> : null}
      <Table aria-label={supplierId ? "Products" : "All products"}>
        <TableHeader className="bg-muted/30">
          <TableRow>
            {isAdmin ? <TableHead className="hidden w-10 pl-5 md:table-cell"><BulkSelectPage items={visibleItems} selection={bulk} /></TableHead> : null}
            <TableHead className={isAdmin ? "py-3 text-xs font-medium text-muted-foreground" : "py-3 pl-5 text-xs font-medium text-muted-foreground"}>{t("suppliers.name")}</TableHead>
            {supplierId ? null : <TableHead className="hidden py-3 text-xs font-medium text-muted-foreground md:table-cell">{t("products.supplier")}</TableHead>}
            <TableHead className="hidden py-3 text-right text-xs font-medium text-muted-foreground md:table-cell">{t("products.minQty")}</TableHead>
            <TableHead className="hidden py-3 text-right text-xs font-medium text-muted-foreground md:table-cell">{t("products.cost")}</TableHead>
            <TableHead className="hidden py-3 text-xs font-medium text-muted-foreground md:table-cell">{t("products.attributeSet")}</TableHead>
            <TableHead className="hidden py-3 text-xs font-medium text-muted-foreground lg:table-cell">{t("products.updated")}</TableHead>
            <TableHead className="py-3 pr-5 text-right text-xs font-medium text-muted-foreground"><span className="sr-only">{t("suppliers.actions")}</span></TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {result && result.items.length === 0 ? <TableEmptyRow colSpan={columnCount} message="No products found." /> : null}
          {result?.items.map((product) => {
            const productName = localize(product.name);
            return (
              <TableRow key={product.id}>
                {isAdmin ? <TableCell className="hidden py-3.5 pl-5 md:table-cell"><BulkSelectItem item={productSelectionItem(product)} selection={bulk} /></TableCell> : null}
                <TableCell className={isAdmin ? "py-3.5" : "py-3.5 pl-5"}>
                  <div className="flex items-center gap-3">
                    <EntityMonogram name={productName} seed={product.id} />
                    <div className="min-w-0">
                      <Button
                        type="button"
                        variant="link"
                        className="block h-auto max-w-full truncate p-0 text-left font-medium text-foreground"
                        aria-label={t("products.viewAria", { name: productName })}
                        onClick={() => setViewingId(product.id)}
                      >
                        {productName}
                      </Button>
                      <span className="block truncate font-mono text-xs text-muted-foreground">
                        {product.supplierSku ?? "—"}
                      </span>
                    </div>
                  </div>
                </TableCell>
                {supplierId ? null : <TableCell className="hidden py-3.5 text-sm md:table-cell">{product.supplierName}</TableCell>}
                <TableCell className="hidden py-3.5 text-right text-sm tabular-nums md:table-cell">{product.minQuantity ?? "—"}</TableCell>
                <TableCell className="hidden py-3.5 text-right text-sm tabular-nums md:table-cell">{formatMoney(product.cost, product.currency)}</TableCell>
                <TableCell className="hidden py-3.5 md:table-cell">
                  {product.attributeSet ? <Badge variant="info">{localize(product.attributeSet.name)}</Badge> : "—"}
                </TableCell>
                <TableCell className="hidden py-3.5 text-sm text-muted-foreground tabular-nums lg:table-cell">{formatDateShort(product.updatedAt)}</TableCell>
                <TableCell className="py-3.5 pr-5">
                  <div className="flex justify-end gap-1">
                    <PinItemButton
                      itemType="product"
                      itemId={product.id}
                      label={productName}
                      initialPinned={product.pinned}
                      onChange={() => void queryClient.invalidateQueries({ queryKey: ["products"] })}
                    />
                    <ShareItemButton itemType="product" itemId={product.id} itemName={productName} iconOnly />
                    {isAdmin ? (
                      <>
                        <IconAction label={t("products.editAria", { name: productName })} icon={Pencil} onClick={() => void openEdit(product)} />
                        <IconAction
                          label={t("products.deleteAria", { name: productName })}
                          icon={Trash2}
                          destructive
                          onClick={() => setDeleting(product)}
                        />
                      </>
                    ) : null}
                  </div>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>

      {result ? <PaginationControls total={result.total} pageSize={pageSize} page={page} onPageChange={list.setPage} /> : null}
    </>
  );

  return (
    <>
      {supplierId ? (
        <PageLayout
          toolbar={
            <>
              <div className="flex flex-row items-center gap-3">
                <h2 className="text-base font-semibold">{t("products.title")}</h2>
                <SearchForm
                  label={t("products.searchLabel")}
                  placeholder={t("products.searchPlaceholder")}
                  value={list.searchInput}
                  onChange={list.setSearchInput}
                  onSearch={list.submitSearch}
                />
              </div>
              {isAdmin ? (
                <Button size="lg" onClick={() => setEditing("new")}>
                  <Plus />
                  {t("products.createProduct")}
                </Button>
              ) : null}
            </>
          }
          filters={filterControls}
        >
          {tableContent}
        </PageLayout>
      ) : (
        <DirectoryListLayout
          eyebrow={t("directory.productsEyebrow")}
          title={t("products.title")}
          subtitle={t("directory.productsSubtitle")}
          allTabLabel={t("directory.allProducts")}
          allTabIcon={Package}
          allTotal={result?.allTotal ?? result?.total}
          pinnedTotal={result?.pinnedTotal}
          pinnedOnly={pinnedOnly}
          onPinnedOnlyChange={(value) => list.setFilter("pinned", value ? "true" : null)}
          statusLabel={t("directory.productsStatus")}
          actions={
            isAdmin ? (
              <Button size="lg" onClick={() => setEditing("new")}>
                <Plus />
                {t("products.createProduct")}
              </Button>
            ) : null
          }
          searchLabel={t("products.searchLabel")}
          searchPlaceholder={t("products.searchPlaceholder")}
          searchValue={list.searchInput}
          onSearchChange={list.setSearchInput}
          onSearchSubmit={list.submitSearch}
          onSearchClear={() => list.setSearch("")}
          filters={filterControls}
        >
          {tableContent}
        </DirectoryListLayout>
      )}

      {editing ? (
        <ProductForm
          product={editing === "new" ? undefined : editing}
          defaultSupplierId={supplierId ?? supplierFilter ?? undefined}
          onClose={() => setEditing(null)}
          onSaved={(saved) => {
            setEditing(null);
            setStatus(`${localize(saved.name)} was saved.`);
            void queryClient.invalidateQueries({ queryKey: ["products"] });
            void queryClient.invalidateQueries({ queryKey: ["suppliers"] });
            void queryClient.invalidateQueries({ queryKey: ["supplier"] });
            void queryClient.invalidateQueries({ queryKey: ["catalogs"] });
            queryClient.setQueryData(["product", saved.id], saved);
          }}
        />
      ) : null}

      <Dialog open={viewingId !== null} onOpenChange={(open) => {
        if (!open) {
          setViewingId(null);
          if (initialProductId) navigate("/products", { replace: true });
        }
      }}>
        {viewingId ? (
          <DialogContent className="max-h-[95dvh] overflow-y-auto sm:max-w-xl">
            <DialogHeader>
              <div className="flex items-center justify-between gap-3">
                <DialogTitle>{viewing ? localize(viewing.name) : t("common.loading")}</DialogTitle>
                {viewing ? (
                  <ShareItemButton itemType="product" itemId={viewing.id} itemName={localize(viewing.name)} />
                ) : null}
              </div>
              <DialogDescription>{t("products.detailsSubtitle")}</DialogDescription>
            </DialogHeader>
            {!viewing && detailQuery.error ? <ErrorAlert message={errorMessage(detailQuery.error)} /> : null}
            {viewing ? (
              <>
                <ProductImageGallery
                  productId={viewing.id}
                  productName={viewing.name}
                  images={viewing.images}
                  isAdmin={isAdmin}
                />
                <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <dt className="text-muted-foreground">{t("products.supplier")}</dt>
                    <dd className="font-medium">{viewing.supplierName}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">{t("products.supplierSku")}</dt>
                    <dd className="font-mono text-sm">{viewing.supplierSku ?? "—"}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">{t("products.productCode")}</dt>
                    <dd className="font-mono text-sm">{viewing.productCode ?? "—"}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Tags</dt>
                    <dd className="mt-1 flex flex-wrap gap-1">
                      {viewing.tags.length > 0
                        ? viewing.tags.map((tag) => (
                            <Badge key={tag.id} variant="secondary">{localize(tag.name)}</Badge>
                          ))
                        : "—"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">{t("products.minimumQuantity")}</dt>
                    <dd>{viewing.minQuantity ?? "—"}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">{t("products.costLabel")}</dt>
                    <dd>{formatMoney(viewing.cost, viewing.currency)}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">{t("products.attributeSet")}</dt>
                    <dd>{viewing.attributeSet ? localize(viewing.attributeSet.name) : "—"}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">{t("products.catalogSource")}</dt>
                    <dd className="space-y-2">
                      {viewing.catalogSource ? (
                        <div>
                          <p>{viewing.catalogSource.name}</p>
                          <div className="flex flex-wrap gap-x-2">
                            {viewing.catalogSource.pageNumbers.map((pageNumber) => (
                              <a
                                key={pageNumber}
                                className="text-sm underline underline-offset-4 hover:text-foreground"
                                href={`/api/v1/catalogs/${viewing.catalogSource!.id}/view#page=${pageNumber}`}
                                target="_blank"
                                rel="noreferrer"
                                aria-label={t("products.openSourcePage", { page: pageNumber })}
                              >
                                {pageNumber}
                              </a>
                            ))}
                          </div>
                        </div>
                      ) : null}
                      {viewing.brandedCatalogReferences.map((reference) => (
                        <div key={reference.brandedCatalogId}>
                          <p className="text-sm">{t("products.brandedCatalogVersion", { version: reference.version })}</p>
                          <div className="flex flex-wrap gap-x-2">
                            {reference.generatedPageNumbers.map((pageNumber) => (
                              <a
                                key={pageNumber}
                                className="text-sm underline underline-offset-4 hover:text-foreground"
                                href={`/api/v1/branded-catalogs/${reference.brandedCatalogId}/view#page=${pageNumber}`}
                                target="_blank"
                                rel="noreferrer"
                                aria-label={t("products.openGeneratedPage", { page: pageNumber })}
                              >
                                {pageNumber}
                              </a>
                            ))}
                          </div>
                        </div>
                      ))}
                      {!viewing.catalogSource && viewing.brandedCatalogReferences.length === 0 ? "—" : null}
                    </dd>
                  </div>
                </dl>
                <section className="space-y-2 border-t pt-4">
                  <h3 className="font-medium">{t("products.productDescription")}</h3>
                  <p className="whitespace-pre-wrap text-muted-foreground">
                    {localizedDescription || t("products.noDescription")}
                  </p>
                </section>
                {viewing.attributeValues.length > 0 ? (
                  <section className="space-y-2 border-t pt-4">
                    <h3 className="font-medium">{t("attributes.title")}</h3>
                    <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      {viewing.attributeValues.map((attribute) => (
                        <div key={attribute.fieldId}>
                          <dt className="text-muted-foreground">{localize(attribute.name)}</dt>
                          <dd>
                            {attribute.optionLabel ? localize(attribute.optionLabel)
                              : typeof attribute.value === "boolean" ? t(attribute.value ? "catalogs.importYes" : "catalogs.importNo")
                              : attribute.value ?? "—"}
                            {attribute.unit ? ` ${attribute.unit}` : ""}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </section>
                ) : null}
              </>
            ) : null}
          </DialogContent>
        ) : null}
      </Dialog>

      <ConfirmDialog
        open={deleting !== null}
        title={t("products.confirmDeleteTitle", { name: deleting ? localize(deleting.name) : t("products.title") })}
        description={t("products.confirmDeleteDescription")}
        confirmLabel={t("products.deleteProduct")}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleting(null)}
      />
    </>
  );
}
