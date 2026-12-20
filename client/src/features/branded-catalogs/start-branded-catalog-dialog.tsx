import { useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import type { BrandedCatalogEstimate } from "../../api/types";
import { apiRequest, errorMessage } from "../../api/client";
import { CheckboxField } from "../../components/checkbox-field";
import { ErrorAlert } from "../../components/error-alert";

interface StartBrandedCatalogDialogProps {
  catalogId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onStarted: (id: string) => void;
}

function formatCost(value: number | null, locale: string): string {
  if (value === null) return "—";
  return new Intl.NumberFormat(locale, { style: "currency", currency: "USD", maximumFractionDigits: 4 }).format(value);
}

export function StartBrandedCatalogDialog({ catalogId, open, onOpenChange, onStarted }: StartBrandedCatalogDialogProps) {
  const { t, i18n } = useTranslation();
  const costCapId = useId();
  const [confirmCloud, setConfirmCloud] = useState(false);
  const [confirmRights, setConfirmRights] = useState(false);
  const [costCapOverride, setCostCapOverride] = useState("");
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const estimateQuery = useQuery({
    queryKey: ["branded-catalog-estimate", catalogId],
    queryFn: async () => (await apiRequest<{ estimate: BrandedCatalogEstimate }>(
      "GET",
      `/catalogs/${catalogId}/branded-catalogs/estimate`,
    )).estimate,
    enabled: open,
    staleTime: 0,
  });
  const estimate = estimateQuery.data;
  const effectiveCap = costCapOverride.trim() ? Number(costCapOverride) : estimate?.defaultCostCap ?? null;
  const exceedsCap = estimate?.estimatedCost !== null && estimate?.estimatedCost !== undefined
  && effectiveCap !== null && Number.isFinite(effectiveCap) && estimate.estimatedCost > effectiveCap;
  const ready = Boolean(
    estimate &&
    estimate.cloudProcessingEnabled &&
    estimate.brandProfileConfigured &&
    estimate.supplierAssigned &&
    estimate.estimatedCost !== null &&
    effectiveCap !== null &&
    Number.isFinite(effectiveCap) &&
    effectiveCap > 0 &&
    !exceedsCap &&
    confirmCloud &&
    confirmRights
  );

  async function start() {
    if (!ready) return;
    setStarting(true);
    setStartError(null);
    try {
      const body: {
        confirmCloudProcessing: true;
        confirmRedistributionRights: true;
        costCapUsd?: number;
      } = {
        confirmCloudProcessing: true,
        confirmRedistributionRights: true,
      };
      if (costCapOverride.trim()) body.costCapUsd = effectiveCap ?? undefined;
      const result = await apiRequest<{ brandedCatalog: { id: string } }>(
        "POST",
        `/catalogs/${catalogId}/branded-catalogs`,
        body,
      );
      onStarted(result.brandedCatalog.id);
      onOpenChange(false);
    } catch (error) {
      setStartError(errorMessage(error));
    } finally {
      setStarting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => {
      if (!nextOpen) {
        setConfirmCloud(false);
        setConfirmRights(false);
        setCostCapOverride("");
        setStartError(null);
      }
      onOpenChange(nextOpen);
    }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("brandedCatalogs.startTitle")}</DialogTitle>
          <DialogDescription>{t("brandedCatalogs.startDescription")}</DialogDescription>
        </DialogHeader>
        {estimateQuery.error ? <ErrorAlert message={errorMessage(estimateQuery.error)} /> : null}
        {startError ? <ErrorAlert message={startError} /> : null}
        {estimateQuery.isPending ? (
          <p role="status" className="text-sm text-muted-foreground">{t("common.loading")}</p>
        ) : estimate ? (
          <div className="flex flex-col gap-4">
            <dl className="grid grid-cols-2 gap-3 rounded-lg border bg-muted/20 p-4 text-sm">
              <dt className="text-muted-foreground">{t("brandedCatalogs.pages")}</dt>
              <dd className="text-right font-medium tabular-nums">{estimate.pageCount}</dd>
              <dt className="text-muted-foreground">{t("brandedCatalogs.estimatedCost")}</dt>
              <dd className="text-right font-medium tabular-nums">{formatCost(estimate.estimatedCost, i18n.language)}</dd>
              <dt className="text-muted-foreground">{t("brandedCatalogs.defaultCostCap")}</dt>
              <dd className="text-right font-medium tabular-nums">{formatCost(estimate.defaultCostCap, i18n.language)}</dd>
            </dl>
            {!estimate.cloudProcessingEnabled ? (
              <p className="text-sm text-muted-foreground">{t("brandedCatalogs.cloudDisabled")}</p>
            ) : null}
            {!estimate.brandProfileConfigured ? (
              <p className="text-sm text-destructive">{t("brandedCatalogs.brandProfileRequired")}</p>
            ) : null}
            {!estimate.supplierAssigned ? (
              <p className="text-sm text-destructive">{t("brandedCatalogs.supplierRequired")}</p>
            ) : null}
            {estimate.estimatedCost !== null && estimate.defaultCostCap !== null && estimate.estimatedCost > estimate.defaultCostCap ? (
              <Field>
                <FieldLabel htmlFor={costCapId}>{t("brandedCatalogs.raiseCostCap")}</FieldLabel>
                <Input
                  id={costCapId}
                  type="number"
                  min={estimate.estimatedCost}
                  step="0.0001"
                  value={costCapOverride || String(estimate.defaultCostCap)}
                  onChange={(event) => setCostCapOverride(event.target.value)}
                  disabled={!estimate.cloudProcessingEnabled}
                />
                <FieldDescription>{t("brandedCatalogs.raiseCostCapHelp")}</FieldDescription>
              </Field>
            ) : null}
            <div className="flex flex-col gap-3">
              <CheckboxField
                label={t("brandedCatalogs.confirmCloudProcessing")}
                checked={confirmCloud}
                onChange={setConfirmCloud}
                disabled={!estimate.cloudProcessingEnabled}
              />
              <CheckboxField
                label={t("brandedCatalogs.confirmRedistributionRights")}
                checked={confirmRights}
                onChange={setConfirmRights}
              />
            </div>
          </div>
        ) : null}
        <DialogFooter>
          <DialogClose asChild><Button type="button" variant="outline">{t("common.cancel")}</Button></DialogClose>
          <Button type="button" disabled={!ready || starting || estimateQuery.isPending} onClick={() => void start()}>
            {starting ? t("brandedCatalogs.starting") : t("brandedCatalogs.startConversion")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
