import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { Database } from "../db.js";
import { parseInput, uuidSchema } from "../lib/validation.js";
import type { AuditRequestContext } from "../services/audit.service.js";
import {
  categoryDeletionImpact,
  createCategory,
  deleteCategory,
  listCategories,
  updateCategory,
} from "../services/category.service.js";

interface Guards {
  requireUser: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
  requireAdmin: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
}

const categoryNameSchema = z.object({
  en: z.string().trim().min(1).max(100),
  fr: z.string().trim().min(1).max(100),
});

const createSchema = z.object({
  name: categoryNameSchema,
  parentId: z.union([uuidSchema, z.null()]),
});

const updateSchema = z.object({
  name: categoryNameSchema.optional(),
  parentId: z.union([uuidSchema, z.null()]).optional(),
}).refine((value) => value.name !== undefined || value.parentId !== undefined);

export function registerCategoryRoutes(app: FastifyInstance, db: Database, guards: Guards): void {
  const context = (request: FastifyRequest): AuditRequestContext => ({
    requestId: request.id,
    ipAddress: request.ip,
    actor: { userId: request.auth!.user.id, email: request.auth!.user.email },
  });

  app.get("/categories", { preHandler: guards.requireUser }, async (request) =>
    listCategories(db, context(request)));

  app.post("/categories", { preHandler: guards.requireAdmin }, async (request, reply) => {
    const body = parseInput(createSchema, request.body);
    const category = await createCategory(db, context(request), body);
    return reply.status(201).send({ category });
  });

  app.put("/categories/:id", { preHandler: guards.requireAdmin }, async (request) => {
    const { id } = parseInput(z.object({ id: uuidSchema }), request.params);
    const body = parseInput(updateSchema, request.body);
    const category = await updateCategory(db, context(request), id, body);
    return { category };
  });

  app.get("/categories/:id/deletion-impact", { preHandler: guards.requireAdmin }, async (request) => {
    const { id } = parseInput(z.object({ id: uuidSchema }), request.params);
    return categoryDeletionImpact(db, id);
  });

  app.delete("/categories/:id", { preHandler: guards.requireAdmin }, async (request, reply) => {
    const { id } = parseInput(z.object({ id: uuidSchema }), request.params);
    await deleteCategory(db, context(request), id);
    return reply.status(204).send();
  });
}
