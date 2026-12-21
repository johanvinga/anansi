import { randomUUID } from "node:crypto";
import type { FastifyBaseLogger } from "fastify";
import type { Prisma } from "../generated/prisma/client.js";
import type { AppConfig } from "../config.js";
import type { Database } from "../db.js";
import { AppError, errors } from "../errors.js";
import type { AssetStorage } from "../lib/asset-storage.js";
import { hasPdfSignature, PDF_MIME_TYPE, sanitizeFileName } from "../lib/pdf.js";
import { readPrivateImage } from "../lib/read-private-image.js";
import { listResponse, optionalSkipTake, type PageRequest } from "../lib/pagination.js";
import { AuditAction, diffFields, recordAudit, type AuditRequestContext } from "./audit.service.js";
import {
  commitStagedImage,
  discardStagedImage,
  processQueuedStoredFile,
  queueStoredFileRemoval,
  stagePrivateFile,
} from "./stored-file-cleanup.js";
import type { BrandedCatalogQueue } from "./branded-catalog.queue.js";

const BYTES_PER_MB = 1024 * 1024;
const brandedCatalogSelect = {
  id: true,
  supplierId: true,
  sourceCatalogId: true,
  version: true,
  status: true,
  stage: true,
  progress: true,
  estimatedCost: true,
  costCap: true,
  actualCost: true,
  processingError: true,
  createdAt: true,
  startedAt: true,
  completedAt: true,
  pdfStorageKey: true,
  productsCsvStorageKey: true,
  productsCsvWithSkuStorageKey: true,
  reportStorageKey: true,
  supplier: { select: { name: true } },
  sourceCatalog: { select: { name: true, originalFileName: true } },
  _count: { select: { pages: true, products: true } },
} satisfies Prisma.BrandedCatalogSelect;

export interface BrandedCatalogDeps {
  db: Database;
  storage: AssetStorage;
  config: AppConfig;
  log: Pick<FastifyBaseLogger, "warn">;
  queue?: BrandedCatalogQueue;
}

export async function uploadBrandedCatalog(
  deps: BrandedCatalogDeps,
  request: AuditRequestContext,
  catalogId: string,
  supplierId: string | null,
  file: { buffer: Buffer; mimeType: string; originalFileName: string },
) {
  if (file.mimeType !== PDF_MIME_TYPE || !hasPdfSignature(file.buffer)) {
    throw new AppError(415, "UNSUPPORTED_MEDIA_TYPE", "Only PDF files can be uploaded.");
  }
  if (!request.actor.userId) throw new Error("Branded catalog upload requires an authenticated user.");

  const storageKey = `branded-catalogs/${randomUUID()}/${randomUUID()}.pdf`;
  await stagePrivateFile(deps.db, deps.storage, storageKey, file.buffer, PDF_MIME_TYPE);
  try {
    return await deps.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM catalogs WHERE id = ${catalogId}::uuid FOR UPDATE`;
      const catalog = await tx.catalog.findUnique({
        where: { id: catalogId },
        select: { id: true, supplierId: true },
      });
      if (!catalog) throw errors.notFound("Catalog");
      if (catalog.supplierId !== supplierId) {
        throw errors.conflict("The source catalog's supplier has changed. Refresh and try again.");
      }
      const latest = await tx.brandedCatalog.aggregate({
        where: { sourceCatalogId: catalogId },
        _max: { version: true },
      });
      const row = await tx.brandedCatalog.create({
        data: {
          supplierId,
          sourceCatalogId: catalogId,
          version: (latest._max.version ?? 0) + 1,
          status: "completed",
          stage: "completed",
          progress: 100,
          completedAt: new Date(),
          pdfStorageKey: storageKey,
          brandProfileSnapshot: {},
          createdById: request.actor.userId,
        },
        select: { id: true, version: true },
      });
      await commitStagedImage(tx, storageKey);
      await recordAudit(tx, request, {
        action: AuditAction.BRANDED_CATALOG_CREATE,
        outcome: "success",
        entityType: "BrandedCatalog",
        entityId: row.id,
        changes: diffFields({}, {
          supplierId,
          sourceCatalogId: catalogId,
          version: row.version,
          fileName: sanitizeFileName(file.originalFileName),
        }),
      });
      return row;
    });
  } catch (error) {
    await discardStagedImage(deps.db, storageKey);
    await processQueuedStoredFile(deps.db, deps.storage, storageKey, deps.log);
    throw error;
  }
}

export interface BrandedCatalogDto {
  id: string;
  supplierId: string | null;
  supplierName: string | null;
  sourceCatalogId: string;
  sourceCatalogName: string;
  version: number;
  status: string;
  stage: string;
  progress: number;
  estimatedCost: number | null;
  costCap: number | null;
  actualCost: number | null;
  processingError: string | null;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  outputs: { pdf: boolean; productsCsv: boolean; reportCsv: boolean };
  pageCount: number;
  productCount: number;
}

function toDto(row: Prisma.BrandedCatalogGetPayload<{ select: typeof brandedCatalogSelect }>): BrandedCatalogDto {
  return {
    id: row.id,
    supplierId: row.supplierId,
    supplierName: row.supplier?.name ?? null,
    sourceCatalogId: row.sourceCatalogId,
    sourceCatalogName: row.sourceCatalog.name,
    version: row.version,
    status: row.status,
    stage: row.stage,
    progress: row.progress,
    estimatedCost: row.estimatedCost === null ? null : Number(row.estimatedCost),
    costCap: row.costCap === null ? null : Number(row.costCap),
    actualCost: row.actualCost === null ? null : Number(row.actualCost),
    processingError: row.processingError,
    createdAt: row.createdAt.toISOString(),
    startedAt: row.startedAt?.toISOString() ?? null,
    completedAt: row.completedAt?.toISOString() ?? null,
    outputs: {
      pdf: row.pdfStorageKey !== null,
      productsCsv: row.productsCsvStorageKey !== null,
      reportCsv: row.reportStorageKey !== null,
    },
    pageCount: row._count.pages,
    productCount: row._count.products,
  };
}

export interface BrandedCatalogEstimate {
  catalogId: string;
  pageCount: number;
  estimatedCost: number | null;
  defaultCostCap: number | null;
  cloudProcessingEnabled: boolean;
  brandProfileConfigured: boolean;
  supplierAssigned: boolean;
  withinPageLimit: boolean;
}

async function estimateCatalog(
  deps: BrandedCatalogDeps,
  request: AuditRequestContext,
  catalogId: string,
): Promise<BrandedCatalogEstimate> {
  const catalog = await deps.db.catalog.findUnique({
    where: { id: catalogId },
    select: { id: true, supplierId: true, storageKey: true, sizeBytes: true },
  });
  if (!catalog) throw errors.notFound("Catalog");
  const brandProfile = await deps.db.brandProfile.findUnique({ where: { id: 1 }, select: { id: true } });
  const maxBytes = Math.floor(deps.config.brandedCatalogMaxMb * BYTES_PER_MB);
  if (Number(catalog.sizeBytes) > maxBytes) {
    throw new AppError(413, "PAYLOAD_TOO_LARGE", "The source catalog exceeds the branded-catalog size limit.");
  }

  let pageCount: number;
  try {
    const { readCatalogPdf, countCatalogPages } = await import("./catalog-gemini-extraction.js");
    const pdf = await readCatalogPdf(deps.storage, catalog.storageKey, maxBytes);
    pageCount = await countCatalogPages(pdf, deps.config.brandedCatalogMaxPages);
  } catch (error) {
    if (error instanceof Error && error.message.includes("configured limit")) {
      throw new AppError(422, "CATALOG_PAGE_LIMIT", error.message);
    }
    if (error instanceof Error && error.message.includes("size limit")) {
      throw new AppError(413, "PAYLOAD_TOO_LARGE", "The source catalog exceeds the branded-catalog size limit.");
    }
    throw new AppError(422, "INVALID_CATALOG_PDF", "The source catalog could not be read as a valid PDF.");
  }

  await recordAudit(deps.db, request, {
    action: AuditAction.BRANDED_CATALOG_VIEW,
    outcome: "success",
    entityType: "Catalog",
    entityId: catalogId,
  });

  const perPage = deps.config.brandedCatalogCostPerPageUsd;
  const estimatedCost = perPage === null ? null : Number((pageCount * perPage).toFixed(4));
  return {
    catalogId,
    pageCount,
    estimatedCost,
    defaultCostCap: deps.config.brandedCatalogMaxCostUsd,
    cloudProcessingEnabled: deps.config.brandedCatalogEnabled,
    brandProfileConfigured: brandProfile !== null,
    supplierAssigned: catalog.supplierId !== null,
    withinPageLimit: pageCount <= deps.config.brandedCatalogMaxPages,
  };
}

export async function estimateBrandedCatalog(
  deps: BrandedCatalogDeps,
  request: AuditRequestContext,
  catalogId: string,
): Promise<BrandedCatalogEstimate> {
  return estimateCatalog(deps, request, catalogId);
}

export async function startBrandedCatalog(
  deps: BrandedCatalogDeps,
  request: AuditRequestContext,
  catalogId: string,
  input: { confirmCloudProcessing: true; confirmRedistributionRights: true; costCapUsd?: number },
) {
  if (!deps.config.brandedCatalogEnabled) {
    throw new AppError(503, "FEATURE_DISABLED", "Branded catalog cloud processing is not enabled.");
  }
  if (!deps.queue) throw new AppError(503, "FEATURE_DISABLED", "Branded catalog processing is unavailable.");
  if (!request.actor.userId) throw new Error("Branded catalog conversion requires an authenticated user.");

  const estimate = await estimateCatalog(deps, request, catalogId);
  if (!estimate.supplierAssigned) throw errors.conflict("Assign this catalog to a supplier before conversion.");
  if (!estimate.brandProfileConfigured) throw errors.conflict("Configure the brand profile before conversion.");
  if (estimate.estimatedCost === null || estimate.defaultCostCap === null) {
    throw new AppError(503, "FEATURE_DISABLED", "Branded catalog cost estimates are not configured.");
  }

  const costCap = input.costCapUsd ?? estimate.defaultCostCap;
  if (estimate.estimatedCost > costCap) {
    throw new AppError(409, "COST_CAP_EXCEEDED", `The estimated cost of $${estimate.estimatedCost.toFixed(4)} exceeds the per-run cap of $${costCap.toFixed(4)}. Raise the cap to continue.`, [
      { field: "costCapUsd", message: `Estimated cost: $${estimate.estimatedCost.toFixed(4)}; current cap: $${costCap.toFixed(4)}.` },
    ]);
  }

  let stagedLogoKey: string | null = null;
  let created: { id: string; version: number };
  try {
    created = await deps.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM catalogs WHERE id = ${catalogId}::uuid FOR UPDATE`;
      const catalog = await tx.catalog.findUnique({
        where: { id: catalogId },
        select: { id: true, supplierId: true },
      });
      if (!catalog) throw errors.notFound("Catalog");
      if (!catalog.supplierId) throw errors.conflict("Assign this catalog to a supplier before conversion.");
      await tx.$queryRaw`SELECT id FROM brand_profiles WHERE id = 1 FOR UPDATE`;
      const profile = await tx.brandProfile.findUnique({ where: { id: 1 } });
      if (!profile) throw errors.conflict("Configure the brand profile before conversion.");

      if (profile.logoStorageKey && profile.logoMimeType && profile.logoSizeBytes !== null) {
        const logo = await readPrivateImage(deps.storage, profile.logoStorageKey, profile.logoSizeBytes);
        stagedLogoKey = `branded-catalogs/${randomUUID()}/${randomUUID()}.logo`;
        await stagePrivateFile(deps.db, deps.storage, stagedLogoKey, logo, profile.logoMimeType);
      }

      const latest = await tx.brandedCatalog.aggregate({
        where: { sourceCatalogId: catalogId },
        _max: { version: true },
      });
      const version = (latest._max.version ?? 0) + 1;
      const rowId = randomUUID();
      const row = await tx.brandedCatalog.create({
        data: {
          id: rowId,
          supplierId: catalog.supplierId,
          sourceCatalogId: catalog.id,
          version,
          status: "queued",
          stage: "queued",
          progress: 0,
          estimatedCost: estimate.estimatedCost,
          costCap,
          createdById: request.actor.userId,
          brandProfileSnapshot: {
            companyName: profile.companyName,
            legalName: profile.legalName,
            email: profile.email,
            phone: profile.phone,
            website: profile.website,
            street: profile.street,
            city: profile.city,
            stateRegion: profile.stateRegion,
            postalCode: profile.postalCode,
            country: profile.country,
            brandColors: profile.brandColors,
            brandFont: profile.brandFont,
            taxIdentifier: profile.taxIdentifier,
            businessRegistrationId: profile.businessRegistrationId,
            showRegistrationIds: profile.showRegistrationIds,
          },
          brandSnapshotLogoKey: stagedLogoKey,
        },
        select: { id: true, version: true },
      });
      if (stagedLogoKey) await commitStagedImage(tx, stagedLogoKey);
      await recordAudit(tx, request, {
        action: AuditAction.BRANDED_CATALOG_CREATE,
        outcome: "success",
        entityType: "BrandedCatalog",
        entityId: row.id,
        changes: diffFields({}, {
          sourceCatalogId: catalogId,
          supplierId: catalog.supplierId,
          version: row.version,
          estimatedCost: estimate.estimatedCost,
          costCap,
          brandCompanyName: profile.companyName,
          confirmCloudProcessing: input.confirmCloudProcessing,
          confirmRedistributionRights: input.confirmRedistributionRights,
        }),
      });
      return row;
    });
  } catch (error) {
    if (stagedLogoKey) await discardStagedImage(deps.db, stagedLogoKey);
    throw error;
  }

  try {
    await deps.queue.enqueue(created.id);
  } catch (error) {
    const processingError = "The conversion could not be added to the processing queue.";
    await deps.db.$transaction(async (tx) => {
      await tx.brandedCatalog.update({
        where: { id: created.id },
        data: { status: "failed", stage: "queued", processingError, completedAt: new Date() },
      });
      await recordAudit(tx, request, {
        action: AuditAction.BRANDED_CATALOG_UPDATE,
        outcome: "failure",
        entityType: "BrandedCatalog",
        entityId: created.id,
        changes: diffFields({ status: "queued" }, { status: "failed", processingError }),
      });
    });
    deps.log.warn({ errorType: error instanceof Error ? error.name : "Unknown" }, "Branded catalog queue submission failed");
    throw new AppError(503, "QUEUE_UNAVAILABLE", processingError);
  }

  return { id: created.id, version: created.version };
}

export async function listBrandedCatalogs(
  deps: BrandedCatalogDeps,
  request: AuditRequestContext,
  supplierId: string | undefined,
  pageRequest: PageRequest | null,
  sourceCatalogId?: string,
) {
  const where = { ...(supplierId ? { supplierId } : {}), ...(sourceCatalogId ? { sourceCatalogId } : {}) };
  const [total, rows] = await deps.db.$transaction([
    deps.db.brandedCatalog.count({ where }),
    deps.db.brandedCatalog.findMany({
      where,
      select: brandedCatalogSelect,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      ...optionalSkipTake(pageRequest),
    }),
  ]);
  await recordAudit(deps.db, request, {
    action: AuditAction.BRANDED_CATALOG_VIEW,
    outcome: "success",
    entityType: "BrandedCatalog",
  });
  return listResponse(rows.map(toDto), total, pageRequest);
}

export async function getBrandedCatalog(
  db: Database,
  request: AuditRequestContext,
  brandedCatalogId: string,
) {
  const row = await db.brandedCatalog.findUnique({
    where: { id: brandedCatalogId },
    select: {
      ...brandedCatalogSelect,
      sourceCatalog: { select: { id: true, name: true, originalFileName: true } },
    },
  });
  if (!row) throw errors.notFound("Branded catalog");
  await recordAudit(db, request, {
    action: AuditAction.BRANDED_CATALOG_VIEW,
    outcome: "success",
    entityType: "BrandedCatalog",
    entityId: brandedCatalogId,
  });
  return {
    ...toDto(row),
    sourceCatalog: {
      id: row.sourceCatalog.id,
      name: row.sourceCatalog.name,
      originalFileName: row.sourceCatalog.originalFileName,
    },
  };
}

export async function cancelBrandedCatalog(
  db: Database,
  request: AuditRequestContext,
  brandedCatalogId: string,
) {
  return db.$transaction(async (tx) => {
    const existing = await tx.brandedCatalog.findUnique({ where: { id: brandedCatalogId } });
    if (!existing) throw errors.notFound("Branded catalog");
    if (existing.status === "queued") {
      const row = await tx.brandedCatalog.update({
        where: { id: brandedCatalogId },
        data: { status: "cancelled", stage: "cancelled", completedAt: new Date() },
        select: { id: true, status: true, stage: true, progress: true },
      });
      await recordAudit(tx, request, {
        action: AuditAction.BRANDED_CATALOG_UPDATE,
        outcome: "success",
        entityType: "BrandedCatalog",
        entityId: brandedCatalogId,
        changes: diffFields({ status: existing.status }, { status: row.status }),
      });
      return row;
    }
    if (existing.status !== "processing") {
      throw errors.conflict("Only queued or processing conversions can be cancelled.");
    }
    const row = await tx.brandedCatalog.update({
      where: { id: brandedCatalogId },
      data: { cancelRequestedAt: new Date() },
      select: { id: true, status: true, stage: true, progress: true },
    });
    await recordAudit(tx, request, {
      action: AuditAction.BRANDED_CATALOG_UPDATE,
      outcome: "success",
      entityType: "BrandedCatalog",
      entityId: brandedCatalogId,
      changes: diffFields({ cancelRequestedAt: existing.cancelRequestedAt }, { cancelRequestedAt: new Date() }),
    });
    return row;
  });
}

export async function retryBrandedCatalog(
  deps: BrandedCatalogDeps,
  request: AuditRequestContext,
  brandedCatalogId: string,
) {
  if (!deps.queue) throw new AppError(503, "FEATURE_DISABLED", "Branded catalog processing is unavailable.");
  const row = await deps.db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM branded_catalogs WHERE id = ${brandedCatalogId}::uuid FOR UPDATE`;
    const existing = await tx.brandedCatalog.findUnique({ where: { id: brandedCatalogId } });
    if (!existing) throw errors.notFound("Branded catalog");
    if (existing.status !== "failed" && existing.status !== "partial") {
      throw errors.conflict("Only failed or partial conversions can be retried.");
    }
    const updated = await tx.brandedCatalog.update({
      where: { id: brandedCatalogId },
      data: {
        status: "queued",
        stage: "queued",
        processingError: null,
        cancelRequestedAt: null,
        completedAt: null,
      },
      select: { id: true, stage: true, status: true },
    });
    await recordAudit(tx, request, {
      action: AuditAction.BRANDED_CATALOG_UPDATE,
      outcome: "success",
      entityType: "BrandedCatalog",
      entityId: brandedCatalogId,
      changes: diffFields({ status: existing.status }, { status: updated.status }),
    });
    return updated;
  });
  try {
    await deps.queue.enqueue(brandedCatalogId);
  } catch (error) {
    await deps.db.brandedCatalog.update({
      where: { id: brandedCatalogId },
      data: { status: "failed", processingError: "The conversion could not be added to the processing queue.", completedAt: new Date() },
    });
    deps.log.warn({ errorType: error instanceof Error ? error.name : "Unknown" }, "Branded catalog retry queue submission failed");
    throw new AppError(503, "QUEUE_UNAVAILABLE", "The conversion could not be added to the processing queue.");
  }
  return row;
}

export async function deleteBrandedCatalog(
  deps: BrandedCatalogDeps,
  request: AuditRequestContext,
  brandedCatalogId: string,
) {
  const keys = await deps.db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM branded_catalogs WHERE id = ${brandedCatalogId}::uuid FOR UPDATE`;
    const existing = await tx.brandedCatalog.findUnique({ where: { id: brandedCatalogId } });
    if (!existing) throw errors.notFound("Branded catalog");
    if (existing.status === "queued" || existing.status === "processing") {
      throw errors.conflict("Cancel the active conversion before deleting this branded catalog version.");
    }
    const storageKeys = [
      existing.pdfStorageKey,
      existing.productsCsvStorageKey,
      existing.productsCsvWithSkuStorageKey,
      existing.reportStorageKey,
      existing.brandSnapshotLogoKey,
    ]
      .filter((key): key is string => key !== null);
    for (const key of storageKeys) await queueStoredFileRemoval(tx, key);
    await tx.brandedCatalog.delete({ where: { id: brandedCatalogId } });
    await recordAudit(tx, request, {
      action: AuditAction.BRANDED_CATALOG_DELETE,
      outcome: "success",
      entityType: "BrandedCatalog",
      entityId: brandedCatalogId,
      changes: diffFields(
        { status: existing.status, version: existing.version, outputs: storageKeys.length },
        { status: null, version: null, outputs: 0 },
      ),
    });
    return storageKeys;
  });

  const cleanupResults = await Promise.all(keys.map((key) => processQueuedStoredFile(
    deps.db,
    deps.storage,
    key,
    deps.log,
  )));
  return { cleanupPending: cleanupResults.some((success) => !success) };
}

export async function prepareBrandedCatalogOutput(
  deps: BrandedCatalogDeps,
  request: AuditRequestContext,
  brandedCatalogId: string,
  output: "pdf" | "productsCsv" | "reportCsv",
  access: "view" | "download" = "download",
  includeSupplierSku = false,
): Promise<{ fileName: string; mimeType: string; stream: NodeJS.ReadableStream }> {
  const row = await deps.db.brandedCatalog.findUnique({ where: { id: brandedCatalogId } });
  if (!row) throw errors.notFound("Branded catalog");
  const storageKey = output === "pdf" ? row.pdfStorageKey
    : output === "productsCsv"
      ? includeSupplierSku ? row.productsCsvWithSkuStorageKey : row.productsCsvStorageKey
      : row.reportStorageKey;
  if (!storageKey || !(await deps.storage.exists(storageKey))) throw errors.notFound("Branded catalog output");
  await recordAudit(deps.db, request, {
    action: access === "view" ? AuditAction.BRANDED_CATALOG_VIEW : AuditAction.BRANDED_CATALOG_DOWNLOAD,
    outcome: "success",
    entityType: "BrandedCatalog",
    entityId: brandedCatalogId,
  });
  return {
    fileName: output === "pdf" ? `product-catalog-v${row.version}.pdf`
      : output === "productsCsv" ? `products-v${row.version}${includeSupplierSku ? "-with-supplier-sku" : ""}.csv`
        : `processing-report-v${row.version}.csv`,
    mimeType: output === "pdf" ? "application/pdf" : "text/csv; charset=utf-8",
    stream: deps.storage.openRead(storageKey),
  };
}
