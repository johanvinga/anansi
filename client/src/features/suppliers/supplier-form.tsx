import { useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter } from "@/components/ui/card";
import { FieldGroup, FieldLegend, FieldSeparator, FieldSet } from "@/components/ui/field";
import { ApiError, apiRequest, errorMessage } from "../../api/client";
import type { Supplier } from "../../api/types";
import { ErrorAlert } from "../../components/error-alert";
import { FormField } from "../../components/form-field";
import { chipsFrom, type CategoryChip } from "./category-chips";

interface SupplierFormProps {
  supplier?: Supplier;
  initialName?: string;
  onSaved: (supplier: Supplier) => void;
  onCancel: () => void;
}

type AddressKey = "street" | "city" | "stateRegion" | "postalCode" | "country" | "website";

function useAddressFields(): { key: AddressKey; label: string }[] {
  const { t } = useTranslation();
  return [
    { key: "street", label: t("suppliers.street") },
    { key: "city", label: t("suppliers.city") },
    { key: "stateRegion", label: t("suppliers.stateRegion") },
    { key: "postalCode", label: t("suppliers.postalCode") },
    { key: "country", label: t("suppliers.country") },
  ];
}


/** Create or edit a supplier's name, address, and categories (FR-SUP-01, FR-SUP-04). */
export function SupplierForm({ supplier, initialName, onSaved, onCancel }: SupplierFormProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [name, setName] = useState(supplier?.name ?? initialName ?? "");
  const [productCodePrefix, setProductCodePrefix] = useState(supplier?.productCodePrefix ?? "");
  const [address, setAddress] = useState<Record<AddressKey, string>>({
    street: supplier?.street ?? "",
    city: supplier?.city ?? "",
    stateRegion: supplier?.stateRegion ?? "",
    postalCode: supplier?.postalCode ?? "",
    country: supplier?.country ?? "",
    website: supplier?.website ?? "",
  });
  const [categories] = useState<CategoryChip[]>(
    supplier ? chipsFrom(supplier.tags) : [],
  );
  const [error, setError] = useState<ApiError | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    const body = {
      name,
      ...address,
      productCodePrefix: productCodePrefix.trim() || null,
      tags: categories.flatMap((chip) => chip.id ? [chip.id] : []),
    };
    try {
      const result = supplier
        ? await apiRequest<{ supplier: Supplier }>("PUT", `/suppliers/${supplier.id}`, body)
        : await apiRequest<{ supplier: Supplier }>("POST", "/suppliers", body);
      await queryClient.invalidateQueries({ queryKey: ["suppliers"] });
      await queryClient.invalidateQueries({ queryKey: ["tags"] });
      onSaved(result.supplier);
    } catch (err) {
      setError(err instanceof ApiError ? err : new ApiError(500, "INTERNAL_ERROR", errorMessage(err)));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Card className="gap-6 py-6">
      <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-6">
        <CardContent className="px-6">
          <FieldGroup>
            {error && error.details.length === 0 ? <ErrorAlert message={error.message} /> : null}
            <FormField label={t("suppliers.name")} name="name" value={name} onChange={setName} required error={error?.fieldError("name")} />
            <div className="space-y-1">
              <FormField
                label={t("suppliers.productCodePrefix")}
                name="productCodePrefix"
                value={productCodePrefix}
                onChange={(value) => setProductCodePrefix(value.toUpperCase())}
                maxLength={32}
                error={error?.fieldError("productCodePrefix")}
              />
              <p className="text-sm text-muted-foreground">{t("suppliers.productCodePrefixHint")}</p>
            </div>
            <FieldSet>
              <FieldLegend>{t("suppliers.address")}</FieldLegend>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {useAddressFields().map((field) => (
                  <FormField
                    key={field.key}
                    label={field.label}
                    name={field.key}
                    value={address[field.key]}
                    onChange={(value) => setAddress({ ...address, [field.key]: value })}
                    error={error?.fieldError(field.key)}
                  />
                ))}
              </div>
            </FieldSet>
            <FieldSeparator />
            <FieldSet>
            </FieldSet>
          </FieldGroup>
        </CardContent>
        <CardFooter className="justify-end gap-2 border-t px-6 py-4">
          <Button type="button" variant="outline" size="lg" onClick={onCancel}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" size="lg" disabled={submitting}>
            {submitting ? t("common.saving") : supplier ? t("common.saveChanges") : t("suppliers.createSupplier")}
          </Button>
        </CardFooter>
      </form>
    </Card>
  );
}
