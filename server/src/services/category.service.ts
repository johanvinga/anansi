import type { Prisma } from "../generated/prisma/client.js";
import type { Database } from "../db.js";
import { errors } from "../errors.js";
import { nameKeyOf } from "../lib/text.js";
import { AuditAction, diffFields, recordAudit, type AuditRequestContext } from "./audit.service.js";

export interface CategoryRefDto {
  id: string;
  name: { en: string; fr: string };
}

export interface CategoryDto extends CategoryRefDto {
  parentId: string | null;
  path: CategoryRefDto[];
  catalogCount: number;
  createdAt: string;
  updatedAt: string;
}

interface CategoryRow {
  id: string;
  nameEn: string;
  nameFr: string;
  nameKey: string;
  parentId: string | null;
  isArchived: boolean;
  createdAt: Date;
  updatedAt: Date;
  _count?: { catalogs: number };
}

interface CategoryMutations {
  name?: { en: string; fr: string };
  parentId?: string | null;
}

function ref(row: Pick<CategoryRow, "id" | "nameEn" | "nameFr">): CategoryRefDto {
  return { id: row.id, name: { en: row.nameEn, fr: row.nameFr } };
}

function buildPath(row: CategoryRow, byId: Map<string, CategoryRow>): CategoryRefDto[] {
  const path: CategoryRefDto[] = [];
  const seen = new Set<string>();
  let current: CategoryRow | undefined = row;
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    path.unshift(ref(current));
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  return path;
}

function toDto(row: CategoryRow, byId: Map<string, CategoryRow>): CategoryDto {
  return {
    ...ref(row),
    parentId: row.parentId,
    path: buildPath(row, byId),
    catalogCount: row._count?.catalogs ?? 0,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function activeCategoryRows(db: Database | Prisma.TransactionClient): Promise<CategoryRow[]> {
  return db.tag.findMany({
    where: { isArchived: false },
    select: {
      id: true,
      nameEn: true,
      nameFr: true,
      nameKey: true,
      parentId: true,
      isArchived: true,
      createdAt: true,
      updatedAt: true,
      _count: { select: { catalogs: true } },
    },
  });
}

export async function listCategories(db: Database, request: AuditRequestContext): Promise<{ items: CategoryDto[] }> {
  const rows = await activeCategoryRows(db);
  const byId = new Map(rows.map((row) => [row.id, row]));
  await recordAudit(db, request, {
    action: AuditAction.CATEGORY_LIST,
    outcome: "success",
    entityType: "Tag",
  });
  return {
    items: rows
      .sort((left, right) => left.nameEn.localeCompare(right.nameEn) || left.id.localeCompare(right.id))
      .map((row) => toDto(row, byId)),
  };
}

function validateTranslatedName(name: { en: string; fr: string }): void {
  const en = name.en.trim();
  const fr = name.fr.trim();
  if (!en || !fr) {
    throw errors.validation([{ field: "name", message: "English and French names are required." }]);
  }
  if (en.length > 100 || fr.length > 100) {
    throw errors.validation([{ field: "name", message: "Names must be at most 100 characters." }]);
  }
}

async function assertParent(
  tx: Prisma.TransactionClient,
  parentId: string | null,
): Promise<void> {
  if (parentId === null) return;
  const parent: { id: string; isArchived: boolean } | null = await tx.tag.findUnique({
    where: { id: parentId },
    select: { id: true, isArchived: true },
  });
  if (!parent || parent.isArchived) throw errors.validation([{ field: "parentId", message: "The selected parent category does not exist." }]);
}

async function assertSiblingName(
  tx: Prisma.TransactionClient,
  parentId: string | null,
  nameKey: string,
  exceptId?: string,
): Promise<void> {
  const conflict = await tx.tag.findFirst({
    where: {
      parentId,
      nameKey,
      isArchived: false,
      ...(exceptId ? { id: { not: exceptId } } : {}),
    },
    select: { id: true },
  });
  if (conflict) throw errors.conflict("A category with this name already exists under the selected parent.");
}

export async function createCategory(
  db: Database,
  request: AuditRequestContext,
  input: { name: { en: string; fr: string }; parentId: string | null },
): Promise<CategoryDto> {
  validateTranslatedName(input.name);
  const name = { en: input.name.en.trim(), fr: input.name.fr.trim() };
  const nameKey = nameKeyOf(name.en);
  return db.$transaction(async (tx) => {
    await assertParent(tx, input.parentId);
    await assertSiblingName(tx, input.parentId, nameKey);
    const created = await tx.tag.create({
      data: {
        nameEn: name.en,
        nameFr: name.fr,
        nameKey,
        parentId: input.parentId,
      },
    });
    await recordAudit(tx, request, {
      action: AuditAction.CATEGORY_CREATE,
      outcome: "success",
      entityType: "Tag",
      entityId: created.id,
      changes: diffFields({}, {
        "name.en": created.nameEn,
        "name.fr": created.nameFr,
        parentId: created.parentId,
      }),
    });
    const rows = await activeCategoryRows(tx);
    const byId = new Map(rows.map((row) => [row.id, row]));
    byId.set(created.id, created);
    return toDto(created, byId);
  });
}

async function assertNoCycle(
  tx: Prisma.TransactionClient,
  categoryId: string,
  parentId: string | null,
): Promise<void> {
  if (parentId === null) return;
  let cursor: string | null = parentId;
  const seen = new Set<string>();
  while (cursor) {
    if (cursor === categoryId) throw errors.validation([{ field: "parentId", message: "A category cannot be moved below itself or its descendants." }]);
    if (seen.has(cursor)) throw errors.validation([{ field: "parentId", message: "The category hierarchy contains a cycle." }]);
    seen.add(cursor);
    const parent: { parentId: string | null; isArchived: boolean } | null = await tx.tag.findUnique({
      where: { id: cursor },
      select: { parentId: true, isArchived: true },
    });
    if (!parent || parent.isArchived) throw errors.validation([{ field: "parentId", message: "The selected parent category does not exist." }]);
    cursor = parent.parentId;
  }
}

export async function updateCategory(
  db: Database,
  request: AuditRequestContext,
  id: string,
  input: CategoryMutations,
): Promise<CategoryDto> {
  if (input.name) validateTranslatedName(input.name);
  return db.$transaction(async (tx) => {
    const existing = await tx.tag.findUnique({ where: { id } });
    if (!existing || existing.isArchived) throw errors.notFound("Category");

    const nextParentId = input.parentId !== undefined ? input.parentId : existing.parentId;
    await assertParent(tx, nextParentId);
    await assertNoCycle(tx, id, nextParentId);

    const nextName = input.name
      ? { en: input.name.en.trim(), fr: input.name.fr.trim() }
      : { en: existing.nameEn, fr: existing.nameFr };
    const nextNameKey = nameKeyOf(nextName.en);
    await assertSiblingName(tx, nextParentId, nextNameKey, id);

    const updated = await tx.tag.update({
      where: { id },
      data: {
        nameEn: nextName.en,
        nameFr: nextName.fr,
        nameKey: nextNameKey,
        parentId: nextParentId,
      },
    });
    await recordAudit(tx, request, {
      action: AuditAction.CATEGORY_UPDATE,
      outcome: "success",
      entityType: "Tag",
      entityId: id,
      changes: diffFields(
        { "name.en": existing.nameEn, "name.fr": existing.nameFr, parentId: existing.parentId },
        { "name.en": updated.nameEn, "name.fr": updated.nameFr, parentId: updated.parentId },
      ),
    });
    const rows = await activeCategoryRows(tx);
    const byId = new Map(rows.map((row) => [row.id, row]));
    const updatedRow = byId.get(updated.id) ?? updated;
    return toDto(updatedRow, byId);
  });
}

export async function categoryDeletionImpact(db: Database, id: string) {
  const category = await db.tag.findUnique({
    where: { id },
    select: { id: true, isArchived: true },
  });
  if (!category || category.isArchived) throw errors.notFound("Category");

  const [products, suppliers, catalogs, children, productLinks] = await db.$transaction([
    db.productTag.count({ where: { tagId: id } }),
    db.supplierTag.count({ where: { tagId: id } }),
    db.catalogTag.count({ where: { tagId: id } }),
    db.tag.count({ where: { parentId: id, isArchived: false } }),
    db.productTag.findMany({ where: { tagId: id }, select: { productId: true } }),
  ]);
  const productIds = [...new Set(productLinks.map((link) => link.productId))];
  let uncategorizedProducts = 0;
  for (const productId of productIds) {
    const remaining = await db.productTag.count({
      where: { productId, tagId: { not: id } },
    });
    if (remaining === 0) uncategorizedProducts++;
  }
  return { products, suppliers, catalogs, uncategorizedProducts, children };
}

export async function deleteCategory(
  db: Database,
  request: AuditRequestContext,
  id: string,
): Promise<void> {
  await db.$transaction(async (tx) => {
    const existing = await tx.tag.findUnique({ where: { id } });
    if (!existing || existing.isArchived) throw errors.notFound("Category");

    const children = await tx.tag.findMany({
      where: { parentId: id, isArchived: false },
      select: { id: true, nameKey: true },
    });
    const promotedNameKeys = new Set<string>();
    for (const child of children) {
      if (promotedNameKeys.has(child.nameKey)) {
        throw errors.conflict("Sibling-name conflicts prevent deleting this category.");
      }
      promotedNameKeys.add(child.nameKey);
    }
    for (const child of children) {
      await assertSiblingName(tx, existing.parentId, child.nameKey, child.id);
    }

    await tx.tag.updateMany({
      where: { parentId: id, isArchived: false },
      data: { parentId: existing.parentId },
    });
    await tx.tag.delete({ where: { id } });
    await recordAudit(tx, request, {
      action: AuditAction.CATEGORY_DELETE,
      outcome: "success",
      entityType: "Tag",
      entityId: id,
      changes: diffFields(
        { name: { en: existing.nameEn, fr: existing.nameFr }, parentId: existing.parentId },
        { deleted: true },
      ),
    });
  });
}
