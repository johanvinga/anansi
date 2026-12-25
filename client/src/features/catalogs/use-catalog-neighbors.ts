import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import type { PagedList } from "../../lib/use-paged-list";
import { catalogListKey, loadCatalogList } from "./catalog-list";
import { catalogNeighbors, prepareCatalogNeighbors } from "./catalog-neighbors";
import { catalogSortFromParams } from "./catalog-sort";

// Start loading the adjacent page this many catalogs before the edge of the current one.
const PREFETCH_DISTANCE = 3;

/**
 * Finds the catalogs before and after `catalogId` in the catalogs list the workspace was opened
 * from (its search, filters and page live in the URL). Only the list endpoint is used, so
 * resolving or preloading neighbors never records catalog views in the audit log.
 */
export function useCatalogNeighbors(catalogId: string, list: PagedList, browseId: string) {
  const queryClient = useQueryClient();
  const location = useLocation();
  const navigate = useNavigate();
  const { search: locationSearch } = location;
  const { page, pageSize, search } = list;
  const status = list.getFilter("status");
  const categoryIds = list.getFilters("tag");
  const pinnedOnly = list.getFilter("pinned") === "true";
  const sort = catalogSortFromParams(list.getFilter("sortBy"), list.getFilter("sortOrder"));

  function filtersFor(targetPage: number) {
    return { page: targetPage, pageSize, search, status, categoryIds, pinnedOnly, ...sort };
  }
  const queryOptions = (targetPage: number, anchorId?: string) => ({
    queryKey: ["catalog-browse", browseId, ...catalogListKey(filtersFor(targetPage)), anchorId ?? null],
    queryFn: async () => {
      const result = await loadCatalogList(filtersFor(targetPage), anchorId);
      if (anchorId && result.items.some((item) => item.id === anchorId)) {
        queryClient.setQueryData(queryOptions(result.page).queryKey, result);
      }
      return result;
    },
    // Keep this workspace's browsing sequence stable when analysis or pinning changes the list.
    staleTime: Infinity,
    gcTime: Infinity,
    refetchOnWindowFocus: false,
  });

  const current = useQuery(queryOptions(page));
  const currentIndex = current.data?.items.findIndex((item) => item.id === catalogId) ?? -1;
  const anchored = useQuery({
    ...queryOptions(page, catalogId),
    enabled: current.isSuccess && currentIndex === -1,
  });
  const resolved = currentIndex !== -1 ? current.data : anchored.data;
  const items = resolved?.items ?? [];
  const total = resolved?.total ?? 0;
  const resolvedPage = resolved?.page ?? page;
  const index = items.findIndex((item) => item.id === catalogId);
  const lastPage = Math.max(1, Math.ceil(total / pageSize));
  useEffect(() => {
    if (index === -1 || resolvedPage === page) return;
    const params = new URLSearchParams(location.search);
    if (resolvedPage > 1) params.set("page", String(resolvedPage));
    else params.delete("page");
    const query = params.toString();
    navigate(
      { pathname: location.pathname, search: query ? `?${query}` : "", hash: location.hash },
      { replace: true, state: location.state },
    );
  }, [index, resolvedPage, page, location, navigate]);
  const previousPage = useQuery({
    ...queryOptions(resolvedPage - 1),
    enabled: index !== -1 && index < PREFETCH_DISTANCE && resolvedPage > 1,
  });
  const nextPage = useQuery({
    ...queryOptions(resolvedPage + 1),
    enabled: index !== -1 && index >= items.length - PREFETCH_DISTANCE && resolvedPage < lastPage,
  });

  async function prepare(forAnalysis = false) {
    return prepareCatalogNeighbors(
      (targetPage, anchorId) => queryClient.fetchQuery(queryOptions(targetPage, anchorId)),
      page,
      catalogId,
      locationSearch,
      forAnalysis,
    );
  }

  return {
    ...catalogNeighbors(resolved, previousPage.data, nextPage.data, catalogId, locationSearch),
    prepare,
    error: current.error ?? anchored.error ?? previousPage.error ?? nextPage.error,
  };
}
