import { z } from "zod";
import type { FastifyInstance } from "fastify";
import { attachmentDisposition, inlineDisposition } from "../lib/pdf.js";
import { optionalPaginationSchema, parseInput, uuidSchema } from "../lib/validation.js";
import { resolvePage } from "../lib/pagination.js";
import type { BrandedCatalogDeps } from "../services/branded-catalog.service.js";
import {
  cancelBrandedCatalog,
  deleteBrandedCatalog,
  estimateBrandedCatalog,
  getBrandedCatalog,
  listBrandedCatalogs,
  prepareBrandedCatalogOutput,
  retryBrandedCatalog,
  startBrandedCatalog,
} from "../services/branded-catalog.service.js";
import type { Guards } from "./route-helpers.js";
import { auditContext } from "./route-helpers.js";

const catalogParamsSchema = z.object({ catalogId: uuidSchema });
const brandedCatalogParamsSchema = z.object({ brandedCatalogId: uuidSchema });
const supplierParamsSchema = z.object({ supplierId: uuidSchema });
const listQuerySchema = optionalPaginationSchema.extend({ supplierId: uuidSchema.optional() });
const startSchema = z.object({
  confirmCloudProcessing: z.literal(true),
  confirmRedistributionRights: z.literal(true),
  costCapUsd: z.number().positive().finite().max(100_000).optional(),
}).strict();
const outputQuerySchema = z.object({ includeSupplierSku: z.enum(["true", "false"]).optional() });

export function registerBrandedCatalogRoutes(
  app: FastifyInstance,
  deps: BrandedCatalogDeps,
  guards: Guards,
): void {
  app.get("/catalogs/:catalogId/branded-catalogs/estimate", { preHandler: guards.requireAdmin }, async (request) => {
    const { catalogId } = parseInput(catalogParamsSchema, request.params);
    return { estimate: await estimateBrandedCatalog(deps, auditContext(request), catalogId) };
  });

  app.post("/catalogs/:catalogId/branded-catalogs", { preHandler: guards.requireAdmin }, async (request, reply) => {
    const { catalogId } = parseInput(catalogParamsSchema, request.params);
    const body = parseInput(startSchema, request.body);
    const brandedCatalog = await startBrandedCatalog(deps, auditContext(request), catalogId, body);
    return reply.status(202).send({ brandedCatalog });
  });

  app.get("/branded-catalogs", { preHandler: guards.requireUser }, async (request) => {
    const query = parseInput(listQuerySchema, request.query);
    return listBrandedCatalogs(deps, auditContext(request), query.supplierId, resolvePage(query));
  });

  app.get("/suppliers/:supplierId/branded-catalogs", { preHandler: guards.requireUser }, async (request) => {
    const { supplierId } = parseInput(supplierParamsSchema, request.params);
    const query = parseInput(optionalPaginationSchema, request.query);
    return listBrandedCatalogs(deps, auditContext(request), supplierId, resolvePage(query));
  });

  app.get("/branded-catalogs/:brandedCatalogId", { preHandler: guards.requireUser }, async (request) => {
    const { brandedCatalogId } = parseInput(brandedCatalogParamsSchema, request.params);
    return { brandedCatalog: await getBrandedCatalog(deps.db, auditContext(request), brandedCatalogId) };
  });

  app.post("/branded-catalogs/:brandedCatalogId/cancel", { preHandler: guards.requireAdmin }, async (request) => {
    const { brandedCatalogId } = parseInput(brandedCatalogParamsSchema, request.params);
    return { brandedCatalog: await cancelBrandedCatalog(deps.db, auditContext(request), brandedCatalogId) };
  });

  app.post("/branded-catalogs/:brandedCatalogId/retry", { preHandler: guards.requireAdmin }, async (request, reply) => {
    const { brandedCatalogId } = parseInput(brandedCatalogParamsSchema, request.params);
    const brandedCatalog = await retryBrandedCatalog(deps, auditContext(request), brandedCatalogId);
    return reply.status(202).send({ brandedCatalog });
  });

  app.get("/branded-catalogs/:brandedCatalogId/view", { preHandler: guards.requireUser }, async (request, reply) => {
    const { brandedCatalogId } = parseInput(brandedCatalogParamsSchema, request.params);
    const output = await prepareBrandedCatalogOutput(deps, auditContext(request), brandedCatalogId, "pdf", "view");
    return reply.header("Content-Type", output.mimeType)
      .header("Content-Disposition", inlineDisposition(output.fileName))
      .header("Content-Security-Policy", "default-src 'none'")
      .header("X-Content-Type-Options", "nosniff")
      .header("Cache-Control", "private, no-store")
      .send(output.stream);
  });

  app.get("/branded-catalogs/:brandedCatalogId/download", { preHandler: guards.requireUser }, async (request, reply) => {
    const { brandedCatalogId } = parseInput(brandedCatalogParamsSchema, request.params);
    const output = await prepareBrandedCatalogOutput(deps, auditContext(request), brandedCatalogId, "pdf");
    return reply.header("Content-Type", output.mimeType)
      .header("Content-Disposition", attachmentDisposition(output.fileName))
      .header("X-Content-Type-Options", "nosniff")
      .header("Cache-Control", "private, no-store")
      .send(output.stream);
  });

  app.get("/branded-catalogs/:brandedCatalogId/products.csv", { preHandler: guards.requireUser }, async (request, reply) => {
    const { brandedCatalogId } = parseInput(brandedCatalogParamsSchema, request.params);
    const query = parseInput(outputQuerySchema, request.query);
    const output = await prepareBrandedCatalogOutput(
      deps,
      auditContext(request),
      brandedCatalogId,
      "productsCsv",
      "download",
      query.includeSupplierSku === "true",
    );
    return reply.header("Content-Type", output.mimeType)
      .header("Content-Disposition", attachmentDisposition(output.fileName))
      .header("X-Content-Type-Options", "nosniff")
      .header("Cache-Control", "private, no-store")
      .send(output.stream);
  });

  app.get("/branded-catalogs/:brandedCatalogId/report.csv", { preHandler: guards.requireUser }, async (request, reply) => {
    const { brandedCatalogId } = parseInput(brandedCatalogParamsSchema, request.params);
    const output = await prepareBrandedCatalogOutput(deps, auditContext(request), brandedCatalogId, "reportCsv");
    return reply.header("Content-Type", output.mimeType)
      .header("Content-Disposition", attachmentDisposition(output.fileName))
      .header("X-Content-Type-Options", "nosniff")
      .header("Cache-Control", "private, no-store")
      .send(output.stream);
  });

  app.delete("/branded-catalogs/:brandedCatalogId", { preHandler: guards.requireAdmin }, async (request, reply) => {
    const { brandedCatalogId } = parseInput(brandedCatalogParamsSchema, request.params);
    const result = await deleteBrandedCatalog(deps, auditContext(request), brandedCatalogId);
    if (result.cleanupPending) {
      request.log.warn({ brandedCatalogId }, "Branded catalog outputs remain queued for cleanup");
    }
    return reply.status(204).send();
  });
}
