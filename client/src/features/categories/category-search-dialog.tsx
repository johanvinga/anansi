import { useDeferredValue, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { BookOpen, Folder, FolderTree, SearchX } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  Command,
  CommandDialog,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { localize } from "../../api/translations";
import {
  categoryPathLabel,
  searchTaxonomy,
  secondaryTranslation,
  type TaxonomyIndex,
} from "./taxonomy-utils";

interface CategorySearchDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  index: TaxonomyIndex;
  onSelectCategory: (categoryId: string) => void;
}

export function CategorySearchDialog({
  open,
  onOpenChange,
  index,
  onSelectCategory,
}: CategorySearchDialogProps) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);

  const results = useMemo(() => searchTaxonomy(index, deferredQuery), [index, deferredQuery]);

  function handleOpenChange(nextOpen: boolean) {
    if (!nextOpen) setQuery("");
    onOpenChange(nextOpen);
  }

  function handleSelect(categoryId: string) {
    setQuery("");
    onOpenChange(false);
    onSelectCategory(categoryId);
  }

  return (
    <CommandDialog
      open={open}
      onOpenChange={handleOpenChange}
      title={t("categories.globalSearchTitle")}
      description={t("categories.globalSearchDescription")}
      className="sm:max-w-xl"
    >
      <Command shouldFilter={false}>
        <CommandInput
          placeholder={t("categories.globalSearchPlaceholder")}
          value={query}
          onValueChange={setQuery}
        />
        <CommandList className="max-h-96">
          {results.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 px-6 py-10 text-center">
              <div className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
                <SearchX className="size-5" aria-hidden="true" />
              </div>
              <p className="text-sm font-medium text-foreground">
                {t("categories.globalSearchNoResults")}
              </p>
              <p className="max-w-xs text-xs text-muted-foreground">
                {t("categories.globalSearchNoResultsHint")}
              </p>
            </div>
          ) : (
            <CommandGroup heading={t("categories.allCategories")}>
              {results.map((node) => {
                const { category } = node;
                const displayName = localize(category.name);
                const translation = secondaryTranslation(category);
                const fullPath = categoryPathLabel(category, " › ");
                const catalogCount = category.catalogCount ?? 0;

                return (
                  <CommandItem
                    key={category.id}
                    value={category.id}
                    onSelect={() => handleSelect(category.id)}
                    className="flex flex-col items-start gap-1.5 rounded-lg px-3 py-2.5"
                  >
                    <div className="flex w-full items-center justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-2">
                        <Folder className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                        <span className="truncate font-medium text-foreground">{displayName}</span>
                        {translation ? (
                          <span className="truncate text-xs text-muted-foreground">
                            ({translation})
                          </span>
                        ) : null}
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <Badge
                          variant="secondary"
                          className="gap-1 rounded px-1.5 py-0.5 text-[11px] font-normal tabular-nums"
                        >
                          <FolderTree className="size-3" aria-hidden="true" />
                          {t("categories.directChildrenCount", { count: node.directChildCount })}
                        </Badge>
                        <Badge
                          variant="outline"
                          className="gap-1 rounded px-1.5 py-0.5 text-[11px] font-normal tabular-nums"
                        >
                          <BookOpen className="size-3" aria-hidden="true" />
                          {t("categories.connectedCatalogsCount", { count: catalogCount })}
                        </Badge>
                      </div>
                    </div>
                    <span className="w-full truncate pl-6 text-xs text-muted-foreground">
                      {fullPath}
                    </span>
                  </CommandItem>
                );
              })}
            </CommandGroup>
          )}
        </CommandList>
      </Command>
    </CommandDialog>
  );
}
