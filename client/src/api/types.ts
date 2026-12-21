export type UserRole = "admin" | "standard";

export interface CurrentUser {
  id: string;
  email: string;
  displayName: string | null;
  role: UserRole;
  isActive: boolean;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Page<T> {
  items: T[];
  total: number;
  allTotal?: number;
  pinnedTotal?: number;
  page: number;
  pageSize: number;
}

export type PinnedItemType = "catalog" | "supplier" | "product";

export interface ShareUserSummary {
  id: string;
  email: string;
  displayName: string | null;
}

export interface DashboardSharedItem {
  itemType: PinnedItemType;
  itemId: string;
  name: Translated;
  shareId: string | null;
  pinnedAt: string | null;
  sharedAt: string | null;
  sender: ShareUserSummary | null;
  note: string | null;
  hidden: boolean;
  recipients: Array<ShareUserSummary & { shareId: string; hidden: boolean }>;
}

export interface DashboardSection {
  items: DashboardSharedItem[];
  total: number;
}

export interface PinDashboard {
  pins: DashboardSection;
  received: DashboardSection;
  sent: DashboardSection;
}

export interface AuditLogSummary {
  id: string;
  occurredAt: string;
  actorUserId: string | null;
  actorEmail: string;
  action: string;
  outcome: "success" | "failure";
  entityType: string | null;
  entityId: string | null;
  ipAddress: string | null;
  requestId: string;
}

/** A translatable value: one string per locale (FR-I18N-01). */
export interface Translated {
  en: string;
  fr: string;
}

export interface TranslatedText {
  en: string | null;
  fr: string | null;
}

export interface CategoryRef {
  id: string;
  name: Translated;
}

export interface Category extends CategoryRef {
  parentId: string | null;
  path: CategoryRef[];
  catalogCount?: number;
  createdAt: string;
  updatedAt?: string;
}

export interface Tag {
  id: string;
  name: Translated;
  isArchived: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Supplier {
  id: string;
  name: string;
  street: string | null;
  city: string | null;
  stateRegion: string | null;
  postalCode: string | null;
  country: string | null;
  website: string | null;
  productCodePrefix: string | null;
  tags: Tag[];
  /** Present on list responses: whether the current user pinned this supplier. */
  pinned?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface BrandProfile {
  id: number;
  companyName: string;
  legalName: string | null;
  hasLogo: boolean;
  email: string | null;
  phone: string | null;
  website: string | null;
  street: string | null;
  city: string | null;
  stateRegion: string | null;
  postalCode: string | null;
  country: string | null;
  brandColors: {
    primary: string;
    secondary: string;
    accent: string;
  };
  brandFont: string | null;
  taxIdentifier: string | null;
  businessRegistrationId: string | null;
  showRegistrationIds: boolean;
  updatedAt: string;
}

export type BrandedCatalogStatus = "queued" | "processing" | "partial" | "completed" | "failed" | "cancelled";

export interface BrandedCatalog {
  id: string;
  supplierId: string | null;
  supplierName: string | null;
  sourceCatalogId: string;
  sourceCatalogName: string;
  version: number;
  status: BrandedCatalogStatus;
  stage: string;
  progress: number;
  estimatedCost: number | null;
  costCap: number | null;
  actualCost: number | null;
  processingError: string | null;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  outputs: { pdf: boolean; productsCsv: boolean; reportCsv: boolean };
  pageCount: number;
  productCount: number;
}

export interface BrandedCatalogEstimate {
  catalogId: string;
  pageCount: number;
  estimatedCost: number | null;
  defaultCostCap: number | null;
  cloudProcessingEnabled: boolean;
  brandProfileConfigured: boolean;
  supplierAssigned: boolean;
  withinPageLimit: boolean;
}

export interface SupplierContact {
  id: string;
  supplierId: string;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  phoneNumber: string | null;
  weChatId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SupplierAsset {
  id: string;
  supplierId: string;
  originalFileName: string;
  mimeType: string;
  sizeBytes: number;
  title: string | null;
  description: string | null;
  uploadedById: string | null;
  uploadedByName: string | null;
  createdAt: string;
}

export interface Catalog {
  id: string;
  supplierId: string | null;
  tags: Tag[];
  name: string;
  version: string | null;
  originalFileName: string;
  mimeType: string;
  sizeBytes: number;
  uploadedById: string | null;
  analysisStatus: CatalogAnalysisStatus;
  /** Present on list responses: whether the current user pinned this catalog. */
  pinned?: boolean;
  createdAt: string;
  updatedAt: string;
}

export type CatalogAnalysisStatus = "not_processed" | "queued" | "batch_queued" | "processing" | "metadata_only" | "processed" | "failed";

export type CatalogBatchRunStatus = "pending" | "processing" | "completed" | "completed_with_errors" | "failed";

export interface CatalogBatchRun {
  id: string;
  status: CatalogBatchRunStatus;
  createdAt: string;
  completedAt: string | null;
  createdByEmail: string;
  totalCatalogs: number;
  totalJobs: number;
  completedJobs: number;
  failedJobs: number;
  chunks: { prompt: "supplier" | "tags"; status: string }[];
}

export interface RecentCatalogView {
  id: string;
  name: string;
  version: string | null;
  supplierName: string | null;
  analysisStatus: CatalogAnalysisStatus;
  viewedAt: string;
}

export interface CatalogExtractionAttribute {
  name: string;
  value: string;
  confidence: number | null;
  sourcePage: number;
}

export interface CatalogProductCandidate {
  sku: string | null;
  name: string;
  description: string | null;
  productType?: {
    en: string;
    fr: string;
    sourcePageNumbers: number[];
    excerpt: string;
    confidence: number;
  } | null;
  categories: string[];
  attributes: CatalogExtractionAttribute[];
  source: { pageNumbers: number[]; excerpt: string };
  confidence: { overall: number | null; name: number | null; sku: number | null; attributes: number | null };
  validationStatus: "pending";
}

export interface CatalogExtractionResults {
  products: CatalogProductCandidate[];
  supplier?: { name: string; sourcePage: number; excerpt: string } | null;
  suggestedAttributeFields: { name: string; type: "text" }[];
  pages: { pageNumber: number; textSource: "pdf" | "ocr" | "gemini"; confidence: number | null }[];
}

export interface CatalogExtractionJob {
  jobId: string;
  prompt: "supplier" | "tags";
  status: CatalogAnalysisStatus;
  stage: string;
  progress: number;
  currentPage: number;
  totalPages: number;
  productsIdentified: number;
  error: string | null;
  results: CatalogExtractionResults | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CatalogExtraction {
  analysisStatus: CatalogAnalysisStatus;
  job: CatalogExtractionJob | null;
  supplierJobId: string | null;
  matchingSupplier: { id: string; name: string } | null;
}

export interface AnalysisEvidence {
  pageNumber: number;
  excerpt: string;
}

export interface SupplierFieldEvidence {
  value: string;
  pageNumber: number;
  excerpt: string;
}

export interface CatalogSupplierReview {
  jobId: string;
  supplier: {
    name: SupplierFieldEvidence | null;
    address: {
      street: SupplierFieldEvidence | null;
      city: SupplierFieldEvidence | null;
      stateRegion: SupplierFieldEvidence | null;
      postalCode: SupplierFieldEvidence | null;
      country: SupplierFieldEvidence | null;
    };
    website: SupplierFieldEvidence | null;
    email: SupplierFieldEvidence | null;
    phone: SupplierFieldEvidence | null;
    contactMethods: { type: string; label: string; value: SupplierFieldEvidence }[];
    additionalDetails: { label: string; value: SupplierFieldEvidence }[];
    contacts: { name: SupplierFieldEvidence; role: SupplierFieldEvidence | null }[];
  } | null;
  exactMatch: { id: string; name: string } | null;
}

export interface CatalogTagReview {
  jobId: string;
  catalogTags: (Tag & {
    confidence: number | null;
    evidence: AnalysisEvidence[];
    existing: { id: string; nameEn: string; nameFr: string; nameKey: string } | null;
  })[];
  products: {
    name: string;
    evidence: AnalysisEvidence[];
    existingProduct: { id: string; nameEn: string; nameFr: string } | null;
    tags: (Tag & {
      confidence: number;
      evidence: AnalysisEvidence[];
      existing: { id: string; nameEn: string; nameFr: string; nameKey: string } | null;
    })[];
  }[];
}

/** A catalog joined with its supplier summary, as returned by the global catalogs list. */
export interface CatalogWithSupplier extends Catalog {
  supplierName: string | null;
  supplierCategoryNames: string[];
  pinned: boolean;
}

export type AttributeDataType = "text" | "number" | "decimal" | "boolean" | "date" | "select";

export interface AttributeOption {
  id: string;
  label: Translated;
  sortOrder: number;
}

export interface AttributeField {
  id: string;
  name: Translated;
  code: string;
  dataType: AttributeDataType;
  unit: string | null;
  isRequired: boolean;
  isArchived: boolean;
  sortOrder: number;
  options: AttributeOption[];
  hasValues: boolean;
  shared?: boolean;
}

export interface AttributeSetSummary {
  id: string;
  name: Translated;
  fieldCount: number;
  productCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface AttributeSetDetail {
  id: string;
  name: Translated;
  createdAt: string;
  updatedAt: string;
  fields: AttributeField[];
}

export type AttributeValue = string | number | boolean | null;

export interface ProductImageMetadata {
  id: string;
  mimeType: string;
  sizeBytes: number;
  sourceCatalogId: string | null;
  sourcePageNumber: number | null;
  createdAt: string;
}

export interface ProductSummary {
  id: string;
  supplierId: string;
  supplierName: string;
  name: Translated;
  productType: Translated | null;
  supplierSku: string | null;
  productCode: string | null;
  minQuantity: number | null;
  cost: string | null;
  currency: string | null;
  images: ProductImageMetadata[];
  /** Compatibility field for clients still using the former single-image API. */
  image: { mimeType: string; sizeBytes: number } | null;
  tags: Tag[];
  attributeSet: { id: string; name: Translated } | null;
  catalogSource: {
    id: string;
    name: string;
    version: string | null;
    pageNumbers: number[];
  } | null;
  /** Present on list responses: whether the current user pinned this product. */
  pinned?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ProductAttributeValue {
  fieldId: string;
  code: string;
  name: Translated;
  dataType: AttributeDataType;
  unit: string | null;
  isArchived: boolean;
  value: AttributeValue;
  optionLabel: Translated | null;
}

export interface ProductDetail extends ProductSummary {
  description: TranslatedText;
  attributeValues: ProductAttributeValue[];
  brandedCatalogReferences: Array<{
    brandedCatalogId: string;
    version: number;
    sourcePageNumbers: number[];
    generatedPageNumbers: number[];
  }>;
}

export interface AppSettings {
  defaultCurrency: string;
  maxUploadMb: number;
  catalogExtractionEnabled: boolean;
  catalogBatchEnabled: boolean;
  brandedCatalogEnabled: boolean;
  brandedCatalogMaxCostUsd: number | null;
  currencies: string[];
}

export interface AuditLogDetail extends AuditLogSummary {
  changes: Record<string, { before: unknown; after: unknown }> | null;
}
