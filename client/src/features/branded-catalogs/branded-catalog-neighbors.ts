import type { BrandedCatalog } from "../../api/types";

export function brandedCatalogNeighbors(
  items: BrandedCatalog[],
  id: string,
  search: string,
  pageSize: number,
) {
  const index = items.findIndex((item) => item.id === id);
  function neighbor(targetIndex: number) {
    const catalog = items[targetIndex];
    if (!catalog) return null;
    const params = new URLSearchParams(search);
    const page = Math.floor(targetIndex / pageSize) + 1;
    if (page > 1) params.set("page", String(page));
    else params.delete("page");
    const query = params.toString();
    return { catalog, search: query ? `?${query}` : "" };
  }
  return {
    previous: index < 0 ? null : neighbor(index - 1),
    next: index < 0 ? null : neighbor(index + 1),
    position: index < 0 ? null : { current: index + 1, total: items.length },
  };
}
