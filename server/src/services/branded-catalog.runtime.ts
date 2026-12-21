import { createHash, randomUUID } from "node:crypto";
import { Worker, type Job } from "bullmq";
import { Redis } from "ioredis";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { z } from "zod";
import type { FastifyBaseLogger } from "fastify";
import type { Prisma } from "../generated/prisma/client.js";
import type { AppConfig } from "../config.js";
import type { Database } from "../db.js";
import type { AssetStorage } from "../lib/asset-storage.js";
import { safeErrorDetails } from "../lib/safe-error-details.js";
import { nameKeyOf } from "../lib/text.js";
import { validateProductImage } from "../lib/product-image.js";
import { createRedisConnection } from "./catalog-extraction.queue.js";
import { createGeminiRequestLimiter, createLimitedGeminiFetch } from "./gemini-request-limiter.js";
import { AuditAction, diffFields, recordAudit, type AuditRequestContext } from "./audit.service.js";
import { assignProductCode } from "./product-code.service.js";
import {
  brandedPageAnalysisSchema,
  BrandedCatalogAnalysisError,
  createBrandedCatalogAnalyzer,
  type BrandedPageAnalysis,
  type BrandedPageAnalysisResult,
  type BrandedPageImage,
} from "./branded-catalog-analyzer.js";
import {
  generateBrandedCatalogOutputs,
  reportLowConfidenceProducts,
  type BrandedCatalogBrand,
  type BrandedCatalogProductSnapshot,
  type BrandedCatalogReportRow,
  type BrandedCatalogSupportPage,
} from "./branded-catalog-generation.js";
import { readCatalogPdf, countCatalogPages } from "./catalog-gemini-extraction.js";
import { syncSupplierTags } from "./tag.service.js";
import {
  commitStagedImage,
  discardStagedImage,
  queueStoredFileRemoval,
  stageImage,
  stagePrivateFile,
} from "./stored-file-cleanup.js";
import { BRANDED_CATALOG_QUEUE, createBrandedCatalogQueue, type BrandedCatalogQueue } from "./branded-catalog.queue.js";

const CONFIDENCE_THRESHOLD = 0.98;
const MAX_EXTRACTED_PRODUCTS = 5_000;
const MAX_RENDER_PIXELS = 12_000_000;
const brandSnapshotSchema = z.object({
  companyName: z.string().min(1).max(200),
  legalName: z.string().nullable(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  website: z.string().nullable(),
  street: z.string().nullable(),
  city: z.string().nullable(),
  stateRegion: z.string().nullable(),
  postalCode: z.string().nullable(),
  country: z.string().nullable(),
  brandColors: z.object({
    primary: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    secondary: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    accent: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  }).strict(),
  brandFont: z.string().nullable(),
  taxIdentifier: z.string().nullable(),
  businessRegistrationId: z.string().nullable(),
  showRegistrationIds: z.boolean(),
}).strict();

interface BrandedPayload {
  brandedCatalogId: string;
}

interface CropReference {
  pageNumber: number;
  imageIndex: number;
  png: Buffer;
}

interface CandidateProduct {
  key: string;
  nameEn: string;
  nameOriginal: string | null;
  manufacturer: string | null;
  model: string | null;
  supplierSku: string | null;
  descriptionEn: string | null;
  descriptionOriginal: string | null;
  sourceLanguage: string;
  categoryName: string | null;
  sourcePageNumbers: number[];
  sourceWidth: number;
  sourceHeight: number;
  specifications: BrandedCatalogProductSnapshot["specifications"];
  crops: CropReference[];
}

export interface BrandedCatalogRuntime {
  queue: BrandedCatalogQueue;
  close(): Promise<void>;
}

function actorContext(userId: string | null, email: string): AuditRequestContext {
  return {
    actor: { userId, email },
    requestId: randomUUID(),
    ipAddress: null,
  };
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : "Branded catalog processing failed.";
}

function safeAnalysisResult(value: Prisma.JsonValue | null): BrandedPageAnalysisResult | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const result = value as Record<string, unknown>;
  const analysis = brandedPageAnalysisSchema.safeParse(result.analysis);
  if (
    !analysis.success
    || typeof result.promptTokens !== "number"
    || typeof result.outputTokens !== "number"
    || typeof result.costUsd !== "number"
    || ![result.promptTokens, result.outputTokens, result.costUsd].every(Number.isFinite)
  ) return null;
  return {
    analysis: analysis.data,
    promptTokens: result.promptTokens,
    outputTokens: result.outputTokens,
    costUsd: result.costUsd,
  };
}

function reportRow(
  type: string,
  sourcePage: number | null,
  product: string | null,
  details: string,
): BrandedCatalogReportRow {
  return { type, sourcePage, product, details };
}

function candidateKey(product: BrandedPageAnalysis["products"][number]): string {
  return [
    product.nameEn,
    product.manufacturer ?? "",
    product.model ?? "",
  ].map((value) => nameKeyOf(value)).join("|");
}

function mergeCandidate(
  candidates: Map<string, CandidateProduct>,
  product: BrandedPageAnalysis["products"][number],
  page: BrandedPageImage,
  crops: CropReference[],
): void {
  const key = candidateKey(product);
  const previous = candidates.get(key);
  const specifications = product.specifications
    .filter((specification) => specification.confidence >= CONFIDENCE_THRESHOLD)
    .map((specification) => ({
      nameEn: specification.nameEn,
      nameOriginal: specification.nameOriginal,
      valueEn: specification.valueEn,
      valueOriginal: specification.valueOriginal,
      siValue: specification.siValue,
      siUnit: specification.siUnit,
    }));
  if (!previous) {
    candidates.set(key, {
      key,
      nameEn: product.nameEn,
      nameOriginal: product.nameOriginal,
      manufacturer: product.manufacturer,
      model: product.model,
      supplierSku: product.supplierSku,
      descriptionEn: product.descriptionEn,
      descriptionOriginal: product.descriptionOriginal,
      sourceLanguage: product.sourceLanguage,
      categoryName: product.categoryName,
      sourcePageNumbers: [page.pageNumber],
      sourceWidth: page.width,
      sourceHeight: page.height,
      specifications,
      crops,
    });
    return;
  }

  previous.sourcePageNumbers = [...new Set([...previous.sourcePageNumbers, page.pageNumber])].sort((a, b) => a - b);
  previous.specifications = [
    ...previous.specifications,
    ...specifications.filter((specification) => !previous.specifications.some(
      (existing) => nameKeyOf(existing.nameEn) === nameKeyOf(specification.nameEn),
    )),
  ];
  previous.crops.push(...crops);
  if (!previous.descriptionEn) previous.descriptionEn = product.descriptionEn;
  if (!previous.descriptionOriginal) previous.descriptionOriginal = product.descriptionOriginal;
  if (!previous.categoryName) previous.categoryName = product.categoryName;
  if (!previous.supplierSku) previous.supplierSku = product.supplierSku;
}

async function cropProductImages(
  page: BrandedPageImage,
  analysis: BrandedPageAnalysis,
  reportRows: BrandedCatalogReportRow[],
): Promise<Map<number, CropReference[]>> {
  const source = await loadImage(page.png);
  const result = new Map<number, CropReference[]>();
  let imageIndex = 0;
  for (let productIndex = 0; productIndex < analysis.products.length; productIndex++) {
    const product = analysis.products[productIndex]!;
    const crops: CropReference[] = [];
    for (const box of product.imageBoxes) {
      const currentIndex = imageIndex++;
      if (box.confidence < CONFIDENCE_THRESHOLD || box.supplierWatermark) {
        reportRows.push(reportRow(
          "image_excluded",
          page.pageNumber,
          product.nameEn,
          "The image crop was omitted because its confidence was below 98% or supplier branding could not be ruled out.",
        ));
        continue;
      }
      if (box.x + box.width > 1 || box.y + box.height > 1) {
        reportRows.push(reportRow("invalid_image_region", page.pageNumber, product.nameEn, "The image region exceeded the source page."));
        continue;
      }
      const x = Math.floor(box.x * source.width);
      const y = Math.floor(box.y * source.height);
      const width = Math.floor(box.width * source.width);
      const height = Math.floor(box.height * source.height);
      if (width < 24 || height < 24) {
        reportRows.push(reportRow("image_excluded", page.pageNumber, product.nameEn, "The image crop was too small to use."));
        continue;
      }
      const cropCanvas = createCanvas(width, height);
      try {
        cropCanvas.getContext("2d").drawImage(source, x, y, width, height, 0, 0, width, height);
        const png = cropCanvas.toBuffer("image/png");
        try {
          await validateProductImage(png, "image/png");
        } catch {
          reportRows.push(reportRow("image_excluded", page.pageNumber, product.nameEn, "The cropped image failed image validation or exceeded the storage limit."));
          continue;
        }
        crops.push({ pageNumber: page.pageNumber, imageIndex: currentIndex, png });
      } finally {
        cropCanvas.width = 0;
        cropCanvas.height = 0;
      }
    }
    result.set(productIndex, crops);
  }
  return result;
}

export function collectSupportPage(
  page: BrandedPageImage,
  result: BrandedPageAnalysisResult,
  reportRows: BrandedCatalogReportRow[],
): BrandedCatalogSupportPage[] {
  const analysis = result.analysis;
  if (analysis.supplierSpecific || analysis.classification === "supplier_specific") {
    reportRows.push(reportRow("supplier_specific_page", page.pageNumber, null, "Supplier-specific content was excluded."));
    return [];
  }
  if (
    (analysis.classification === "support" || analysis.classification === "product")
    && analysis.supportContentEn
  ) {
    return [{
      sourcePageNumber: page.pageNumber,
      width: page.width,
      height: page.height,
      english: analysis.supportContentEn,
      original: analysis.supportContentOriginal,
    }];
  }
  if (analysis.classification === "irrelevant") {
    reportRows.push(reportRow("page_excluded", page.pageNumber, null, "The page contained no product or reusable technical-support content."));
    return [];
  }
  return [];
}

async function updatePageProgress(
  db: Database,
  id: string,
  pageNumber: number,
  totalPages: number,
  result: BrandedPageAnalysisResult,
  context: AuditRequestContext,
): Promise<void> {
  await db.$transaction(async (tx) => {
    const current = await tx.brandedCatalog.findUnique({
      where: { id },
      select: { actualCost: true, costCap: true },
    });
    if (!current) throw new Error("Branded catalog disappeared during analysis.");
    const cost = Number((Number(current.actualCost ?? 0) + result.costUsd).toFixed(8));
    await tx.brandedCatalogPage.upsert({
      where: { brandedCatalogId_pageNumber: { brandedCatalogId: id, pageNumber } },
      create: {
        brandedCatalogId: id,
        pageNumber,
        status: "completed",
        result: result as unknown as Prisma.InputJsonValue,
      },
      update: {
        status: "completed",
        result: result as unknown as Prisma.InputJsonValue,
        processingError: null,
      },
    });
    const progress = Math.max(1, Math.min(75, Math.floor((pageNumber / totalPages) * 75)));
    await tx.brandedCatalog.update({
      where: { id },
      data: {
        actualCost: cost,
        progress,
        stage: "analyzing",
      },
    });
    await recordAudit(tx, context, {
      action: AuditAction.BRANDED_CATALOG_UPDATE,
      outcome: "success",
      entityType: "BrandedCatalog",
      entityId: id,
      changes: diffFields({}, {
        analyzedPage: pageNumber,
        promptTokens: result.promptTokens,
        outputTokens: result.outputTokens,
        actualCost: result.costUsd,
        progress,
      }),
    });
  });
}

async function shouldCancel(db: Database, id: string): Promise<boolean> {
  const row = await db.brandedCatalog.findUnique({
    where: { id },
    select: { cancelRequestedAt: true, status: true },
  });
  return !row || row.status === "cancelled" || row.cancelRequestedAt !== null;
}

async function findMatchingProduct(
  tx: Prisma.TransactionClient,
  supplierId: string,
  candidate: CandidateProduct,
): Promise<{ product: {
  id: string;
  productCode: string | null;
  nameEn: string;
  nameFr: string;
  productTypeEn: string | null;
  productTypeFr: string | null;
  descriptionEn: string | null;
  descriptionFr: string | null;
  supplierSku: string | null;
  sourceCatalogId: string | null;
  sourcePageNumbers: number[];
} | null; skuConflict: boolean }> {
  const identity = [candidate.manufacturer, candidate.model].filter(Boolean).join(" ").trim() || null;
  const select = {
    id: true,
    productCode: true,
    nameEn: true,
    nameFr: true,
    productTypeEn: true,
    productTypeFr: true,
    descriptionEn: true,
    descriptionFr: true,
    supplierSku: true,
    sourceCatalogId: true,
    sourcePageNumbers: true,
  } satisfies Prisma.ProductSelect;
  const bySku = candidate.supplierSku
    ? await tx.product.findFirst({
      where: { supplierId, skuKey: nameKeyOf(candidate.supplierSku) },
      select,
    })
    : null;
  const identityMatches = (product: { nameEn: string; productTypeEn: string | null }) => {
    const sameName = nameKeyOf(product.nameEn) === nameKeyOf(candidate.nameEn);
    const sameModel = Boolean(identity && product.productTypeEn && nameKeyOf(product.productTypeEn) === nameKeyOf(identity));
    const conflictingModel = Boolean(identity && product.productTypeEn && !sameModel);
    return !conflictingModel && (sameName || sameModel);
  };
  if (bySku && identityMatches(bySku)) return { product: bySku, skuConflict: false };

  const matches = await tx.product.findMany({
    where: {
      supplierId,
      nameEn: { equals: candidate.nameEn, mode: "insensitive" },
      productTypeEn: identity === null ? null : { equals: identity, mode: "insensitive" },
    },
    select,
    take: 2,
  });
  return {
    product: matches.length === 1 ? matches[0]! : null,
    skuConflict: bySku !== null,
  };
}

async function resolveCategoryTag(
  tx: Prisma.TransactionClient,
  name: string | null,
): Promise<{ id: string; nameEn: string } | null> {
  if (!name) return null;
  return tx.tag.findFirst({
    where: { nameKey: nameKeyOf(name), parentId: null, isArchived: false },
    select: { id: true, nameEn: true },
  });
}

async function ensureProduct(
  db: Database,
  brandedCatalogId: string,
  sourceCatalogId: string,
  supplierId: string,
  candidate: CandidateProduct,
  context: AuditRequestContext,
  reportRows: BrandedCatalogReportRow[],
): Promise<{ productId: string; productCode: string; supplierSku: string | null }> {
  return db.$transaction(async (tx) => {
    const category = await resolveCategoryTag(tx, candidate.categoryName);
    if (candidate.categoryName && !category) {
      reportRows.push(reportRow(
        "category_not_matched",
        candidate.sourcePageNumbers[0] ?? null,
        candidate.nameEn,
        `Category "${candidate.categoryName}" did not exactly match an existing category and was not assigned.`,
      ));
      candidate.categoryName = null;
    } else if (category) {
      candidate.categoryName = category.nameEn;
    }
    const candidateHash = createHash("sha256").update(candidate.key).digest("hex");
    const saved = await tx.brandedCatalogProduct.findUnique({
      where: { brandedCatalogId_candidateHash: { brandedCatalogId, candidateHash } },
      select: { id: true, productId: true, productCode: true },
    });
    let product = saved?.productId
      ? await tx.product.findUnique({
        where: { id: saved.productId },
        select: {
          id: true,
          productCode: true,
          nameEn: true,
          nameFr: true,
          productTypeEn: true,
          productTypeFr: true,
          descriptionEn: true,
          descriptionFr: true,
          supplierSku: true,
          sourceCatalogId: true,
          sourcePageNumbers: true,
        },
      })
      : null;

    if (!saved) {
      const match = await findMatchingProduct(tx, supplierId, candidate);
      product = match.product;
      if (match.skuConflict && candidate.supplierSku) {
        reportRows.push(reportRow(
          "supplier_sku_conflict",
          candidate.sourcePageNumbers[0] ?? null,
          candidate.nameEn,
          `Supplier SKU "${candidate.supplierSku}" is already assigned to a different product; it was not assigned to this product.`,
        ));
      }
      const identity = [candidate.manufacturer, candidate.model].filter(Boolean).join(" ").trim() || null;
      const specificationsDescription = candidate.specifications
        .map((specification) => `${specification.nameEn}: ${[specification.siValue, specification.siUnit].filter(Boolean).join(" ") || specification.valueEn}`)
        .join("\n");
      for (const specification of candidate.specifications) {
        reportRows.push(reportRow(
          "specification_preserved_in_description",
          candidate.sourcePageNumbers[0] ?? null,
          candidate.nameEn,
          `“${specification.nameEn}” was preserved in the product details; no confident attribute-field mapping was available.`,
        ));
      }
      const descriptionEn = [candidate.descriptionEn, specificationsDescription ? `Specifications:\n${specificationsDescription}` : null]
        .filter(Boolean).join("\n\n") || null;
      const frenchSourceText = /^fr(?:-|$)/i.test(candidate.sourceLanguage);
      const nameFr = frenchSourceText ? candidate.nameOriginal || candidate.nameEn : candidate.nameEn;
      const descriptionFr = frenchSourceText ? candidate.descriptionOriginal || descriptionEn : descriptionEn;
      if (!product) {
        const supplierSku = match.skuConflict ? null : candidate.supplierSku;
        const created = await tx.product.create({
          data: {
            supplierId,
            nameEn: candidate.nameEn,
            nameFr,
            productTypeEn: identity,
            productTypeFr: identity,
            descriptionEn,
            descriptionFr,
            supplierSku,
            skuKey: supplierSku ? nameKeyOf(supplierSku) : null,
            minQuantity: null,
            cost: null,
            currency: null,
            sourceCatalogId,
            sourcePageNumbers: candidate.sourcePageNumbers,
            tags: category ? { create: [{ tagId: category.id }] } : undefined,
          },
          select: { id: true },
        });
        product = await tx.product.findUniqueOrThrow({
          where: { id: created.id },
          select: {
            id: true,
            productCode: true,
            nameEn: true,
            nameFr: true,
            productTypeEn: true,
            productTypeFr: true,
            descriptionEn: true,
            descriptionFr: true,
            supplierSku: true,
            sourceCatalogId: true,
            sourcePageNumbers: true,
          },
        });
        await recordAudit(tx, context, {
          action: AuditAction.PRODUCT_CREATE,
          outcome: "success",
          entityType: "Product",
          entityId: product.id,
          changes: diffFields({}, {
            nameEn: candidate.nameEn,
            productTypeEn: identity,
            descriptionEn,
            supplierSku,
            supplierId,
            category: category?.nameEn ?? null,
            sourceCatalogId,
            sourcePageNumbers: candidate.sourcePageNumbers,
          }),
        });
      } else {
        const supplierSku = match.skuConflict ? product.supplierSku : candidate.supplierSku || product.supplierSku;
        const after = {
          nameEn: candidate.nameEn,
          nameFr: product.nameFr || nameFr,
          productTypeEn: identity,
          productTypeFr: product.productTypeFr || identity,
          descriptionEn,
          descriptionFr: frenchSourceText ? candidate.descriptionOriginal || product.descriptionFr || descriptionEn : product.descriptionFr || descriptionEn,
          supplierSku,
          sourceCatalogId,
          sourcePageNumbers: candidate.sourcePageNumbers,
        };
        const before = {
          nameEn: product.nameEn,
          nameFr: product.nameFr,
          productTypeEn: product.productTypeEn,
          productTypeFr: product.productTypeFr,
          descriptionEn: product.descriptionEn,
          descriptionFr: product.descriptionFr,
          supplierSku: product.supplierSku,
          sourceCatalogId: product.sourceCatalogId,
          sourcePageNumbers: product.sourcePageNumbers,
        };
        await tx.product.update({
          where: { id: product.id },
          data: {
            nameEn: after.nameEn,
            nameFr: after.nameFr,
            productTypeEn: after.productTypeEn,
            productTypeFr: after.productTypeFr,
            descriptionEn: after.descriptionEn,
            descriptionFr: after.descriptionFr,
            supplierSku: after.supplierSku,
            skuKey: after.supplierSku ? nameKeyOf(after.supplierSku) : null,
            sourceCatalogId: after.sourceCatalogId,
            sourcePageNumbers: after.sourcePageNumbers,
          },
        });
        const existingCategory = category
          ? await tx.productTag.findUnique({
            where: { productId_tagId: { productId: product.id, tagId: category.id } },
            select: { tagId: true },
          })
          : null;
        if (category) {
          await tx.productTag.upsert({
            where: { productId_tagId: { productId: product.id, tagId: category.id } },
            create: { productId: product.id, tagId: category.id },
            update: {},
          });
        }
        const changes = diffFields(before, after);
        const categoryChanges = category && !existingCategory
          ? { category: { before: null, after: category.nameEn } }
          : undefined;
        if (changes || categoryChanges) {
          await recordAudit(tx, context, {
            action: AuditAction.PRODUCT_UPDATE,
            outcome: "success",
            entityType: "Product",
            entityId: product.id,
            changes: { ...changes, ...categoryChanges },
          });
        }
      }
      if (category) await syncSupplierTags(tx, supplierId);
      const productCode = await assignProductCode(tx, context, product.id);
      const snapshot = {
        candidateKey: candidate.key,
        nameEn: candidate.nameEn,
        nameOriginal: candidate.nameOriginal,
        manufacturer: candidate.manufacturer,
        model: candidate.model,
        supplierSku: candidate.supplierSku,
        descriptionEn: candidate.descriptionEn,
        descriptionOriginal: candidate.descriptionOriginal,
        sourceLanguage: candidate.sourceLanguage,
        categoryName: candidate.categoryName,
        sourcePageNumbers: candidate.sourcePageNumbers,
        specifications: candidate.specifications,
      };
      await tx.brandedCatalogProduct.upsert({
        where: { brandedCatalogId_candidateHash: { brandedCatalogId, candidateHash } },
        create: {
          brandedCatalogId,
          candidateHash,
          productId: product.id,
          productCode,
          sourcePageNumbers: candidate.sourcePageNumbers,
          sourceLanguage: candidate.sourceLanguage,
          sourceText: snapshot,
        },
        update: {
          productId: product.id,
          sourcePageNumbers: candidate.sourcePageNumbers,
          sourceLanguage: candidate.sourceLanguage,
          sourceText: snapshot,
        },
      });
      await recordAudit(tx, context, {
        action: AuditAction.BRANDED_CATALOG_UPDATE,
        outcome: "success",
        entityType: "BrandedCatalog",
        entityId: brandedCatalogId,
        changes: diffFields({}, {
          productCode,
          productId: product.id,
          sourcePages: candidate.sourcePageNumbers,
        }),
      });
      return { productId: product.id, productCode, supplierSku: product.supplierSku };
    }

    const productCode = saved.productCode;
    if (!product) {
      return { productId: "", productCode, supplierSku: null };
    }
    const currentCode = await assignProductCode(tx, context, product.id);
    await tx.brandedCatalogProduct.update({
      where: { id: saved.id },
      data: { productCode: currentCode },
    });
    return { productId: product.id, productCode: currentCode, supplierSku: product.supplierSku };
  });
}

async function attachProductImage(
  db: Database,
  storage: AssetStorage,
  productId: string,
  catalogId: string,
  image: CropReference,
  context: AuditRequestContext,
): Promise<void> {
  const exists = await db.productImage.findFirst({
    where: {
      productId,
      sourceCatalogId: catalogId,
      sourcePageNumber: image.pageNumber,
      sourceImageIndex: image.imageIndex,
    },
    select: { id: true },
  });
  if (exists) return;
  const key = await stageImage(db, storage, image.png, "image/png");
  try {
    await db.$transaction(async (tx) => {
      const existing = await tx.productImage.findFirst({
        where: {
          productId,
          sourceCatalogId: catalogId,
          sourcePageNumber: image.pageNumber,
          sourceImageIndex: image.imageIndex,
        },
        select: { id: true },
      });
      if (existing) {
        await tx.storedFileCleanup.update({
          where: { storageKey: key },
          data: { availableAt: new Date() },
        });
        return;
      }
      const created = await tx.productImage.create({
        data: {
          productId,
          storageKey: key,
          mimeType: "image/png",
          sizeBytes: BigInt(image.png.length),
          sourceCatalogId: catalogId,
          sourcePageNumber: image.pageNumber,
          sourceImageIndex: image.imageIndex,
        },
        select: { id: true },
      });
      await commitStagedImage(tx, key);
      await recordAudit(tx, context, {
        action: AuditAction.PRODUCT_IMAGE_UPDATE,
        outcome: "success",
        entityType: "Product",
        entityId: productId,
        changes: diffFields({}, {
          imageId: created.id,
          sourceCatalogId: catalogId,
          sourcePageNumber: image.pageNumber,
          sourceImageIndex: image.imageIndex,
        }),
      });
    });
  } catch (error) {
    await discardStagedImage(db, key);
    throw error;
  }
}

async function buildProductSnapshot(
  db: Database,
  storage: AssetStorage,
  brandedCatalogId: string,
  catalogId: string,
  supplierId: string,
  supplierName: string,
  catalogName: string,
  candidate: CandidateProduct,
  context: AuditRequestContext,
  reportRows: BrandedCatalogReportRow[],
): Promise<BrandedCatalogProductSnapshot> {
  const product = await ensureProduct(
    db,
    brandedCatalogId,
    catalogId,
    supplierId,
    candidate,
    context,
    reportRows,
  );
  const productId = product.productId || null;
  for (const image of candidate.crops) {
    if (productId) {
      try {
        await attachProductImage(db, storage, productId, catalogId, image, context);
      } catch {
        reportRows.push(reportRow(
          "image_save_failed",
          image.pageNumber,
          candidate.nameEn,
          "A safe product image could not be saved to private storage.",
        ));
      }
    }
  }
  return {
    productId: product.productId || candidate.key,
    productCode: product.productCode,
    supplierSku: candidate.supplierSku || product.supplierSku,
    supplierName,
    sourceCatalogName: catalogName,
    nameEn: candidate.nameEn,
    nameOriginal: candidate.nameOriginal,
    manufacturer: candidate.manufacturer,
    model: candidate.model,
    descriptionEn: candidate.descriptionEn,
    descriptionOriginal: candidate.descriptionOriginal,
    sourceLanguage: candidate.sourceLanguage,
    categoryName: candidate.categoryName,
    sourcePageNumbers: candidate.sourcePageNumbers,
    generatedPageNumbers: [],
    sourceWidth: candidate.sourceWidth,
    sourceHeight: candidate.sourceHeight,
    specifications: candidate.specifications,
    images: candidate.crops.map((image) => image.png),
  };
}

async function loadBrand(
  storage: AssetStorage,
  row: {
    brandProfileSnapshot: Prisma.JsonValue;
    brandSnapshotLogoKey: string | null;
  },
): Promise<BrandedCatalogBrand> {
  const snapshot = brandSnapshotSchema.safeParse(row.brandProfileSnapshot);
  if (!snapshot.success) throw new Error("The saved brand profile snapshot is invalid.");
  let logo: Buffer | null = null;
  if (row.brandSnapshotLogoKey) {
    const file = await storage.exists(row.brandSnapshotLogoKey);
    if (!file) throw new Error("The saved brand logo is unavailable.");
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of storage.openRead(row.brandSnapshotLogoKey)) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += buffer.length;
      if (size > 5 * 1024 * 1024) throw new Error("The saved brand logo exceeds the size limit.");
      chunks.push(buffer);
    }
    logo = Buffer.concat(chunks, size);
  }
  return { ...snapshot.data, brandColors: snapshot.data.brandColors, logo };
}

async function publishOutputs(
  db: Database,
  storage: AssetStorage,
  id: string,
  context: AuditRequestContext,
  outputs: Awaited<ReturnType<typeof generateBrandedCatalogOutputs>>,
  actualCost: number,
  finalStatus: "completed" | "partial" | "failed" | "cancelled",
  processingError: string | null = null,
): Promise<void> {
  const keyPrefix = `branded-catalogs/${randomUUID()}`;
  const keys = {
    pdf: `${keyPrefix}/${randomUUID()}.pdf`,
    csv: `${keyPrefix}/${randomUUID()}.products.csv`,
    csvWithSku: `${keyPrefix}/${randomUUID()}.products-with-sku.csv`,
    report: `${keyPrefix}/${randomUUID()}.report.csv`,
  };
  const staged: string[] = [];
  try {
    for (const [key, buffer, mimeType] of [
      [keys.pdf, outputs.pdf, "application/pdf"],
      [keys.csv, outputs.productsCsv, "text/csv"],
      [keys.csvWithSku, outputs.productsCsvWithSku, "text/csv"],
      [keys.report, outputs.reportCsv, "text/csv"],
    ] as const) {
      await stagePrivateFile(db, storage, key, buffer, mimeType);
      staged.push(key);
    }

    await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM branded_catalogs WHERE id = ${id}::uuid FOR UPDATE`;
      const existing = await tx.brandedCatalog.findUniqueOrThrow({
        where: { id },
        select: {
          status: true,
          progress: true,
          cancelRequestedAt: true,
          pdfStorageKey: true,
          productsCsvStorageKey: true,
          productsCsvWithSkuStorageKey: true,
          reportStorageKey: true,
        },
      });
      if (finalStatus !== "cancelled" && (existing.status === "cancelled" || existing.cancelRequestedAt)) {
        throw new Error("CANCEL_REQUESTED");
      }
      for (const key of [
        existing.pdfStorageKey,
        existing.productsCsvStorageKey,
        existing.productsCsvWithSkuStorageKey,
        existing.reportStorageKey,
      ]) {
        if (key) await queueStoredFileRemoval(tx, key);
      }
      await tx.brandedCatalog.update({
        where: { id },
        data: {
          status: finalStatus,
          stage: finalStatus,
          progress: finalStatus === "completed" || finalStatus === "partial" ? 100 : existing.progress,
          actualCost,
          processingError,
          pdfStorageKey: keys.pdf,
          productsCsvStorageKey: keys.csv,
          productsCsvWithSkuStorageKey: keys.csvWithSku,
          reportStorageKey: keys.report,
          completedAt: new Date(),
        },
      });
      for (const product of outputs.products) {
        await tx.brandedCatalogProduct.updateMany({
          where: { brandedCatalogId: id, productCode: product.productCode },
          data: { generatedPageNumbers: product.generatedPageNumbers },
        });
      }
      for (const key of staged) await commitStagedImage(tx, key);
      await recordAudit(tx, context, {
        action: AuditAction.BRANDED_CATALOG_UPDATE,
        outcome: finalStatus === "failed" ? "failure" : "success",
        entityType: "BrandedCatalog",
        entityId: id,
        changes: diffFields(
          { status: existing.status, outputs: 0 },
          { status: finalStatus, outputs: 4, actualCost },
        ),
      });
    });
  } catch (error) {
    for (const key of staged) await discardStagedImage(db, key);
    throw error;
  }
}

async function setTerminalStatus(
  db: Database,
  id: string,
  status: "failed" | "partial" | "cancelled",
  message: string | null,
  context: AuditRequestContext,
): Promise<void> {
  await db.$transaction(async (tx) => {
    const existing = await tx.brandedCatalog.findUnique({ where: { id }, select: { status: true, progress: true } });
    if (!existing) return;
    if (existing.status === "completed" || existing.status === "cancelled") return;
    const pageCount = await tx.brandedCatalogProduct.count({ where: { brandedCatalogId: id } });
    const finalStatus = pageCount > 0 && status === "failed" ? "partial" : status;
    await tx.brandedCatalog.update({
      where: { id },
      data: {
        status: finalStatus,
        stage: finalStatus,
        processingError: message,
        completedAt: new Date(),
      },
    });
    await recordAudit(tx, context, {
      action: AuditAction.BRANDED_CATALOG_UPDATE,
      outcome: finalStatus === "failed" ? "failure" : "success",
      entityType: "BrandedCatalog",
      entityId: id,
      changes: diffFields({ status: existing.status }, { status: finalStatus, processingError: message }),
    });
  });
}

async function processBrandedCatalog(
  id: string,
  db: Database,
  storage: AssetStorage,
  config: AppConfig,
  analyzer: ReturnType<typeof createBrandedCatalogAnalyzer>,
  log: FastifyBaseLogger,
): Promise<void> {
  const row = await db.brandedCatalog.findUnique({
    where: { id },
    include: {
      sourceCatalog: { select: { storageKey: true, sizeBytes: true, name: true } },
      createdBy: { select: { id: true, email: true } },
      supplier: { select: { name: true } },
    },
  });
  if (!row || row.status === "cancelled" || row.status === "completed") return;
  const context = actorContext(row.createdBy?.id ?? null, row.createdBy?.email ?? "system");
  if (!row.supplierId || !row.supplier) {
    await setTerminalStatus(db, id, "failed", "A supplier is required for legacy conversion.", context);
    return;
  }
  if (!config.brandedCatalogEnabled) {
    await setTerminalStatus(db, id, "failed", "Cloud catalog processing is disabled.", context);
    return;
  }

  await db.$transaction(async (tx) => {
    await tx.brandedCatalog.update({
      where: { id },
      data: { status: "processing", stage: "rendering", startedAt: row.startedAt ?? new Date(), processingError: null },
    });
    await recordAudit(tx, context, {
      action: AuditAction.BRANDED_CATALOG_UPDATE,
      outcome: "success",
      entityType: "BrandedCatalog",
      entityId: id,
      changes: diffFields({ status: row.status }, { status: "processing", stage: "rendering" }),
    });
  });

  const maxBytes = Math.floor(config.brandedCatalogMaxMb * 1024 * 1024);
  let totalCost = Number(row.actualCost ?? 0);
  const reportRows: BrandedCatalogReportRow[] = [];
  const candidateMap = new Map<string, CandidateProduct>();
  const supportPages: BrandedCatalogSupportPage[] = [];
  const products: BrandedCatalogProductSnapshot[] = [];
  let failedProductCount = 0;
  let failedPageNumber: number | null = null;
  try {
    const pdfBuffer = await readCatalogPdf(storage, row.sourceCatalog.storageKey, maxBytes);
    const totalPages = await countCatalogPages(pdfBuffer, config.brandedCatalogMaxPages);
    const savedPages = await db.brandedCatalogPage.findMany({
      where: { brandedCatalogId: id, status: "completed" },
      select: { pageNumber: true, result: true },
    });
    const savedByPage = new Map(savedPages.map((page) => [page.pageNumber, safeAnalysisResult(page.result)]));
    let ignoredCandidateCount = 0;
    const pdfTask = getDocument({ data: new Uint8Array(pdfBuffer), useSystemFonts: true });
    const pdf = await pdfTask.promise;
    try {
      for (let pageNumber = 1; pageNumber <= totalPages; pageNumber++) {
        if (await shouldCancel(db, id)) {
          failedPageNumber = pageNumber;
          throw new Error("CANCEL_REQUESTED");
        }
        failedPageNumber = pageNumber;
        const pdfPage = await pdf.getPage(pageNumber);
        let page: BrandedPageImage;
        try {
          const baseViewport = pdfPage.getViewport({ scale: 1 });
          const scale = Math.min(2, Math.sqrt(MAX_RENDER_PIXELS / (baseViewport.width * baseViewport.height)));
          const viewport = pdfPage.getViewport({ scale });
          const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
          try {
            await pdfPage.render({
              canvas: canvas as never,
              canvasContext: canvas.getContext("2d") as never,
              viewport,
            }).promise;
            const content = await pdfPage.getTextContent();
            page = {
              pageNumber,
              width: baseViewport.width,
              height: baseViewport.height,
              text: content.items.map((item) => "str" in item ? item.str : "").join(" ").replace(/\s+/g, " ").trim().slice(0, 12_000),
              png: canvas.toBuffer("image/png"),
            };
          } finally {
            canvas.width = 0;
            canvas.height = 0;
          }
        } finally {
          pdfPage.cleanup();
        }

        let result = savedByPage.get(pageNumber) ?? null;
        if (!result) {
          const cap = Number(row.costCap ?? 0);
          if (totalCost + config.brandedCatalogCostPerPageUsd! > cap) {
            throw new Error("COST_CAP_BEFORE_PAGE");
          }
          await db.brandedCatalogPage.upsert({
            where: { brandedCatalogId_pageNumber: { brandedCatalogId: id, pageNumber } },
            create: { brandedCatalogId: id, pageNumber, status: "processing" },
            update: { status: "processing", processingError: null },
          });
          try {
            result = await analyzer(page);
          } catch (error) {
            const failedUsage = error instanceof BrandedCatalogAnalysisError ? error.usage : undefined;
            await db.$transaction(async (tx) => {
              await tx.brandedCatalogPage.update({
                where: { brandedCatalogId_pageNumber: { brandedCatalogId: id, pageNumber } },
                data: { status: "failed", processingError: "Page analysis failed." },
              });
              if (failedUsage) {
                const current = await tx.brandedCatalog.findUnique({
                  where: { id },
                  select: { actualCost: true },
                });
                if (!current) throw new Error("Branded catalog disappeared during analysis.");
                totalCost = Number((Number(current.actualCost ?? 0) + failedUsage.costUsd).toFixed(8));
                await tx.brandedCatalog.update({
                  where: { id },
                  data: { actualCost: totalCost },
                });
              }
              await recordAudit(tx, context, {
                action: AuditAction.BRANDED_CATALOG_UPDATE,
                outcome: "failure",
                entityType: "BrandedCatalog",
                entityId: id,
                changes: diffFields({}, {
                  failedPage: pageNumber,
                  ...(failedUsage ? {
                    promptTokens: failedUsage.promptTokens,
                    outputTokens: failedUsage.outputTokens,
                    actualCost: failedUsage.costUsd,
                  } : { costAccounting: "unknown" }),
                }),
              });
            });
            if (!failedUsage) {
              reportRows.push(reportRow(
                "cost_accounting_incomplete",
                pageNumber,
                null,
                "Usage for the failed page was unavailable, so its provider cost could not be included in the recorded total.",
              ));
            }
            log.warn(
              {
                brandedCatalogId: id,
                pageNumber,
                ...(error instanceof BrandedCatalogAnalysisError ? { analysisStage: error.stage } : {}),
                ...(error instanceof BrandedCatalogAnalysisError && error.finishReason ? { finishReason: error.finishReason } : {}),
                costAccounting: failedUsage ? "tracked" : "unknown",
                ...safeErrorDetails(error),
              },
              "Branded catalog page analysis failed",
            );
            throw new Error(`Page ${pageNumber} analysis failed.`);
          }
          totalCost = Number((totalCost + result.costUsd).toFixed(8));
          await updatePageProgress(db, id, pageNumber, totalPages, result, context);
          if (totalCost > cap) {
            throw new Error("COST_CAP_ACTUAL");
          }
        }
        failedPageNumber = null;
        const analysis = result.analysis;
        if (analysis.classification !== "product" || analysis.supplierSpecific) {
          supportPages.push(...collectSupportPage(page, result, reportRows));
          continue;
        }
        reportRows.push(...reportLowConfidenceProducts(pageNumber, analysis.products));
        const highConfidenceProducts = analysis.products
          .filter((product) => product.confidence >= CONFIDENCE_THRESHOLD)
          .map((product) => {
            const isChinese = /^zh(?:-|$)/i.test(product.sourceLanguage);
            const isEnglish = /^en(?:-|$)/i.test(product.sourceLanguage);
            if (!isEnglish && !isChinese) {
              reportRows.push(reportRow(
                "translation_unverified",
                pageNumber,
                product.nameEn,
                `Translation from ${product.sourceLanguage} is best-effort and unverified.`,
              ));
            } else if (isChinese && product.translationConfidence < CONFIDENCE_THRESHOLD) {
              reportRows.push(reportRow(
                "translation_unverified",
                pageNumber,
                product.nameEn,
                "Chinese-to-English translation did not meet the 98% confidence threshold.",
              ));
            }
            if (!isChinese || product.translationConfidence >= CONFIDENCE_THRESHOLD) return product;
            if (!product.nameOriginal) {
              reportRows.push(reportRow(
                "low_confidence_chinese_product",
                pageNumber,
                product.nameEn,
                "Chinese source text was unavailable, so this product was skipped rather than using a low-confidence translation.",
              ));
              return null;
            }
            return {
              ...product,
              nameEn: product.nameOriginal,
              descriptionEn: product.descriptionOriginal ?? product.descriptionEn,
              specifications: product.specifications.map((specification) => ({
                ...specification,
                nameEn: specification.nameOriginal ?? specification.nameEn,
                valueEn: specification.valueOriginal ?? specification.valueEn,
              })),
            };
          })
          .filter((product): product is NonNullable<typeof product> => product !== null);
        const cropMap = await cropProductImages(
          page,
          { ...analysis, products: highConfidenceProducts },
          reportRows,
        );
        for (let productIndex = 0; productIndex < highConfidenceProducts.length; productIndex++) {
          const product = highConfidenceProducts[productIndex]!;
          for (const specification of product.specifications) {
            if (specification.confidence < CONFIDENCE_THRESHOLD) {
              reportRows.push(reportRow(
                "low_confidence_specification",
                pageNumber,
                product.nameEn,
                `The specification "${specification.nameEn}" was omitted because confidence was below 98%.`,
              ));
            } else if (/\d/.test(specification.valueEn) && (!specification.siValue || !specification.siUnit)) {
              reportRows.push(reportRow(
                "unit_conversion_unverified",
                pageNumber,
                product.nameEn,
                `The measurement "${specification.nameEn}: ${specification.valueEn}" was preserved without SI normalization.`,
              ));
            }
          }
          const key = candidateKey(product);
          if (!candidateMap.has(key) && candidateMap.size >= MAX_EXTRACTED_PRODUCTS) {
            ignoredCandidateCount++;
            continue;
          }
          mergeCandidate(
            candidateMap,
            product,
            page,
            cropMap.get(productIndex) ?? [],
          );
        }
        supportPages.push(...collectSupportPage(page, result, reportRows));
      }
    } finally {
      await pdfTask.destroy();
    }
    const candidates = [...candidateMap.values()].slice(0, MAX_EXTRACTED_PRODUCTS);
    if (ignoredCandidateCount > 0) {
      reportRows.push(reportRow(
        "product_limit_reached",
        null,
        null,
        `${ignoredCandidateCount} candidates were not processed because the per-run product limit was reached.`,
      ));
    }

    for (let index = 0; index < candidates.length; index++) {
      if (await shouldCancel(db, id)) {
        throw new Error("CANCEL_REQUESTED");
      }
      const candidate = candidates[index]!;
      try {
        const product = await buildProductSnapshot(
          db,
          storage,
          id,
          row.sourceCatalogId,
          row.supplierId,
          row.supplier.name,
          row.sourceCatalog.name,
          candidate,
          context,
          reportRows,
        );
        products.push(product);
      } catch (error) {
        failedProductCount++;
        reportRows.push(reportRow(
          "product_persistence_failed",
          candidate.sourcePageNumbers[0] ?? null,
          candidate.nameEn,
          "The product could not be saved. Review the source page and retry the conversion.",
        ));
        log.warn(
          { brandedCatalogId: id, candidate: candidate.nameEn.slice(0, 100), errorType: error instanceof Error ? error.name : "Unknown" },
          "Branded catalog product persistence failed",
        );
      }
      await db.brandedCatalog.update({
        where: { id },
        data: { stage: "products", progress: 75 + Math.floor(((index + 1) / Math.max(candidates.length, 1)) * 10) },
      });
    }

    if (products.length === 0) {
      reportRows.push(reportRow("no_products_created", null, null, "No high-confidence products were available for creation."));
    }
    if (!reportRows.some((report) => report.type === "estimated_cost")) {
      reportRows.push(reportRow("estimated_cost", null, null, `Estimated model cost: USD ${Number(row.estimatedCost ?? 0).toFixed(4)}.`));
    }
    if (!reportRows.some((report) => report.type === "actual_cost")) {
      reportRows.push(reportRow("actual_cost", null, null, `Recorded model usage cost (provider billing may differ): USD ${totalCost.toFixed(8)}.`));
    }
    const brand = await loadBrand(storage, row);
    await db.brandedCatalog.update({ where: { id }, data: { stage: "generating", progress: 88 } });
    const outputs = await generateBrandedCatalogOutputs(brand, row.version, products, supportPages, reportRows);
    if (await shouldCancel(db, id)) {
      throw new Error("CANCEL_REQUESTED");
    }
    await publishOutputs(
      db,
      storage,
      id,
      context,
      outputs,
      totalCost,
      failedProductCount > 0 ? "partial" : "completed",
    );
  } catch (error) {
    const message = errorText(error);
    log.warn(
      { brandedCatalogId: id, stage: "processing", errorType: error instanceof Error ? error.name : "Unknown" },
      "Branded catalog processing failed",
    );
    const cancelled = message === "CANCEL_REQUESTED" || await shouldCancel(db, id);
    if (message === "COST_CAP_BEFORE_PAGE" || message === "COST_CAP_ACTUAL") {
      reportRows.push(reportRow(
        "cost_cap_reached",
        failedPageNumber,
        null,
        message === "COST_CAP_ACTUAL"
          ? "Actual model usage exceeded the configured per-run cost cap."
          : "The per-run cost cap was reached before this page could be analyzed.",
      ));
    } else if (failedPageNumber !== null && !cancelled) {
      reportRows.push(reportRow(
        "page_processing_failed",
        failedPageNumber,
        null,
        "This page could not be completed. Retry the conversion to resume failed steps.",
      ));
    } else if (cancelled) {
      reportRows.push(reportRow("conversion_cancelled", failedPageNumber, null, "The conversion was cancelled; completed work was retained."));
    } else {
      reportRows.push(reportRow("processing_failed", null, null, "The conversion stopped unexpectedly; completed work was retained."));
    }
    if (!reportRows.some((report) => report.type === "actual_cost")) {
      reportRows.push(reportRow("actual_cost", null, null, `Recorded model usage cost (provider billing may differ): USD ${totalCost.toFixed(8)}.`));
    }

    let outputPublished = false;
    try {
      const brand = await loadBrand(storage, row);
      const outputs = await generateBrandedCatalogOutputs(brand, row.version, products, supportPages, reportRows);
      const savedProductCount = await db.brandedCatalogProduct.count({ where: { brandedCatalogId: id } });
      const finalStatus = cancelled
        ? "cancelled"
        : products.length > 0 || savedProductCount > 0
          ? "partial"
          : "failed";
      await publishOutputs(
        db,
        storage,
        id,
        context,
        outputs,
        totalCost,
        finalStatus,
        cancelled ? null : "Branded catalog processing stopped before all steps completed.",
      );
      outputPublished = true;
    } catch (outputError) {
      log.warn(
        { brandedCatalogId: id, errorType: outputError instanceof Error ? outputError.name : "Unknown" },
        "Partial branded catalog outputs could not be generated",
      );
    }
    if (!outputPublished) {
      await setTerminalStatus(
        db,
        id,
        cancelled ? "cancelled" : "failed",
        cancelled ? null : "Branded catalog processing failed. Retry the conversion or review the processing report.",
        context,
      );
    }
  }
}

export function createBrandedCatalogRuntime(
  db: Database,
  storage: AssetStorage,
  config: AppConfig,
  log: FastifyBaseLogger,
): BrandedCatalogRuntime {
  if (!config.brandedCatalogEnabled) throw new Error("Branded catalog processing runtime requires the cloud gate.");
  const queue = createBrandedCatalogQueue(config.redisUrl);
  const limiterRedis = new Redis(config.redisUrl, { maxRetriesPerRequest: 1 });
  limiterRedis.on("error", (error) => {
    log.error({ errorType: error.name }, "Branded catalog request limiter Redis error");
  });
  const limiter = createGeminiRequestLimiter(limiterRedis, config.geminiApiKey);
  const analyzer = createBrandedCatalogAnalyzer(config, createLimitedGeminiFetch(limiter));
  const worker = new Worker<BrandedPayload>(
    BRANDED_CATALOG_QUEUE,
    async (job: Job<BrandedPayload>) => {
      await processBrandedCatalog(job.data.brandedCatalogId, db, storage, config, analyzer, log);
    },
    { connection: createRedisConnection(config.redisUrl), concurrency: 1 },
  );
  worker.on("error", (error) => {
    log.error({ errorType: error.name, message: error.message }, "Branded catalog worker error");
  });
  return {
    queue,
    async close() {
      await worker.close();
      await queue.close();
      limiterRedis.disconnect();
    },
  };
}
