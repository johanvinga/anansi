import type { FastifyInstance, FastifyRequest } from "fastify";
import { AppError, errors } from "../errors.js";
import { MAX_PRODUCT_IMAGE_BYTES } from "../lib/product-image.js";
import type { AssetDeps } from "../services/asset.service.js";
import {
  brandProfileInputSchema,
  getBrandProfile,
  prepareBrandLogo,
  saveBrandProfile,
  uploadBrandLogo,
} from "../services/brand-profile.service.js";
import { parseInput } from "../lib/validation.js";
import type { Guards } from "./route-helpers.js";
import { auditContext } from "./route-helpers.js";

async function readLogoFile(request: FastifyRequest): Promise<{ buffer: Buffer; mimeType: string }> {
  let file: { buffer: Buffer; mimeType: string } | undefined;
  for await (const part of request.parts({ limits: { fileSize: MAX_PRODUCT_IMAGE_BYTES, files: 1, fields: 0, parts: 1 } })) {
    if (part.type !== "file" || part.fieldname !== "file" || file) {
      if (part.type === "file") part.file.resume();
      throw errors.validation([{ field: "file", message: "Provide exactly one logo image." }]);
    }
    const buffer = await part.toBuffer();
    if (part.file.truncated) throw new AppError(413, "PAYLOAD_TOO_LARGE", "The logo exceeds 5 MiB.");
    file = { buffer, mimeType: part.mimetype };
  }
  if (!file) throw errors.validation([{ field: "file", message: "A logo image is required." }]);
  return file;
}

export function registerBrandProfileRoutes(app: FastifyInstance, deps: AssetDeps, guards: Guards): void {
  app.get("/brand-profile", { preHandler: guards.requireAdmin }, async (request) => ({
    profile: await getBrandProfile(deps, auditContext(request)),
  }));

  app.put("/brand-profile", { preHandler: guards.requireAdmin }, async (request) => {
    const body = parseInput(brandProfileInputSchema, request.body);
    return { profile: await saveBrandProfile(deps, auditContext(request), body) };
  });

  app.put("/brand-profile/logo", { preHandler: guards.requireAdmin }, async (request) => {
    const file = await readLogoFile(request);
    return { profile: await uploadBrandLogo(deps, auditContext(request), file.buffer, file.mimeType) };
  });

  app.get("/brand-profile/logo", { preHandler: guards.requireAdmin }, async (request, reply) => {
    const logo = await prepareBrandLogo(deps, auditContext(request));
    return reply.header("Content-Type", logo.mimeType).header("Content-Length", String(logo.sizeBytes))
      .header("X-Content-Type-Options", "nosniff").header("Cache-Control", "private, no-store").send(logo.buffer);
  });
}
