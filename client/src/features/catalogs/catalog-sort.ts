export type CatalogSortBy = "name" | "supplier" | "createdAt";
export type CatalogSortOrder = "asc" | "desc";

export interface CatalogSort {
  sortBy: CatalogSortBy;
  sortOrder: CatalogSortOrder;
}

export function catalogSortFromParams(sortBy: string, sortOrder: string): CatalogSort {
  if (sortBy !== "name" && sortBy !== "supplier" && sortBy !== "createdAt") {
    return { sortBy: "createdAt", sortOrder: "desc" };
  }
  return {
    sortBy,
    sortOrder: sortOrder === "asc" || sortOrder === "desc" ? sortOrder : sortBy === "createdAt" ? "desc" : "asc",
  };
}

export function nextCatalogSort(current: CatalogSort, sortBy: CatalogSortBy): CatalogSort {
  return {
    sortBy,
    sortOrder: current.sortBy === sortBy
      ? current.sortOrder === "asc" ? "desc" : "asc"
      : sortBy === "createdAt" ? "desc" : "asc",
  };
}
