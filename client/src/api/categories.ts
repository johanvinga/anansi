import { queryOptions } from "@tanstack/react-query";
import { apiRequest } from "./client";
import type { Category } from "./types";

export const CATEGORIES_QUERY_KEY = ["categories"] as const;

export const categoriesQueryOptions = queryOptions({
  queryKey: CATEGORIES_QUERY_KEY,
  queryFn: async () => (await apiRequest<{ items: Category[] }>("GET", "/categories")).items,
  staleTime: Infinity,
  gcTime: Infinity,
  refetchOnWindowFocus: false,
  refetchOnReconnect: false,
});
