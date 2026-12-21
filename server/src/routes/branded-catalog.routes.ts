import { z } from "zod";
import type { FastifyInstance } from "fastify";
import { AppError, errors } from "../errors.js";
import { attachmentDisposition, inlineDisposition } from "../lib/pdf.js";
import { optionalPaginationSchema, parseInput, uuidSchema } from "../lib/validation.js";
import { resolvePage } from "../lib/pagination.js";
import type { BrandedCatalogDeps } from "../services/branded-catalog.service.js";
import {
  cancelBrandedCatalog,
  deleteBrandedCatalog,
  getBrandedCatalog,
  listBrandedCatalogs,
  prepareBrandedCatalogOutput,
  uploadBrandedCatalog,
} from "../services/branded-catalog.service.js";
import type { Guards } from "./route-helpers.js";
import { auditContext } from "./route-helpers.js";

const catalogParamsSchema = z.object({ catalogId: uuidSchema });
const brandedCatalogParamsSchema = z.object({ brandedCatalogId: uuidSchema });
const supplierParamsSchema = z.object({ supplierId: uuidSchema });
const listQuerySchema = optionalPaginationSchema.extend({
  supplierId: uuidSchema.optional(),
  sourceCatalogId: uuidSchema.optional(),
});
const uploadSchema = z.object({ supplierId: uuidSchema.optional() });
const outputQuerySchema = z.object({ includeSupplierSku: z.enum(["true", "false"]).optional() });

export function registerBrandedCatalogRoutes(
  app: FastifyInstance,
  deps: BrandedCatalogDeps,
  guards: Guards,
): void {
  app.post("/catalogs/:catalogId/branded-catalogs", { preHandler: guards.requireAdmin }, async (request, reply) => {
    const { catalogId } = parseInput(catalogParamsSchema, request.params);
    const fields: Record<string, string> = {};
    let file: { buffer: Buffer; originalFileName: string; mimeType: string } | null = null;
    for await (const part of request.parts()) {
      if (part.type === "file") {
        if (part.fieldname !== "file" || file) {
          part.file.resume();
          continue;
        }
        const buffer = await part.toBuffer();
        if (part.file.truncated) {
          throw new AppError(413, "PAYLOAD_TOO_LARGE", "The file exceeds the maximum upload size.");
        }
        file = { buffer, originalFileName: part.filename, mimeType: part.mimetype };
      } else {
        fields[part.fieldname] = String(part.value ?? "");
      }
    }
    if (!file) throw errors.validation([{ field: "file", message: "A PDF file is required." }]);
    const { supplierId } = parseInput(uploadSchema, fields);
    const brandedCatalog = await uploadBrandedCatalog(deps, auditContext(request), catalogId, supplierId ?? null, file);
    return reply.status(201).send({ brandedCatalog });
  });

  app.get("/branded-catalogs", { preHandler: guards.requireUser }, async (request) => {
    const query = parseInput(listQuerySchema, request.query);
    return listBrandedCatalogs(deps, auditContext(request), query.supplierId, resolvePage(query), query.sourceCatalogId);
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
