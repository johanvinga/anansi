import { useQuery } from "@tanstack/react-query";
import { useLocation } from "react-router-dom";
import type { CatalogWithSupplier } from "../../api/types";
import type { PagedList } from "../../lib/use-paged-list";
import { catalogListKey, loadCatalogList } from "./catalog-list";

// Keeps the browsing order stable: pinning from the workspace must not reshuffle the neighbors.
const BROWSE_STALE_MS = 5 * 60 * 1000;
// Start loading the adjacent page this many catalogs before the edge of the current one.
const PREFETCH_DISTANCE = 3;

export interface CatalogNeighbor {
  catalog: CatalogWithSupplier;
  /** Workspace URL query string that keeps the list's search, filters and page size. */
  search: string;
}

/**
 * Finds the catalogs before and after `catalogId` in the catalogs list the workspace was opened
 * from (its search, filters and page live in the URL). Only the list endpoint is used, so
 * resolving or preloading neighbors never records catalog views in the audit log.
 */
export function useCatalogNeighbors(catalogId: string, list: PagedList) {
  const { search: locationSearch } = useLocation();
  const { page, pageSize, search } = list;
  const status = list.getFilter("status");
  const categoryIds = list.getFilters("tag");

  function filtersFor(targetPage: number) {
    return { page: targetPage, pageSize, search, status, categoryIds };
  }
  const queryOptions = (targetPage: number) => ({
    queryKey: catalogListKey(filtersFor(targetPage)),
    queryFn: () => loadCatalogList(filtersFor(targetPage)),
    staleTime: BROWSE_STALE_MS,
    refetchOnWindowFocus: false,
  });

  const current = useQuery(queryOptions(page));
  const items = current.data?.items ?? [];
  const total = current.data?.total ?? 0;
  const index = items.findIndex((item) => item.id === catalogId);
  const lastPage = Math.max(1, Math.ceil(total / pageSize));
  const previousPage = useQuery({
    ...queryOptions(page - 1),
    enabled: index !== -1 && index < PREFETCH_DISTANCE && page > 1,
  });
  const nextPage = useQuery({
    ...queryOptions(page + 1),
    enabled: index !== -1 && index >= items.length - PREFETCH_DISTANCE && page < lastPage,
  });

  function neighbor(catalog: CatalogWithSupplier | undefined, targetPage: number): CatalogNeighbor | null {
    if (!catalog) return null;
    const params = new URLSearchParams(locationSearch);
    if (targetPage > 1) params.set("page", String(targetPage));
    else params.delete("page");
    const query = params.toString();
    return { catalog, search: query ? `?${query}` : "" };
  }

  const previous =
    index > 0
      ? neighbor(items[index - 1], page)
      : index === 0
        ? neighbor(previousPage.data?.items.at(-1), page - 1)
        : null;
  const next =
    index !== -1 && index < items.length - 1
      ? neighbor(items[index + 1], page)
      : index !== -1
        ? neighbor(nextPage.data?.items[0], page + 1)
        : null;

  return {
    previous,
    next,
    position: index === -1 ? null : { current: (page - 1) * pageSize + index + 1, total },
    /** The catalog's list row, used to render the workspace before its own request returns. */
    listed: items[index] as CatalogWithSupplier | undefined,
  };
}
