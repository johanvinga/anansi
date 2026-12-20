import type { Prisma } from "../generated/prisma/client.js";
import { errors } from "../errors.js";
import { AuditAction, diffFields, recordAudit, type AuditRequestContext } from "./audit.service.js";

type Tx = Prisma.TransactionClient;

const PREFIX_LOCK_KEY = 731_942_117;

export function supplierPrefixAcronym(name: string): string {
  const words = name.normalize("NFKD").replace(/\p{Diacritic}/gu, "").toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);
  const acronym = words.map((word) => word[0]).join("").slice(0, 32);
  return acronym || "SUP";
}

async function generatedPrefix(tx: Tx, supplierId: string, supplierName: string): Promise<string> {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(${PREFIX_LOCK_KEY})`;
  const base = supplierPrefixAcronym(supplierName);
  for (let suffix = 0; suffix < 1_000_000; suffix++) {
    const candidate = suffix === 0 ? base : `${base}${suffix}`;
    if (candidate.length > 32) continue;
    const existing = await tx.supplier.findFirst({
      where: {
        id: { not: supplierId },
        productCodePrefix: { equals: candidate, mode: "insensitive" },
      },
      select: { id: true },
    });
    if (!existing) return candidate;
  }
  throw errors.conflict("A unique supplier product-code prefix could not be generated.");
}

export async function assignProductCode(
  tx: Tx,
  request: AuditRequestContext,
  productId: string,
): Promise<string> {
  await tx.$queryRaw`SELECT id FROM products WHERE id = ${productId}::uuid FOR UPDATE`;
  const product = await tx.product.findUnique({
    where: { id: productId },
    include: { supplier: true },
  });
  if (!product) throw errors.notFound("Product");

  if (product.productCode) {
    const reservation = await tx.productCodeReservation.findUnique({ where: { code: product.productCode } });
    if (reservation?.productId !== product.id) {
      throw new Error("Product code reservation invariant is broken.");
    }
    return product.productCode;
  }

  await tx.$queryRaw`SELECT id FROM suppliers WHERE id = ${product.supplierId}::uuid FOR UPDATE`;
  const supplier = await tx.supplier.findUnique({ where: { id: product.supplierId } });
  if (!supplier) throw new Error("Product supplier disappeared while assigning a product code.");

  const prefix = supplier.productCodePrefix ?? await generatedPrefix(tx, supplier.id, supplier.name);
  if (!supplier.productCodePrefix) {
    await tx.supplier.update({ where: { id: supplier.id }, data: { productCodePrefix: prefix } });
    await recordAudit(tx, request, {
      action: AuditAction.SUPPLIER_UPDATE,
      outcome: "success",
      entityType: "Supplier",
      entityId: supplier.id,
      changes: diffFields({ productCodePrefix: null }, { productCodePrefix: prefix }),
    });
  }

  let sequence = supplier.productCodeNextSequence;
  while (sequence <= 999_999) {
    const code = `${prefix}-${String(sequence).padStart(6, "0")}`;
    const reserved = await tx.productCodeReservation.findUnique({ where: { code }, select: { code: true } });
    if (reserved) {
      sequence++;
      continue;
    }

    await tx.productCodeReservation.create({
      data: { code, supplierPrefix: prefix, productId: product.id },
    });
    await tx.product.update({ where: { id: product.id }, data: { productCode: code } });
    await tx.supplier.update({
      where: { id: supplier.id },
      data: { productCodeNextSequence: sequence + 1 },
    });
    await recordAudit(tx, request, {
      action: AuditAction.PRODUCT_UPDATE,
      outcome: "success",
      entityType: "Product",
      entityId: product.id,
      changes: diffFields({ productCode: null }, { productCode: code }),
    });
    return code;
  }

  throw errors.conflict("The supplier product-code sequence is exhausted.");
}
