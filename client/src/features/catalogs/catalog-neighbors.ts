import type { CatalogWithSupplier, Page } from "../../api/types";

export interface CatalogNeighbor {
  catalog: CatalogWithSupplier;
  search: string;
}

type CatalogPage = Page<CatalogWithSupplier>;
type FetchCatalogPage = (page: number, anchorId?: string) => Promise<CatalogPage>;

export function catalogNeighbors(
  current: CatalogPage | undefined,
  before: CatalogPage | null | undefined,
  after: CatalogPage | null | undefined,
  catalogId: string,
  locationSearch: string,
) {
  const items = current?.items ?? [];
  const index = items.findIndex((item) => item.id === catalogId);
  const page = current?.page ?? 1;

  function neighbor(catalog: CatalogWithSupplier | undefined, targetPage: number): CatalogNeighbor | null {
    if (!catalog) return null;
    const params = new URLSearchParams(locationSearch);
    if (targetPage > 1) params.set("page", String(targetPage));
    else params.delete("page");
    const query = params.toString();
    return { catalog, search: query ? `?${query}` : "" };
  }

  return {
    previous: index > 0
      ? neighbor(items[index - 1], page)
      : index === 0 ? neighbor(before?.items.at(-1), page - 1) : null,
    next: index !== -1 && index < items.length - 1
      ? neighbor(items[index + 1], page)
      : index !== -1 ? neighbor(after?.items[0], page + 1) : null,
    position: index === -1 || !current
      ? null
      : { current: (page - 1) * current.pageSize + index + 1, total: current.total },
    listed: items[index],
  };
}

export async function prepareCatalogNeighbors(
  fetchPage: FetchCatalogPage,
  requestedPage: number,
  catalogId: string,
  locationSearch: string,
  preserveSequence: boolean,
) {
  let current = await fetchPage(requestedPage);
  if (!current.items.some((item) => item.id === catalogId)) {
    current = await fetchPage(requestedPage, catalogId);
  }
  const index = current.items.findIndex((item) => item.id === catalogId);
  if (index === -1) return null;

  const lastPage = Math.max(1, Math.ceil(current.total / current.pageSize));
  if (preserveSequence) {
    // Load in bounded batches: a change on this page can shift every later page.
    for (let first = 1; first <= lastPage; first += 8) {
      const pages = Array.from({ length: Math.min(8, lastPage - first + 1) }, (_, offset) => first + offset);
      await Promise.all(pages.filter((page) => page !== current.page).map((page) => fetchPage(page)));
    }
  }
  const [before, after] = await Promise.all([
    preserveSequence && current.page > 1 ? fetchPage(current.page - 1) : null,
    current.page < lastPage && (preserveSequence || index === current.items.length - 1)
      ? fetchPage(current.page + 1)
      : null,
  ]);
  return catalogNeighbors(current, before, after, catalogId, locationSearch);
}
