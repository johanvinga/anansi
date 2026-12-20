import type { AssetDeps } from "./asset.service.js";
import type { Prisma } from "../generated/prisma/client.js";
import { errors } from "../errors.js";
import { validateProductImage } from "../lib/product-image.js";
import { readPrivateImage } from "../lib/read-private-image.js";
import { AuditAction, recordAudit, type AuditRequestContext } from "./audit.service.js";
import { commitStagedImage, discardStagedImage, queueStoredFileRemoval, stageImage } from "./stored-file-cleanup.js";

interface ProductImageRecord {
  id: string;
  mimeType: string;
  sizeBytes: bigint;
  storageKey: string;
  sourceCatalogId: string | null;
  sourcePageNumber: number | null;
  createdAt: Date;
}

type Tx = Prisma.TransactionClient;

function metadata(image: ProductImageRecord) {
  return {
    id: image.id,
    mimeType: image.mimeType,
    sizeBytes: Number(image.sizeBytes),
    sourceCatalogId: image.sourceCatalogId,
    sourcePageNumber: image.sourcePageNumber,
    createdAt: image.createdAt.toISOString(),
  };
}

async function lockProduct(tx: Tx, productId: string) {
  await tx.$queryRaw`SELECT id FROM products WHERE id = ${productId}::uuid FOR UPDATE`;
  const product = await tx.product.findUnique({ where: { id: productId }, select: { id: true } });
  if (!product) throw errors.notFound("Product");
}

const imageOrder = [{ createdAt: "asc" as const }, { id: "asc" as const }];

export async function listProductImages(
  deps: AssetDeps,
  request: AuditRequestContext,
  productId: string,
) {
  return deps.db.$transaction(async (tx) => {
    await lockProduct(tx, productId);
    const images = await tx.productImage.findMany({ where: { productId }, orderBy: imageOrder });
    await recordAudit(tx, request, {
      action: AuditAction.PRODUCT_IMAGE_VIEW,
      outcome: "success",
      entityType: "Product",
      entityId: productId,
    });
    return images.map(metadata);
  });
}

export async function uploadProductImage(
  deps: AssetDeps,
  request: AuditRequestContext,
  productId: string,
  buffer: Buffer,
  mimeType: string,
) {
  await validateProductImage(buffer, mimeType);
  const key = await stageImage(deps.db, deps.storage, buffer, mimeType);
  try {
    return await deps.db.$transaction(async (tx) => {
      await lockProduct(tx, productId);
      const image = await tx.productImage.create({
        data: { productId, storageKey: key, mimeType, sizeBytes: BigInt(buffer.length) },
      });
      await commitStagedImage(tx, key);
      await recordAudit(tx, request, {
        action: AuditAction.PRODUCT_IMAGE_UPDATE,
        outcome: "success",
        entityType: "Product",
        entityId: productId,
        changes: { image: { before: null, after: metadata(image) } },
      });
      return metadata(image);
    });
  } catch (error) {
    await discardStagedImage(deps.db, key);
    throw error;
  }
}

export async function replaceProductImage(
  deps: AssetDeps,
  request: AuditRequestContext,
  productId: string,
  imageId: string,
  buffer: Buffer,
  mimeType: string,
) {
  await validateProductImage(buffer, mimeType);
  const key = await stageImage(deps.db, deps.storage, buffer, mimeType);
  try {
    return await deps.db.$transaction(async (tx) => {
      await lockProduct(tx, productId);
      const previous = await tx.productImage.findFirst({ where: { id: imageId, productId } });
      if (!previous) throw errors.notFound("Product image");
      const image = await tx.productImage.update({
        where: { id: imageId },
        data: { storageKey: key, mimeType, sizeBytes: BigInt(buffer.length) },
      });
      await commitStagedImage(tx, key);
      await queueStoredFileRemoval(tx, previous.storageKey);
      await recordAudit(tx, request, {
        action: AuditAction.PRODUCT_IMAGE_UPDATE,
        outcome: "success",
        entityType: "Product",
        entityId: productId,
        changes: { image: { before: metadata(previous), after: metadata(image) } },
      });
      return metadata(image);
    });
  } catch (error) {
    await discardStagedImage(deps.db, key);
    throw error;
  }
}

export async function deleteProductImage(
  deps: AssetDeps,
  request: AuditRequestContext,
  productId: string,
  imageId: string,
): Promise<void> {
  await deps.db.$transaction(async (tx) => {
    await lockProduct(tx, productId);
    const image = await tx.productImage.findFirst({ where: { id: imageId, productId } });
    if (!image) throw errors.notFound("Product image");
    await tx.productImage.delete({ where: { id: imageId } });
    await queueStoredFileRemoval(tx, image.storageKey);
    await recordAudit(tx, request, {
      action: AuditAction.PRODUCT_IMAGE_UPDATE,
      outcome: "success",
      entityType: "Product",
      entityId: productId,
      changes: { image: { before: metadata(image), after: null } },
    });
  });
}

export async function getProductImage(
  deps: AssetDeps,
  request: AuditRequestContext,
  productId: string,
  imageId: string,
) {
  return deps.db.$transaction(async (tx) => {
    await lockProduct(tx, productId);
    const image = await tx.productImage.findFirst({ where: { id: imageId, productId } });
    if (!image) throw errors.notFound("Product image");
    const buffer = await readPrivateImage(deps.storage, image.storageKey, Number(image.sizeBytes));
    await recordAudit(tx, request, {
      action: AuditAction.PRODUCT_IMAGE_VIEW,
      outcome: "success",
      entityType: "Product",
      entityId: productId,
    });
    return { ...metadata(image), buffer };
  }, { timeout: 120_000 });
}

export async function getFirstProductImage(
  deps: AssetDeps,
  request: AuditRequestContext,
  productId: string,
) {
  const image = await deps.db.productImage.findFirst({ where: { productId }, orderBy: imageOrder, select: { id: true } });
  if (!image) throw errors.notFound("Product image");
  return getProductImage(deps, request, productId, image.id);
}

export async function replaceFirstProductImage(
  deps: AssetDeps,
  request: AuditRequestContext,
  productId: string,
  buffer: Buffer,
  mimeType: string,
) {
  await validateProductImage(buffer, mimeType);
  const key = await stageImage(deps.db, deps.storage, buffer, mimeType);
  try {
    return await deps.db.$transaction(async (tx) => {
      await lockProduct(tx, productId);
      const previous = await tx.productImage.findFirst({ where: { productId }, orderBy: imageOrder });
      const image = previous
        ? await tx.productImage.update({
            where: { id: previous.id },
            data: { storageKey: key, mimeType, sizeBytes: BigInt(buffer.length) },
          })
        : await tx.productImage.create({
            data: { productId, storageKey: key, mimeType, sizeBytes: BigInt(buffer.length) },
          });
      await commitStagedImage(tx, key);
      if (previous) await queueStoredFileRemoval(tx, previous.storageKey);
      await recordAudit(tx, request, {
        action: AuditAction.PRODUCT_IMAGE_UPDATE,
        outcome: "success",
        entityType: "Product",
        entityId: productId,
        changes: { image: { before: previous ? metadata(previous) : null, after: metadata(image) } },
      });
      return { image: metadata(image), cleanupPending: previous !== null };
    });
  } catch (error) {
    await discardStagedImage(deps.db, key);
    throw error;
  }
}

export async function deleteFirstProductImage(
  deps: AssetDeps,
  request: AuditRequestContext,
  productId: string,
) {
  return deps.db.$transaction(async (tx) => {
    await lockProduct(tx, productId);
    const image = await tx.productImage.findFirst({ where: { productId }, orderBy: imageOrder });
    if (!image) throw errors.notFound("Product image");
    await tx.productImage.delete({ where: { id: image.id } });
    await queueStoredFileRemoval(tx, image.storageKey);
    await recordAudit(tx, request, {
      action: AuditAction.PRODUCT_IMAGE_UPDATE,
      outcome: "success",
      entityType: "Product",
      entityId: productId,
      changes: { image: { before: metadata(image), after: null } },
    });
  });
}
