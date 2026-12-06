import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Plus, Tag as TagIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { CATEGORIES_QUERY_KEY } from "../../api/categories";
import { apiRequest, errorMessage } from "../../api/client";
import { formatDateShort } from "../../api/format";
import { localize } from "../../api/translations";
import type { Page, Tag } from "../../api/types";
import { DirectoryListLayout } from "../../components/directory-list-layout";
import { EntityMonogram } from "../../components/entity-monogram";
import { ErrorAlert } from "../../components/error-alert";
import { FormField } from "../../components/form-field";
import { PaginationControls } from "../../components/pagination-controls";
import { TableEmptyRow } from "../../components/table-empty-row";
import { usePagedList, usePageClamp } from "../../lib/use-paged-list";

interface TagsPageProps {
  isAdmin: boolean;
}

export function TagsPage({ isAdmin }: TagsPageProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [creating, setCreating] = useState(false);
  const [nameEn, setNameEn] = useState("");
  const [nameFr, setNameFr] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const list = usePagedList();
  const { search, page, pageSize } = list;
  const tags = useQuery({
    queryKey: ["tags", "list", { page, pageSize, search }],
    queryFn: () => {
      const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
      if (search) params.set("q", search);
      return apiRequest<Page<Tag>>("GET", `/tags?${params.toString()}`);
    },
    placeholderData: keepPreviousData,
  });
  usePageClamp(list, tags.data?.total);

  async function createTag(event: FormEvent) {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await apiRequest("POST", "/tags", { name: { en: nameEn, fr: nameFr || nameEn } });
      setCreating(false);
      setNameEn("");
      setNameFr("");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["tags"] }),
        queryClient.invalidateQueries({ queryKey: CATEGORIES_QUERY_KEY }),
      ]);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <DirectoryListLayout
        eyebrow={t("directory.tagsEyebrow")}
        title={t("tags.title")}
        subtitle={t("directory.tagsSubtitle")}
        allTabLabel={t("directory.allTags")}
        allTabIcon={TagIcon}
        allTotal={tags.data?.total}
        statusLabel={t("directory.tagsStatus")}
        actions={
          isAdmin ? (
            <Button size="lg" onClick={() => setCreating(true)}>
              <Plus />
              {t("tags.create")}
            </Button>
          ) : null
        }
        searchLabel={t("directory.tagsSearchLabel")}
        searchPlaceholder={t("directory.tagsSearchPlaceholder")}
        searchValue={list.searchInput}
        onSearchChange={list.setSearchInput}
        onSearchSubmit={list.submitSearch}
        onSearchClear={() => list.setSearch("")}
      >
        {error || tags.error ? (
          <div className="px-5 py-3">
            <ErrorAlert message={error ?? (tags.error ? errorMessage(tags.error) : null)} />
          </div>
        ) : null}
        <Table aria-label={t("tags.title")}>
          <TableHeader className="bg-muted/30">
            <TableRow>
              <TableHead className="py-3 pl-5 text-xs font-medium text-muted-foreground">{t("tags.name")}</TableHead>
              <TableHead className="py-3 text-xs font-medium text-muted-foreground">{t("tags.status")}</TableHead>
              <TableHead className="hidden py-3 pr-5 text-right text-xs font-medium text-muted-foreground md:table-cell">{t("directory.dateAdded")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {tags.data && tags.data.items.length === 0 ? (
              <TableEmptyRow colSpan={3} message={t("directory.noTagsFound")} />
            ) : null}
            {tags.data?.items.map((tag) => {
              const displayName = localize(tag.name);
              const secondaryName = tag.name.fr !== tag.name.en ? (displayName === tag.name.en ? tag.name.fr : tag.name.en) : null;
              return (
                <TableRow key={tag.id}>
                  <TableCell className="py-3.5 pl-5">
                    <div className="flex items-center gap-3">
                      <EntityMonogram name={displayName} seed={tag.id} />
                      <div className="min-w-0">
                        <span className="block truncate font-medium text-foreground">{displayName}</span>
                        {secondaryName ? (
                          <span className="block truncate text-xs text-muted-foreground">{secondaryName}</span>
                        ) : null}
                      </div>
                    </div>
                  </TableCell>
                  <TableCell className="py-3.5">
                    <Badge variant={tag.isArchived ? "outline" : "secondary"}>
                      {tag.isArchived ? t("tags.archived") : t("tags.active")}
                    </Badge>
                  </TableCell>
                  <TableCell className="hidden py-3.5 pr-5 text-right text-sm text-muted-foreground tabular-nums md:table-cell">
                    {formatDateShort(tag.createdAt)}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
        {tags.data ? (
          <PaginationControls total={tags.data.total} pageSize={pageSize} page={page} onPageChange={list.setPage} />
        ) : null}
      </DirectoryListLayout>

      <Dialog open={creating} onOpenChange={setCreating}>
        <DialogContent>
          <form onSubmit={createTag} className="flex flex-col gap-4">
            <DialogHeader><DialogTitle>{t("tags.createTitle")}</DialogTitle></DialogHeader>
            <FormField label={t("tags.englishName")} value={nameEn} onChange={setNameEn} required maxLength={100} />
            <FormField label={t("tags.frenchName")} value={nameFr} onChange={setNameFr} required maxLength={100} />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCreating(false)}>{t("common.cancel")}</Button>
              <Button type="submit" disabled={submitting || !nameEn.trim() || !nameFr.trim()}>{t("common.save")}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
