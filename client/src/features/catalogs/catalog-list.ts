import { apiRequest } from "../../api/client";
import type { CatalogWithSupplier, Page } from "../../api/types";

export interface CatalogListFilters {
  page: number;
  pageSize: number;
  search: string;
  status: string;
  categoryIds: string[];
}

export function catalogListKey(filters: CatalogListFilters) {
  const { page, pageSize, search, categoryIds, status } = filters;
  return ["catalogs", "all", { page, pageSize, search, categoryIds, status }] as const;
}

export function loadCatalogList(filters: CatalogListFilters, anchorId?: string) {
  const params = new URLSearchParams({ page: String(filters.page), pageSize: String(filters.pageSize) });
  if (filters.search) params.set("q", filters.search);
  if (filters.status) params.set("status", filters.status);
  if (anchorId) params.set("anchorId", anchorId);
  for (const id of filters.categoryIds) params.append("tag", id);
  return apiRequest<Page<CatalogWithSupplier>>("GET", `/catalogs?${params.toString()}`);
}
