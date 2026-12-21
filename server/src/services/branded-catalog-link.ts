import type { Prisma } from "../generated/prisma/client.js";
import { AuditAction, diffFields, recordAudit, type AuditRequestContext } from "./audit.service.js";

export async function linkUnassignedBrandedCatalogs(
  tx: Prisma.TransactionClient,
  request: AuditRequestContext,
  catalogId: string,
  supplierId: string,
): Promise<void> {
  const versions = await tx.brandedCatalog.findMany({
    where: { sourceCatalogId: catalogId, supplierId: null },
    select: { id: true },
  });
  if (versions.length === 0) return;
  await tx.brandedCatalog.updateMany({
    where: { sourceCatalogId: catalogId, supplierId: null },
    data: { supplierId },
  });
  for (const version of versions) {
    await recordAudit(tx, request, {
      action: AuditAction.BRANDED_CATALOG_UPDATE,
      outcome: "success",
      entityType: "BrandedCatalog",
      entityId: version.id,
      changes: diffFields({ supplierId: null }, { supplierId }),
    });
  }
}
