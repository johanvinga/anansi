import { useQuery } from "@tanstack/react-query";
import { ApiError, apiRequest, errorMessage } from "../../api/client";
import { loadSettings } from "../../api/settings";
import type { Page, Supplier } from "../../api/types";

interface ProductFormData {
  currencies: string[];
  defaultCurrency: string | null;
  suppliers: Supplier[];
  error: ApiError | null;
}

function toApiError(error: unknown): ApiError {
  return new ApiError(500, "INTERNAL_ERROR", errorMessage(error));
}

export function useProductFormData(): ProductFormData {
  const settingsQuery = useQuery({ queryKey: ["settings"], queryFn: loadSettings });
  const suppliersQuery = useQuery({
    queryKey: ["suppliers", "picker", 100],
    queryFn: async () => (await apiRequest<Page<Supplier>>("GET", "/suppliers?pageSize=100")).items,
  });
  const queryError = settingsQuery.error ?? suppliersQuery.error;

  return {
    currencies: settingsQuery.data?.currencies ?? [],
    defaultCurrency: settingsQuery.data?.defaultCurrency ?? null,
    suppliers: suppliersQuery.data ?? [],
    error: queryError ? toApiError(queryError) : null,
  };
}
