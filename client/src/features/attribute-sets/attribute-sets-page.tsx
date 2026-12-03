import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Link, Navigate, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Eye, Layers, Pencil, Plus, Settings2, SlidersHorizontal, Trash2 } from "lucide-react";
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
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ApiError, apiRequest, errorMessage } from "../../api/client";
import { formatDateShort } from "../../api/format";
import { localize } from "../../api/translations";
import type { AttributeDataType, AttributeField, AttributeSetDetail, AttributeSetSummary, Page } from "../../api/types";
import { useAuth } from "../../auth/auth-state";
import { DirectoryListLayout } from "../../components/directory-list-layout";
import { EntityMonogram } from "../../components/entity-monogram";
import { FormField } from "../../components/form-field";
import { ErrorAlert } from "../../components/error-alert";
import { ConfirmDialog } from "../../components/confirm-dialog";
import { IconAction } from "../../components/icon-action";
import { PaginationControls } from "../../components/pagination-controls";
import { SelectField } from "../../components/select-field";
import { TableEmptyRow } from "../../components/table-empty-row";
import { usePagedList, usePageClamp } from "../../lib/use-paged-list";
import { AttributeSetBuilder } from "./attribute-set-builder";

export function AttributeSetsPage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const navigate = useNavigate();
  const isAdmin = user?.role === "admin";
  const [createSetOpen, setCreateSetOpen] = useState(false);
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = searchParams.get("tab") === "sets" ? "sets" : "attributes";
  const setTab = (value: string) => setSearchParams(value === "sets" ? { tab: "sets" } : {});
  const queryClient = useQueryClient();

  const list = usePagedList();
  const { search, page, pageSize } = list;

  const attributesQuery = useQuery({
    queryKey: ["independent-attributes", "page", { page: tab === "attributes" ? page : 1, pageSize, search: tab === "attributes" ? search : "" }],
    queryFn: () => {
      const params = new URLSearchParams({
        page: String(tab === "attributes" ? page : 1),
        pageSize: String(tab === "attributes" ? pageSize : 1),
      });
      if (tab === "attributes" && search) params.set("q", search);
      return apiRequest<Page<AttributeField>>("GET", `/attributes?${params.toString()}`);
    },
    placeholderData: keepPreviousData,
  });

  const setsQuery = useQuery({
    queryKey: ["attribute-sets", "page", { page: tab === "sets" ? page : 1, pageSize, search: tab === "sets" ? search : "" }],
    queryFn: () => {
      const params = new URLSearchParams({
        page: String(tab === "sets" ? page : 1),
        pageSize: String(tab === "sets" ? pageSize : 1),
      });
      if (tab === "sets" && search) params.set("q", search);
      return apiRequest<Page<AttributeSetSummary>>("GET", `/attribute-sets?${params.toString()}`);
    },
    placeholderData: keepPreviousData,
  });

  usePageClamp(list, tab === "sets" ? setsQuery.data?.total : attributesQuery.data?.total);

  const [attrDialogOpen, setAttrDialogOpen] = useState(false);
  const [editingAttr, setEditingAttr] = useState<string | null>(null);
  const [removingAttr, setRemovingAttr] = useState<{ id: string; name: string } | null>(null);
  const [migrateConfirm, setMigrateConfirm] = useState(false);
  const [migrating, setMigrating] = useState(false);
  const [migrationResult, setMigrationResult] = useState<{
    migrated: { fieldId: string }[];
    conflicts: { fieldId: string; setId: string; setName: string; name: string; reason: string }[];
  } | null>(null);
  const [nameEn, setNameEn] = useState("");
  const [nameFr, setNameFr] = useState("");
  const [dataType, setDataType] = useState<AttributeDataType>("text");
  const [unit, setUnit] = useState("");
  const [options, setOptions] = useState<string[]>([""]);
  const [attrError, setAttrError] = useState<string | null>(null);
  const [submittingAttr, setSubmittingAttr] = useState(false);

  async function submitAttribute(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAttrError(null);
    setSubmittingAttr(true);
    try {
      await apiRequest(editingAttr ? "PUT" : "POST", editingAttr ? `/attributes/${editingAttr}` : "/attributes", {
        name: { en: nameEn, fr: nameFr || nameEn },
        ...(!editingAttr
          ? {
              dataType,
              unit: unit.trim() || null,
              options: dataType === "select" ? options.filter((option) => option.trim()).map((option) => ({ en: option })) : [],
            }
          : {}),
      });
      await queryClient.invalidateQueries({ queryKey: ["independent-attributes"] });
      setAttrDialogOpen(false);
      setNameEn("");
      setNameFr("");
      setEditingAttr(null);
    } catch (err) {
      setAttrError(errorMessage(err));
    } finally {
      setSubmittingAttr(false);
    }
  }

  async function removeAttribute() {
    if (!removingAttr) return;
    setAttrError(null);
    try {
      await apiRequest("DELETE", `/attributes/${removingAttr.id}`);
      await queryClient.invalidateQueries({ queryKey: ["independent-attributes"] });
      setRemovingAttr(null);
    } catch (err) {
      setAttrError(errorMessage(err));
      setRemovingAttr(null);
    }
  }

  async function migrateLegacy() {
    setMigrating(true);
    setAttrError(null);
    try {
      const result = await apiRequest<{
        migrated: { fieldId: string }[];
        conflicts: { fieldId: string; setId: string; setName: string; name: string; reason: string }[];
      }>("POST", "/attributes/migrate-legacy");
      setMigrationResult(result);
      setMigrateConfirm(false);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["independent-attributes"] }),
        queryClient.invalidateQueries({ queryKey: ["attribute-sets"] }),
        queryClient.invalidateQueries({ queryKey: ["attribute-set"] }),
        queryClient.invalidateQueries({ queryKey: ["attribute-set-fields"] }),
        queryClient.invalidateQueries({ queryKey: ["products"] }),
      ]);
    } catch (err) {
      setAttrError(errorMessage(err));
      setMigrateConfirm(false);
    } finally {
      setMigrating(false);
    }
  }

  const attributes = attributesQuery.data?.items ?? [];
  const sets = setsQuery.data?.items ?? [];

  return (
    <>
      <DirectoryListLayout
        eyebrow={t("directory.attributesEyebrow")}
        title={tab === "sets" ? t("attributeSets.title") : t("attributes.title")}
        subtitle={t("directory.attributesSubtitle")}
        allTotal={tab === "sets" ? setsQuery.data?.total : attributesQuery.data?.total}
        tabs={[
          { id: "attributes", label: t("attributes.title"), icon: SlidersHorizontal, count: attributesQuery.data?.total },
          { id: "sets", label: t("attributeSets.title"), icon: Layers, count: setsQuery.data?.total },
        ]}
        activeTab={tab}
        onTabChange={setTab}
        statusLabel={t("directory.attributesStatus")}
        actions={
          isAdmin ? (
            tab === "sets" ? (
              <Button size="lg" onClick={() => setCreateSetOpen(true)}>
                <Plus />
                {t("attributeSets.createSetButton")}
              </Button>
            ) : (
              <>
                <Button size="lg" variant="outline" onClick={() => setMigrateConfirm(true)}>
                  {t("attributes.migrateLegacy")}
                </Button>
                <Button
                  size="lg"
                  onClick={() => {
                    setEditingAttr(null);
                    setNameEn("");
                    setNameFr("");
                    setDataType("text");
                    setUnit("");
                    setOptions([""]);
                    setAttrError(null);
                    setAttrDialogOpen(true);
                  }}
                >
                  <Plus />
                  {t("attributes.create")}
                </Button>
              </>
            )
          ) : null
        }
        searchLabel={tab === "sets" ? t("directory.attributeSetsSearchLabel") : t("attributes.searchLabel")}
        searchPlaceholder={tab === "sets" ? t("directory.attributeSetsSearchPlaceholder") : t("attributes.searchPlaceholder")}
        searchValue={list.searchInput}
        onSearchChange={list.setSearchInput}
        onSearchSubmit={list.submitSearch}
        onSearchClear={() => list.setSearch("")}
      >
        {tab === "attributes" ? (
          <>
            {!attrDialogOpen && (attrError || attributesQuery.error) ? (
              <div className="px-5 py-3">
                <ErrorAlert message={attrError ?? (attributesQuery.error ? errorMessage(attributesQuery.error) : null)} />
              </div>
            ) : null}
            <Table aria-label={t("attributes.title")}>
              <TableHeader className="bg-muted/30">
                <TableRow>
                  <TableHead className="py-3 pl-5 text-xs font-medium text-muted-foreground">{t("suppliers.name")}</TableHead>
                  <TableHead className="py-3 text-xs font-medium text-muted-foreground">{t("attributeSets.dataType")}</TableHead>
                  {isAdmin ? <TableHead className="py-3 pr-5 text-right text-xs font-medium text-muted-foreground"><span className="sr-only">{t("suppliers.actions")}</span></TableHead> : null}
                </TableRow>
              </TableHeader>
              <TableBody>
                {attributesQuery.data && attributes.length === 0 ? (
                  <TableEmptyRow colSpan={isAdmin ? 3 : 2} message={t(search ? "attributes.noResults" : "attributes.empty")} />
                ) : null}
                {attributes.map((attribute) => {
                  const displayName = localize(attribute.name);
                  const subtitleParts = [
                    attribute.name.fr !== attribute.name.en ? (displayName === attribute.name.en ? attribute.name.fr : attribute.name.en) : null,
                    attribute.unit ? `(${attribute.unit})` : null,
                  ].filter(Boolean);
                  return (
                    <TableRow key={attribute.id}>
                      <TableCell className="py-3.5 pl-5">
                        <div className="flex items-center gap-3">
                          <EntityMonogram name={displayName} seed={attribute.id} />
                          <div className="min-w-0">
                            <span className="block truncate font-medium text-foreground">{displayName}</span>
                            {subtitleParts.length > 0 ? (
                              <span className="block truncate text-xs text-muted-foreground">{subtitleParts.join(" · ")}</span>
                            ) : null}
                          </div>
                        </div>
                      </TableCell>
                      <TableCell className="py-3.5">
                        <Badge variant="secondary">
                          {t(`attributeSets.${{ text: "typeText", number: "typeNumberWhole", decimal: "typeDecimal", boolean: "typeBoolean", date: "typeDate", select: "typeSelect" }[attribute.dataType]}`)}
                        </Badge>
                      </TableCell>
                      {isAdmin ? (
                        <TableCell className="py-3.5 pr-5 text-right">
                          <div className="flex items-center justify-end gap-1">
                            <IconAction
                              label={t("attributes.edit")}
                              icon={Pencil}
                              onClick={() => {
                                setEditingAttr(attribute.id);
                                setNameEn(attribute.name.en);
                                setNameFr(attribute.name.fr);
                                setAttrError(null);
                                setAttrDialogOpen(true);
                              }}
                            />
                            <IconAction
                              label={t("attributes.remove")}
                              icon={Trash2}
                              destructive
                              onClick={() => setRemovingAttr({ id: attribute.id, name: displayName })}
                            />
                          </div>
                        </TableCell>
                      ) : null}
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
            {attributesQuery.data ? (
              <PaginationControls total={attributesQuery.data.total} pageSize={pageSize} page={page} onPageChange={list.setPage} />
            ) : null}
          </>
        ) : (
          <>
            {setsQuery.error ? (
              <div className="px-5 py-3">
                <ErrorAlert message={errorMessage(setsQuery.error)} />
              </div>
            ) : null}
            <Table aria-label="Attribute sets">
              <TableHeader className="bg-muted/30">
                <TableRow>
                  <TableHead className="py-3 pl-5 text-xs font-medium text-muted-foreground">{t("suppliers.name")}</TableHead>
                  <TableHead className="py-3 text-right text-xs font-medium text-muted-foreground">{t("attributeSets.fields")}</TableHead>
                  <TableHead className="py-3 text-right text-xs font-medium text-muted-foreground">{t("attributeSets.products")}</TableHead>
                  <TableHead className="hidden py-3 text-xs font-medium text-muted-foreground lg:table-cell">{t("directory.dateAdded")}</TableHead>
                  <TableHead className="py-3 pr-5 text-right text-xs font-medium text-muted-foreground"><span className="sr-only">{t("suppliers.actions")}</span></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {setsQuery.data && sets.length === 0 ? <TableEmptyRow colSpan={5} message="No attribute sets yet." /> : null}
                {sets.map((set) => {
                  const displayName = localize(set.name);
                  return (
                    <TableRow key={set.id}>
                      <TableCell className="py-3.5 pl-5">
                        <div className="flex items-center gap-3">
                          <EntityMonogram name={displayName} seed={set.id} />
                          <Link to={`/attribute-sets/${set.id}`} className="truncate font-medium text-foreground hover:underline">
                            {displayName}
                          </Link>
                        </div>
                      </TableCell>
                      <TableCell className="py-3.5 text-right">
                        <Badge variant="secondary">{set.fieldCount}</Badge>
                      </TableCell>
                      <TableCell className="py-3.5 text-right">
                        <Badge variant={set.productCount > 0 ? "info" : "secondary"}>{set.productCount}</Badge>
                      </TableCell>
                      <TableCell className="hidden py-3.5 text-sm text-muted-foreground tabular-nums lg:table-cell">
                        {formatDateShort(set.createdAt)}
                      </TableCell>
                      <TableCell className="py-3.5 pr-5 text-right">
                        <IconAction
                          label={isAdmin ? `Open builder for ${displayName}` : `View ${displayName}`}
                          icon={isAdmin ? Settings2 : Eye}
                          onClick={() => navigate(`/attribute-sets/${set.id}`)}
                        />
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
            {setsQuery.data ? (
              <PaginationControls total={setsQuery.data.total} pageSize={pageSize} page={page} onPageChange={list.setPage} />
            ) : null}
          </>
        )}
      </DirectoryListLayout>

      {createSetOpen ? (
        <CreateAttributeSetDialog
          onClose={() => setCreateSetOpen(false)}
          onCreated={(id) => {
            setCreateSetOpen(false);
            void queryClient.invalidateQueries({ queryKey: ["attribute-sets"] });
            navigate(`/attribute-sets/${id}`);
          }}
        />
      ) : null}

      {attrDialogOpen ? (
        <Dialog open onOpenChange={(value) => !value && setAttrDialogOpen(false)}>
          <DialogContent>
            <form onSubmit={submitAttribute} className="flex flex-col gap-4">
              <DialogHeader>
                <DialogTitle>{t(editingAttr ? "attributes.edit" : "attributes.create")}</DialogTitle>
                <DialogDescription>{t("attributes.createDescription")}</DialogDescription>
              </DialogHeader>
              <ErrorAlert message={attrError} />
              <FormField label={t("common.nameEnglish")} name="name.en" value={nameEn} onChange={setNameEn} required maxLength={100} />
              <FormField label={t("common.nameFrench")} name="name.fr" value={nameFr} onChange={setNameFr} maxLength={100} />
              {!editingAttr ? (
                <>
                  <SelectField
                    label={t("attributeSets.dataType")}
                    value={dataType}
                    onChange={(value) => {
                      if (value === "text" || value === "number" || value === "decimal" || value === "boolean" || value === "date" || value === "select") {
                        setDataType(value);
                      }
                    }}
                    options={[
                      { value: "text", label: t("attributeSets.typeText") },
                      { value: "number", label: t("attributeSets.typeNumberWhole") },
                      { value: "decimal", label: t("attributeSets.typeDecimal") },
                      { value: "boolean", label: t("attributeSets.typeBoolean") },
                      { value: "date", label: t("attributeSets.typeDate") },
                      { value: "select", label: t("attributeSets.typeSelect") },
                    ]}
                    required
                  />
                  <FormField label={t("attributeSets.unitOptional")} value={unit} onChange={setUnit} maxLength={20} />
                  {dataType === "select" ? (
                    <div className="flex flex-col gap-2">
                      {options.map((option, index) => (
                        <div key={index} className="flex items-end gap-2">
                          <div className="flex-1">
                            <FormField
                              label={t("attributeSets.optionLabel", { index: index + 1 })}
                              value={option}
                              maxLength={100}
                              onChange={(value) => setOptions((current) => current.map((item, i) => (i === index ? value : item)))}
                            />
                          </div>
                          <Button
                            type="button"
                            variant="outline"
                            aria-label={t("attributeSets.removeOption", { index: index + 1 })}
                            disabled={options.length === 1}
                            onClick={() => setOptions((current) => current.filter((_, i) => i !== index))}
                          >
                            <Trash2 />
                          </Button>
                        </div>
                      ))}
                      <Button
                        type="button"
                        variant="outline"
                        className="self-start"
                        disabled={options.length >= 100}
                        onClick={() => setOptions((current) => [...current, ""])}
                      >
                        {t("attributeSets.addOption")}
                      </Button>
                    </div>
                  ) : null}
                </>
              ) : null}
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setAttrDialogOpen(false)}>{t("common.cancel")}</Button>
                <Button type="submit" disabled={submittingAttr || !nameEn.trim()}>{t("common.save")}</Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      ) : null}

      <ConfirmDialog
        open={removingAttr !== null}
        title={t("attributes.removeTitle", { name: removingAttr?.name ?? "" })}
        description={t("attributes.removeDescription")}
        confirmLabel={t("attributes.remove")}
        onConfirm={() => void removeAttribute()}
        onCancel={() => setRemovingAttr(null)}
      />
      <ConfirmDialog
        open={migrateConfirm}
        title={t("attributes.migrateLegacy")}
        description={t("attributes.migrateDescription")}
        confirmLabel={t("attributes.migrateConfirm")}
        busy={migrating}
        onConfirm={() => void migrateLegacy()}
        onCancel={() => { if (!migrating) setMigrateConfirm(false); }}
      />
      {migrationResult ? (
        <Dialog open onOpenChange={(value) => !value && setMigrationResult(null)}>
          <DialogContent className="max-h-[90dvh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>{t("attributes.migrateResultTitle")}</DialogTitle>
              <DialogDescription>
                {t("attributes.migrateResult", {
                  migrated: migrationResult.migrated.length,
                  conflicts: migrationResult.conflicts.length,
                })}
              </DialogDescription>
            </DialogHeader>
            {migrationResult.conflicts.length ? (
              <ul className="space-y-2 text-sm">
                {migrationResult.conflicts.map((item) => (
                  <li key={item.fieldId}>
                    <Link className="underline" to={`/attribute-sets/${item.setId}`}>{item.setName}</Link> · {item.name}: {item.reason}
                  </li>
                ))}
              </ul>
            ) : null}
            <DialogFooter>
              <Button type="button" onClick={() => setMigrationResult(null)}>{t("common.close")}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  );
}

interface CreateAttributeSetDialogProps {
  onClose: () => void;
  onCreated: (id: string) => void;
}

function CreateAttributeSetDialog({ onClose, onCreated }: CreateAttributeSetDialogProps) {
  const { t } = useTranslation();
  const [nameEn, setNameEn] = useState("");
  const [nameFr, setNameFr] = useState("");
  const [nameFrEdited, setNameFrEdited] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [submitting, setSubmitting] = useState(false);

  function changeEnglishName(value: string) {
    setNameEn(value);
    if (!nameFrEdited) setNameFr(value);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const result = await apiRequest<{ attributeSet: AttributeSetDetail }>(
        "POST",
        "/attribute-sets",
        { name: { en: nameEn, fr: nameFr } },
      );
      onCreated(result.attributeSet.id);
    } catch (err) {
      setError(err instanceof ApiError ? err : new ApiError(500, "INTERNAL_ERROR", errorMessage(err)));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-6">
          <DialogHeader>
            <DialogTitle>{t("attributeSets.createSetTitle")}</DialogTitle>
            <DialogDescription>{t("attributeSets.createSetDescription")}</DialogDescription>
          </DialogHeader>
          <FieldGroup>
            {error && error.details.length === 0 ? <ErrorAlert message={error.message} /> : null}
            <FormField
              label={t("common.nameEnglish")}
              name="name.en"
              value={nameEn}
              onChange={changeEnglishName}
              required
              error={error?.fieldError("name.en")}
              maxLength={100}
            />
            <FormField
              label={t("common.nameFrench")}
              name="name.fr"
              value={nameFr}
              onChange={(value) => {
                setNameFr(value);
                setNameFrEdited(true);
              }}
              required
              error={error?.fieldError("name.fr")}
              maxLength={100}
            />
          </FieldGroup>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline">{t("common.cancel")}</Button>
            </DialogClose>
            <Button type="submit" disabled={submitting || !nameEn.trim() || !nameFr.trim()}>
              {submitting ? t("common.saving") : t("attributeSets.createSetButton")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function AttributeSetBuilderPage() {
  const { user } = useAuth();
  const { attributeSetId } = useParams<{ attributeSetId: string }>();
  const navigate = useNavigate();

  if (!attributeSetId) {
    return <Navigate to="/attribute-sets" replace />;
  }

  return (
    <AttributeSetBuilder
      attributeSetId={attributeSetId}
      isAdmin={user?.role === "admin"}
      onBack={() => navigate("/attribute-sets")}
      onDeleted={() => navigate("/attribute-sets", { replace: true })}
    />
  );
}
