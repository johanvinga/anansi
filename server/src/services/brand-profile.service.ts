import { z } from "zod";
import type { AssetDeps } from "./asset.service.js";
import { errors } from "../errors.js";
import { readPrivateImage } from "../lib/read-private-image.js";
import { validateProductImage } from "../lib/product-image.js";
import { AuditAction, diffFields, recordAudit, type AuditRequestContext } from "./audit.service.js";
import { commitStagedImage, discardStagedImage, queueStoredFileRemoval, stageImage } from "./stored-file-cleanup.js";

const brandColorsSchema = z.object({
  primary: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  secondary: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  accent: z.string().regex(/^#[0-9a-fA-F]{6}$/),
}).strict();

export const brandProfileInputSchema = z.object({
  companyName: z.string().trim().min(1).max(200),
  legalName: z.string().trim().max(200).nullish(),
  email: z.string().trim().email().max(254).nullish(),
  phone: z.string().trim().max(50).nullish(),
  website: z.string().trim().max(500).nullish(),
  street: z.string().trim().max(200).nullish(),
  city: z.string().trim().max(100).nullish(),
  stateRegion: z.string().trim().max(100).nullish(),
  postalCode: z.string().trim().max(20).nullish(),
  country: z.string().trim().max(100).nullish(),
  brandColors: brandColorsSchema,
  brandFont: z.string().trim().max(100).nullish(),
  taxIdentifier: z.string().trim().max(100).nullish(),
  businessRegistrationId: z.string().trim().max(100).nullish(),
  showRegistrationIds: z.boolean(),
});

export type BrandProfileInput = z.infer<typeof brandProfileInputSchema>;

const brandProfileSelect = {
  id: true,
  companyName: true,
  legalName: true,
  logoStorageKey: true,
  logoMimeType: true,
  logoSizeBytes: true,
  email: true,
  phone: true,
  website: true,
  street: true,
  city: true,
  stateRegion: true,
  postalCode: true,
  country: true,
  brandColors: true,
  brandFont: true,
  taxIdentifier: true,
  businessRegistrationId: true,
  showRegistrationIds: true,
  updatedAt: true,
};

function colorsFromJson(value: unknown): BrandProfileInput["brandColors"] {
  const parsed = brandColorsSchema.safeParse(value);
  if (!parsed.success) throw new Error("Stored brand profile colors are invalid.");
  return parsed.data;
}

function toBrandProfileDto(row: {
  id: number;
  companyName: string;
  legalName: string | null;
  logoStorageKey: string | null;
  email: string | null;
  phone: string | null;
  website: string | null;
  street: string | null;
  city: string | null;
  stateRegion: string | null;
  postalCode: string | null;
  country: string | null;
  brandColors: unknown;
  brandFont: string | null;
  taxIdentifier: string | null;
  businessRegistrationId: string | null;
  showRegistrationIds: boolean;
  updatedAt: Date;
}) {
  return {
    id: row.id,
    companyName: row.companyName,
    legalName: row.legalName,
    hasLogo: row.logoStorageKey !== null,
    email: row.email,
    phone: row.phone,
    website: row.website,
    street: row.street,
    city: row.city,
    stateRegion: row.stateRegion,
    postalCode: row.postalCode,
    country: row.country,
    brandColors: colorsFromJson(row.brandColors),
    brandFont: row.brandFont,
    taxIdentifier: row.taxIdentifier,
    businessRegistrationId: row.businessRegistrationId,
    showRegistrationIds: row.showRegistrationIds,
    updatedAt: row.updatedAt.toISOString(),
  };
}

function profileSnapshot(row: ReturnType<typeof toBrandProfileDto>): Record<string, unknown> {
  return {
    companyName: row.companyName,
    legalName: row.legalName,
    hasLogo: row.hasLogo,
    email: row.email,
    phone: row.phone,
    website: row.website,
    street: row.street,
    city: row.city,
    stateRegion: row.stateRegion,
    postalCode: row.postalCode,
    country: row.country,
    brandColors: row.brandColors,
    brandFont: row.brandFont,
    taxIdentifier: row.taxIdentifier,
    businessRegistrationId: row.businessRegistrationId,
    showRegistrationIds: row.showRegistrationIds,
  };
}

export async function getBrandProfile(deps: AssetDeps, request: AuditRequestContext) {
  const row = await deps.db.brandProfile.findUnique({ where: { id: 1 }, select: brandProfileSelect });
  await recordAudit(deps.db, request, {
    action: AuditAction.BRAND_PROFILE_VIEW,
    outcome: "success",
    entityType: "BrandProfile",
    entityId: "1",
  });
  return row ? toBrandProfileDto(row) : null;
}

export async function saveBrandProfile(
  deps: AssetDeps,
  request: AuditRequestContext,
  input: BrandProfileInput,
) {
  return deps.db.$transaction(async (tx) => {
    const existing = await tx.brandProfile.findUnique({ where: { id: 1 }, select: brandProfileSelect });
    const row = await tx.brandProfile.upsert({
      where: { id: 1 },
      create: {
        id: 1,
        companyName: input.companyName,
        legalName: input.legalName || null,
        email: input.email || null,
        phone: input.phone || null,
        website: input.website || null,
        street: input.street || null,
        city: input.city || null,
        stateRegion: input.stateRegion || null,
        postalCode: input.postalCode || null,
        country: input.country || null,
        brandColors: input.brandColors,
        brandFont: input.brandFont || null,
        taxIdentifier: input.taxIdentifier || null,
        businessRegistrationId: input.businessRegistrationId || null,
        showRegistrationIds: input.showRegistrationIds,
        updatedAt: new Date(),
      },
      update: {
        companyName: input.companyName,
        legalName: input.legalName || null,
        email: input.email || null,
        phone: input.phone || null,
        website: input.website || null,
        street: input.street || null,
        city: input.city || null,
        stateRegion: input.stateRegion || null,
        postalCode: input.postalCode || null,
        country: input.country || null,
        brandColors: input.brandColors,
        brandFont: input.brandFont || null,
        taxIdentifier: input.taxIdentifier || null,
        businessRegistrationId: input.businessRegistrationId || null,
        showRegistrationIds: input.showRegistrationIds,
      },
      select: brandProfileSelect,
    });
    const dto = toBrandProfileDto(row);
    const changes = diffFields(existing ? profileSnapshot(toBrandProfileDto(existing)) : {}, profileSnapshot(dto));
    if (changes) {
      await recordAudit(tx, request, {
        action: AuditAction.BRAND_PROFILE_UPDATE,
        outcome: "success",
        entityType: "BrandProfile",
        entityId: "1",
        changes,
      });
    }
    return dto;
  });
}

export async function uploadBrandLogo(
  deps: AssetDeps,
  request: AuditRequestContext,
  buffer: Buffer,
  mimeType: string,
) {
  await validateProductImage(buffer, mimeType);
  const key = await stageImage(deps.db, deps.storage, buffer, mimeType);
  try {
    return await deps.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM brand_profiles WHERE id = 1 FOR UPDATE`;
      const existing = await tx.brandProfile.findUnique({ where: { id: 1 }, select: brandProfileSelect });
      if (!existing) throw errors.conflict("Save the brand profile before uploading its logo.");
      const row = await tx.brandProfile.update({
        where: { id: 1 },
        data: { logoStorageKey: key, logoMimeType: mimeType, logoSizeBytes: buffer.length },
        select: brandProfileSelect,
      });
      await commitStagedImage(tx, key);
      if (existing.logoStorageKey) await queueStoredFileRemoval(tx, existing.logoStorageKey);
      await recordAudit(tx, request, {
        action: AuditAction.BRAND_PROFILE_UPDATE,
        outcome: "success",
        entityType: "BrandProfile",
        entityId: "1",
        changes: diffFields(
          { hasLogo: existing.logoStorageKey !== null },
          { hasLogo: true },
        ),
      });
      return toBrandProfileDto(row);
    });
  } catch (error) {
    await discardStagedImage(deps.db, key);
    throw error;
  }
}

export async function prepareBrandLogo(deps: AssetDeps, request: AuditRequestContext) {
  const row = await deps.db.brandProfile.findUnique({
    where: { id: 1 },
    select: { logoStorageKey: true, logoMimeType: true, logoSizeBytes: true },
  });
  if (!row?.logoStorageKey || !row.logoMimeType || row.logoSizeBytes === null) {
    throw errors.notFound("Brand logo");
  }
  const buffer = await readPrivateImage(deps.storage, row.logoStorageKey, row.logoSizeBytes);
  await recordAudit(deps.db, request, {
    action: AuditAction.BRAND_PROFILE_VIEW,
    outcome: "success",
    entityType: "BrandProfile",
    entityId: "1",
  });
  return { mimeType: row.logoMimeType, sizeBytes: row.logoSizeBytes, buffer };
}
