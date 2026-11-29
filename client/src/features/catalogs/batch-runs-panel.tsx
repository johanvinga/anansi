import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { apiRequest, errorMessage } from "../../api/client";
import type { CatalogBatchRun, CatalogBatchRunStatus, Page } from "../../api/types";
import { ErrorAlert } from "../../components/error-alert";
import { PaginationControls } from "../../components/pagination-controls";
import { TableEmptyRow } from "../../components/table-empty-row";
import { usePagedList, usePageClamp } from "../../lib/use-paged-list";

const ACTIVE_STATUSES: CatalogBatchRunStatus[] = ["pending", "processing"];

function statusVariant(status: CatalogBatchRunStatus): "secondary" | "destructive" {
  return status === "failed" ? "destructive" : "secondary";
}

/**
 * Admin monitoring panel for Gemini Batch populate runs, embedded on the catalogs page.
 * Runs can stay pending for hours (24h turnaround target), so it refreshes slowly.
 */
export function BatchRunsPanel() {
  const { t } = useTranslation();
  const list = usePagedList(false);
  const { page, pageSize } = list;
  const runsQuery = useQuery({
    queryKey: ["catalogs", "batch-runs", { page, pageSize }],
    queryFn: () => apiRequest<Page<CatalogBatchRun>>("GET", `/catalogs/batch-runs?page=${page}&pageSize=${pageSize}`),
    placeholderData: keepPreviousData,
    refetchInterval: (query) =>
      query.state.data?.items.some((run) => ACTIVE_STATUSES.includes(run.status)) ? 15_000 : false,
  });
  const result = runsQuery.data;
  usePageClamp(list, result?.total);

  return (
    <section aria-label={t("catalogs.batchRunsTitle")} className="border-b">
      <h2 className="px-4 py-3 text-sm font-medium">{t("catalogs.batchRunsTitle")}</h2>
      {runsQuery.error ? (
        <div className="px-4 pb-4">
          <ErrorAlert message={errorMessage(runsQuery.error)} />
        </div>
      ) : null}
      <Table aria-label={t("catalogs.batchRunsTitle")}>
        <TableHeader className="bg-muted/50">
          <TableRow>
            <TableHead className="pl-4">{t("catalogs.batchRunCreated")}</TableHead>
            <TableHead className="hidden md:table-cell">{t("catalogs.batchRunCreatedBy")}</TableHead>
            <TableHead>{t("catalogs.batchRunCatalogs")}</TableHead>
            <TableHead>{t("catalogs.batchRunProgress")}</TableHead>
            <TableHead className="pr-4">{t("catalogs.batchRunStatus")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {result && result.items.length === 0 ? (
            <TableEmptyRow colSpan={5} message={t("catalogs.noBatchRuns")} />
          ) : null}
          {result?.items.map((run) => (
            <TableRow key={run.id}>
              <TableCell className="pl-4">{new Date(run.createdAt).toLocaleString()}</TableCell>
              <TableCell className="hidden md:table-cell">{run.createdByEmail}</TableCell>
              <TableCell>{run.totalCatalogs}</TableCell>
              <TableCell>
                {t("catalogs.batchRunJobs", {
                  done: run.completedJobs,
                  failed: run.failedJobs,
                  total: run.totalJobs,
                })}
              </TableCell>
              <TableCell className="pr-4">
                <Badge variant={statusVariant(run.status)}>
                  {t(`catalogs.batchRunStatuses.${run.status}`)}
                </Badge>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {result ? (
        <PaginationControls total={result.total} pageSize={pageSize} page={page} onPageChange={list.setPage} />
      ) : null}
    </section>
  );
}
