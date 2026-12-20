# Catalog-to-Price-List Workflow: Proposed Specification

Status: **proposal for review; not implemented**. [SPEC.md](../SPEC.md) remains
the source of truth for implemented requirements. API shapes, table names, and
operational limits below are proposed design choices to confirm before
implementation.

---

## 1. Goal & End-to-End Workflow

Streamline the sourcing loop from discovering items in a supplier PDF catalog to
getting priced products into the database:

1. **Select & Capture from Catalog:** While viewing a catalog in the
   [CatalogWorkspace](../client/src/features/catalogs/catalog-workspace.tsx), an
   admin can either run on-demand AI extraction on specific PDF page(s) (with
   candidate product images) or quick-add products manually without requiring a
   price yet.
2. **Draft Supplier Price-List Request:** Select newly created or existing
   unpriced products for a supplier and generate a ready-to-send price request
   message (email / WeChat / WhatsApp) in English, French, or both, optionally
   accompanied by a pre-filled Excel/CSV request template. In Phase 2, admins
   can also send price or catalog requests from a shared connected mailbox and
   track the conversation and replies.
3. **Analyze Received Price Lists (Excel / CSV):** Upload a supplier's CSV or
   Excel price list (or ingest it via a connected Mailbox API in Phase 2). The
   system parses sheets, maps columns, validates prices/currencies/MOQs, and
   matches rows to the supplier's products.
4. **Update Prices & Store Unmatched SKUs:** Admins review a side-by-side diff
   and apply updates to matched products in a single audited transaction.
   Unmatched SKUs can be ignored, manually linked to an existing product, or
   saved into a **Supplier SKU Price Book** so that whenever those products are
   created later, the app offers a 1-click optional price association.

---

## 2. Guiding Principles & Alignment with Existing Architecture

- **Human-in-the-loop by default:** AI extraction and spreadsheet parsing
  produce unverified suggestions. MVP never creates products or mutates prices
  without explicit admin confirmation.
- **Lean tracking (Audit-first):** Product updates mutate `Product.cost`,
  `Product.currency`, and `Product.minQuantity` directly and write transactional
  `AuditLog` entries with before/after values and the source file ID. No heavy
  RFQ state machine or full historical price ledger is introduced in MVP.
- **Reuse existing primitives:**
  - `Product` already supports nullable `cost`, `currency`, `minQuantity`, plus
    `sourceCatalogId`, `sourcePageNumbers`, and `ProductImage`.
  - `SupplierContact` already stores `firstName`, `lastName`, `email`,
    `phoneNumber`, and `weChatId`.
  - `SupplierAsset` already accepts spreadsheets and CSVs in private storage.
  - Server already includes `pdfjs-dist`, `@napi-rs/canvas`, `@google/genai`,
    BullMQ/Redis, and the 8 req/min Gemini rate limiter (`FR-CLG-12`).
- **Roles & security:** Only `admin` users can extract products, draft/export
  supplier price requests, upload/apply price lists, or edit the Supplier SKU
  Price Book. In Phase 2, all authenticated users may connect their own
  mailboxes and view shared mailbox conversations; only admins may send or reply.
  Allowing standard users to connect a mailbox is a proposed exception to
  `SPEC.md`'s read-only rule and requires approval before implementation.
  Standard users otherwise retain read-only access. All routes follow `/api/v1`
  session guards, CSRF `Origin` checks, and private file storage rules.

---

## 3. Stage 1 — Catalog Product Selection, Page Extraction & Images

### 3.1 On-Demand Page-Level AI Extraction

Rather than running expensive whole-PDF product extraction on every upload
(disabled under `FR-CLG-10`), admins trigger extraction on the exact pages they
are viewing inside `CatalogWorkspace`.

| ID | Requirement |
|---|---|
| FR-CXP-01 | In `CatalogWorkspace`, an admin may select the current page or a bounded page range (default max **5 pages** per request) and click **Extract products from page(s)**. |
| FR-CXP-02 | The server renders only the requested 1-based physical PDF pages using `pdfjs-dist` + `@napi-rs/canvas` (bounded resolution) and sends those page images to Gemini through the existing rate limiter (`FR-CLG-12`). |
| FR-CXP-03 | Extraction returns structured product candidates: `nameEn`, `nameFr` (defaulting to `nameEn`), `supplierSku`, `descriptionEn`/`descriptionFr`, optional detected `cost`/`currency`/`minQuantity`, detected attribute key/values, `sourcePageNumbers`, and candidate image regions/bounding boxes on those pages. |
| FR-CXP-04 | Candidate images are cropped/extracted server-side and stored privately under a job-scoped prefix, following the safety rules in [catalog-product-images.md](./catalog-product-images.md) (JPEG/PNG/WebP, max 5 MiB, bounded decoded pixel count, opaque candidate IDs). Image extraction failures degrade gracefully with a warning and do not discard product candidates. |
| FR-CXP-05 | Extraction runs asynchronously (or with live progress polling) and never blocks PDF viewing. Results are displayed in a review panel/dialog alongside the catalog. |

### 3.2 Candidate Review, Quick-Add & Bulk Product Creation

| ID | Requirement |
|---|---|
| FR-CXP-06 | The review UI lists extracted candidates with checkboxes, editable fields (`nameEn`, `nameFr`, `supplierSku`, `description`, optional `cost`/`currency`/`minQuantity`), candidate image picker (select one or none), and duplicate-SKU detection against existing products of the catalog's supplier. |
| FR-CXP-07 | Relax `FR-PRD-02` for products created from `CatalogWorkspace` (both quick-add and page extraction): `cost`, `currency`, and `minQuantity` may be left empty so users can capture catalog items first and price them after receiving the supplier's price list. Products with `cost == null` display a clear **"Price pending"** badge in lists and filters. |
| FR-CXP-08 | When an admin enters or extracts a `supplierSku` for a catalog's supplier, the UI automatically checks the **Supplier SKU Price Book** (Section 6) and, if a match exists, offers a 1-click **"Apply stored price"** action without overwriting user input automatically. |
| FR-CXP-09 | Admins may click **Create selected products** (bulk transactional creation with per-item audit entries, copying selected candidate images into private `ProductImage` storage) and/or **Create & Request Prices**, which creates the selected products and immediately opens the Stage 2 Price Request Composer pre-loaded with those products. |
| FR-CXP-10 | A catalog must have a confirmed `supplierId` before products can be created from it. If the catalog is unassigned, the UI prompts the admin to assign or create a supplier first (`FR-CLG-13`). |

---

## 4. Stage 2 — Supplier Price-List Communication Assistant

Help admins write accurate, polite, bilingual price-list requests quickly—whether
sent by email, WeChat, or WhatsApp—while encouraging suppliers to reply in a
structured format.

### 4.1 Entry Points & Product Selection

| ID | Requirement |
|---|---|
| FR-MSG-01 | Admins can launch the **Request Price List** dialog from: (a) `CatalogWorkspace` after selecting/creating products, (b) Supplier Detail → **Products** tab (multi-select rows or quick-select *"All unpriced products"*), and (c) the Global Products list when all selected products belong to the same supplier. |
| FR-MSG-02 | The composer pre-loads the supplier's `SupplierContact` list. Contacts with an `email` can be selected as email recipients (`To` / `CC`). Contacts with only phone/WeChat ID are shown with a copy-friendly indicator so the generated message can be pasted into WeChat/WhatsApp. |

### 4.2 Message Generation & Templates

| ID | Requirement |
|---|---|
| FR-MSG-03 | The composer generates a deterministic subject and message body locally (zero AI latency/quota required) using: supplier name, selected contact name, catalog name/version (when products share a `sourceCatalogId`), and a clean product list (`Supplier SKU`, `Product Name`, `Catalog & Page #`, optional target quantity). |
| FR-MSG-04 | Admins can configure: **Language** (`en`, `fr`, or bilingual `en + fr`), **Tone** (`professional`, `concise`, `follow_up`), and optional **Inquiry Options** checkboxes (request MOQ, lead time, Incoterms FOB/EXW, preferred currency, volume pricing tiers, quote validity date). |
| FR-MSG-05 | Optional **Polish / Translate with AI** button (when Gemini is enabled) refines the user's edited draft or translates it into another language (e.g., Simplified Chinese for WeChat/email) while preserving every SKU and page reference verbatim. |

### 4.3 Export, Delivery & Request Template

| ID | Requirement |
|---|---|
| FR-MSG-06 | MVP delivery actions (no SMTP infrastructure required): (a) **Copy message** (plain text + markdown/rich table for email/WeChat/WhatsApp), (b) **Open in mail client** (`mailto:` with graceful fallback notice if body exceeds safe URL length), and (c) **Download `.eml` draft** pre-filled with `To`, `Subject`, and body. |
| FR-MSG-07 | **Download Price Request Sheet (`.xlsx` / `.csv`):** Generates a clean spreadsheet pre-populated with the selected products (`Supplier SKU`, `Product Name`, `Catalog Reference`, `Page`, `Target Qty`) plus empty supplier-fill columns (`Unit Price`, `Currency (ISO 4217)`, `MOQ`, `Notes`). Exported CSV cells are sanitized against spreadsheet formula injection (`=`, `+`, `-`, `@`). |
| FR-MSG-08 | Generating/exporting a price request writes an `AuditLog` entry (`SUPPLIER_PRICE_REQUEST_DRAFT`) recording supplier ID, selected contact IDs, product IDs, language, and export format (never logging sensitive tokens or credentials). |

---

## 5. Stage 3 — Price List Analysis (Excel / CSV)

Supplier price lists vary wildly in structure. The parser combines deterministic
spreadsheet reading with optional AI-assisted column/header detection, followed
by mandatory admin confirmation of the mapping before matching.

### 5.1 Upload & File Security

| ID | Requirement |
|---|---|
| FR-PRC-01 | From Supplier Detail → **Products** or **Assets** tab (or a dedicated **Import Price List** button on the supplier page), an admin can upload `.csv`, `.xlsx`, or `.xls` files (configurable max size, default 25 MiB). |
| FR-PRC-02 | The uploaded file is saved privately as a `SupplierAsset` for that supplier (reusing `FR-AST-04` and `FR-AST-08`) so the original price list is retained for auditability and future download. |
| FR-PRC-03 | Server-side parsing enforces strict resource limits: max row count (e.g., 10,000 rows), max column count (e.g., 100 columns), max decompressed `.xlsx` XML size (zip-bomb protection), and reads evaluated cell **values** only (never executing macros or formulas). |

### 5.2 Sheet Detection & Column Mapping

| ID | Requirement |
|---|---|
| FR-PRC-04 | For multi-sheet workbooks, the parser lists all sheets with row/column counts and auto-selects the most likely price sheet; the admin may switch sheets at any time. |
| FR-PRC-05 | The parser inspects the first 30 rows to detect the **header row** (skipping company banners/logos/blank rows) and suggests column mappings for: `SKU` (required), `Unit Cost` (required), `Currency` (column or sheet-level default), `MOQ / Min Quantity` (optional), `Product Name` (optional), and `Notes / Tier` (optional). |
| FR-PRC-06 | Heuristics run first (matching common EN/FR/CN headers like `SKU`, `Item No`, `Réf`, `Price`, `FOB`, `Prix`, `MOQ`, `Qty`, `Currency`, `Devise`, as well as the app's own exported request template from `FR-MSG-07`). When headers are ambiguous and Gemini is enabled, an optional **Auto-detect layout with AI** action sends only a small redacted sample (first ~20 rows) to suggest the header row, currency, and column mapping. |
| FR-PRC-07 | The admin always sees a preview of the first 10 parsed rows with the active column mapping and can adjust the header row, column assignments, and a **Default Currency (ISO 4217)** (for sheets that declare currency once in a title, e.g., *"All prices in USD"*). |

### 5.3 Normalization, Validation & SKU Matching

| ID | Requirement |
|---|---|
| FR-PRC-08 | **Value normalization:** Costs parse both `.` and `,` decimal separators, strip inline currency symbols/codes (`$`, `€`, `£`, `¥`, `USD`, `EUR`, `RMB`/`CNY`) to infer per-row currency when unambiguous, and validate `cost >= 0` with up to 2 decimal places (rounding/warning clearly if the file has 3–4 decimals). `minQuantity` validates as integer `>= 0`. |
| FR-PRC-09 | **SKU matching (scoped to the selected supplier):** (a) **Exact match** on `skuKey = lower(trim(sku))`, (b) **Suggested / fuzzy match** when stripping spaces, hyphens, underscores, or leading zeros matches an existing product (e.g., `AB-0100` ↔ `AB100`), requiring explicit admin confirmation, and (c) **Unmatched** when no existing product matches. |
| FR-PRC-10 | **Conflict & anomaly detection:** Flag rows with: (a) **Duplicate SKUs** in the same sheet (common with tiered volume pricing—admin picks which tier to apply or skips), (b) **Currency mismatch** against a product's current currency, (c) **Large price delta** (e.g., >50% increase or decrease), and (d) invalid/missing cost or currency. |

---

## 6. Stage 4 — Review, Price Updates & Supplier SKU Price Book

### 6.1 Side-by-Side Review & Transactional Apply

| ID | Requirement |
|---|---|
| FR-PRC-11 | The review screen organizes parsed rows into three filterable groups: **Matched Products**, **Needs Review / Conflicts** (fuzzy matches, duplicate tiers, validation issues), and **Unmatched SKUs**. |
| FR-PRC-12 | For each matched product, show: Product Name & SKU, Current (`cost`, `currency`, `minQuantity`), New (`cost`, `currency`, `minQuantity`), % delta, warnings, and an include/exclude checkbox. Provide bulk toggles: *"Select all exact matches"*, *"Only unpriced products"*, and *"Skip rows with currency changes"*. |
| FR-PRC-13 | For each **Unmatched SKU**, the admin can choose one of three actions (with **Save to Price Book** as the default for valid rows): (a) **Save to Supplier SKU Price Book**, (b) **Manually link** to an existing product of this supplier (optionally updating that product's price), or (c) **Ignore**. |
| FR-PRC-14 | Clicking **Apply** executes all selected product price updates and Supplier SKU Price Book upserts inside a **single database transaction**. Every updated `Product` writes an `AuditLog` entry (`PRODUCT_UPDATE` or `PRODUCT_PRICE_IMPORT_UPDATE`) with before/after `cost`, `currency`, `minQuantity`, and `sourceAssetId`. Price Book changes are audited via `SUPPLIER_SKU_PRICE_UPSERT`. |

### 6.2 Supplier SKU Price Book (Deferred Association for Future Products)

This solves a common real-world problem: a supplier sends a 500-SKU price list
when only 15 products exist in the catalog database today. Rather than discarding
the other 485 prices or polluting `products` with unreviewed items, they are
stored per supplier and offered automatically whenever matching products are
added later.

| ID | Requirement |
|---|---|
| FR-SPB-01 | Each supplier has a **Price Book** storing the latest known price per `(supplierId, skuKey)`: `supplierSku`, `productName` (optional label from the sheet), `cost`, `currency`, `minQuantity`, `notes`, `sourceAssetId` (nullable FK to `SupplierAsset`, `onDelete: SetNull`), `sourceFileName`, and `updatedAt`. |
| FR-SPB-02 | Supplier Detail includes a **Price Book** tab (or section) listing stored SKU prices with search (by SKU/name), pagination, linked-product indicator (whether a `Product` with that `skuKey` already exists), source file link, and admin-only edit/delete actions. Standard users have read-only access. |
| FR-SPB-03 | **Optional association on product creation:** In both `ProductForm` (manual creation) and the Stage 1 Catalog Workspace extraction review, when `supplierId` and `supplierSku` are present, the client looks up exact and normalized matches in `SupplierSkuPrice`. If found, a non-blocking suggestion displays the stored `cost`, `currency`, `minQuantity`, and source file date with a 1-click **Apply price** button. |
| FR-SPB-04 | **Bulk association for existing unpriced products:** On the Supplier Detail page, admins have a **"Match unpriced products from Price Book"** action that previews any unpriced products whose `skuKey` exists in `SupplierSkuPrice` and lets the admin apply them in one audited transaction. |
| FR-SPB-05 | Deleting a `SupplierAsset` does not delete `SupplierSkuPrice` rows (`sourceAssetId` becomes `null`, while `sourceFileName` remains for display). Deleting a `Supplier` cascades its `SupplierSkuPrice` rows (audited with cascade count, matching `FR-SCT-09`). |

---

## 7. Phase 2 — Shared Mailboxes & Automated Price-List Ingestion

Once the manual CSV/Excel upload and matching engine (Stages 3–4) are proven in
production, add shared supplier email conversations and an automated mailbox
ingestion worker that feeds into the same parser and matching engine. Each
authenticated user may connect their own mailbox; every connected mailbox is
automatically shared with all authenticated app users.

### 7.1 Connection, Sharing & Conversations

| ID | Requirement |
|---|---|
| FR-MBX-01 | Each authenticated user may connect their own mailbox using OAuth2. Support **Zoho Mail**; Microsoft Graph and Gmail API are future provider options. Use server-side authorization with least-privilege scopes, a validated OAuth state, and provider-specific regional endpoints. Client secrets and encryption keys use server-side secrets; refresh tokens are encrypted at rest and never exposed to the client or logs. |
| FR-MBX-08 | Every connected mailbox is automatically shared with all authenticated app users, including future users. Before authorizing, clearly warn the connecting user that mailbox contents synchronized into the app will be visible to all authenticated users and that any admin can send as that mailbox. A dedicated sourcing mailbox is recommended. |
| FR-MBX-09 | Admins and standard users can view shared mailboxes and their synchronized messages, threads, and attachments. Admins can compose and send price and catalog requests and reply using any connected mailbox; standard users cannot send or reply. The server enforces these permissions. |
| FR-MBX-10 | Show requests and their replies in a shared conversation view linked to the supplier where known, including mailbox, sender, recipients, timestamps, and delivery or sync errors. Track whether a request was sent and whether a reply was received; do not mark a request sent until the provider confirms acceptance. Avoid duplicate sends on retries and surface uncertain outcomes for review. |
| FR-MBX-11 | Record who connected each mailbox. Admins can disconnect a mailbox; disconnecting stops sync and sending and revokes provider access where supported. Show connection, authorization, and sync failures to admins. Log connection, disconnection, message views, sends, replies, and attachment downloads without logging credentials or message contents. |

### 7.2 Ingestion Pipeline

| ID | Requirement |
|---|---|
| FR-MBX-02 | A BullMQ scheduled worker synchronizes incoming and sent messages (or processes webhook notifications) on a configurable interval. Use a provider cursor or equivalent and a mailbox-scoped provider message ID to make processing idempotent without relying on unread state. |
| FR-MBX-03 | **Sender matching:** Match the message's `From` address case-insensitively against `SupplierContact.email` as a routing hint, not proof of identity. If multiple suppliers share a contact email (or no contact matches), do not guess—stage the email in an **"Unassigned Inbox Imports"** queue for admin triage. |
| FR-MBX-04 | **Attachment processing:** Filter attachments for `.csv`, `.xlsx`, `.xls` (respecting size and zip-bomb limits from `FR-PRC-03`). Save valid attachments privately as `SupplierAsset` records for the matched supplier and run the Stage 3 deterministic parser + matching engine. |
| FR-MBX-12 | Admins can review and explicitly add a received PDF catalog to the supplier's catalogs using existing PDF validation and private storage rules. Receiving an attachment alone does not create a catalog or products. |

### 7.3 Security & Auto-Update Guardrails

Email `From` headers can be spoofed, and supplier spreadsheets can contain
formatting mistakes (e.g., carton price instead of unit price). Therefore:

| ID | Requirement |
|---|---|
| FR-MBX-05 | **Default mode — Stage for Review:** Parsed mailbox attachments create a `PendingPriceImport` record visible in a Dashboard/Supplier notification badge. An admin opens the exact same Stage 4 review screen and clicks **Apply** (or **Dismiss**). |
| FR-MBX-06 | **Optional Auto-Apply policy (off by default, opt-in per supplier or global):** When enabled, the worker may automatically apply updates **only** when all of the following pass: (a) email passed SPF/DKIM/DMARC authentication headers (where provided by the mailbox API), (b) sender matches a unique `SupplierContact.email`, (c) exact `skuKey` match, (d) no duplicate SKU rows in the sheet, (e) currency is ISO 4217 and matches the product's existing currency (or the product is currently unpriced), and (f) price delta is within a configurable threshold (e.g., `±30%`). Any row failing a guardrail is held for manual review rather than silently skipped or forced. |
| FR-MBX-07 | Unmatched SKUs from verified mailbox price lists may automatically upsert into `SupplierSkuPrice` (since that table does not alter live `Product` records), audited under a system actor (`system@mailbox-ingestion`) with the email `messageId` and `sourceAssetId`. |

---

## 8. Proposed Data Model Additions

Minimal additions to [schema.prisma](../server/prisma/schema.prisma):

```prisma
model SupplierSkuPrice {
  id             String   @id @default(uuid()) @db.Uuid
  supplierId     String   @map("supplier_id") @db.Uuid
  supplierSku    String   @map("supplier_sku") @db.VarChar(100)
  /// Lowercased trimmed SKU; unique per supplier.
  skuKey         String   @map("sku_key") @db.VarChar(100)
  productName    String?  @map("product_name") @db.VarChar(200)
  cost           Decimal  @db.Decimal(12, 2)
  currency       String   @db.Char(3)
  minQuantity    Int?     @map("min_quantity")
  notes          String?  @db.VarChar(500)
  sourceAssetId  String?  @map("source_asset_id") @db.Uuid
  sourceFileName String?  @map("source_file_name") @db.VarChar(255)
  createdAt      DateTime @default(now()) @map("created_at") @db.Timestamptz(6)
  updatedAt      DateTime @updatedAt @map("updated_at") @db.Timestamptz(6)

  supplier    Supplier       @relation(fields: [supplierId], references: [id], onDelete: Cascade)
  sourceAsset SupplierAsset? @relation(fields: [sourceAssetId], references: [id], onDelete: SetNull)

  @@unique([supplierId, skuKey])
  @@index([supplierId, updatedAt(sort: Desc)])
  @@map("supplier_sku_prices")
}
```

**Phase 2 addition (Mailbox API only):**
- Connected mailbox records (provider, account identifier, connecting user,
  connection status, sync cursor, and encrypted token reference or ciphertext).
- Shared conversation and message records (mailbox-scoped provider IDs, optional
  supplier link, participants, timestamps, request/reply state, and send status).
- `PriceListImportInbox` (tracks mailbox-scoped `providerMessageId`, `senderEmail`,
  `subject`, `receivedAt`, `supplierId?`, `assetId`, `status`
  `pending_review | applied | auto_applied | dismissed | failed`, `parsedPreview`
  JSON, `summary` JSON).

---

## 9. Proposed API Surface (`/api/v1`)

All endpoints enforce session authentication, CSRF `Origin` validation on
mutations, Zod input validation, and standard `{ error: { code, message, details } }`
responses.

### Stage 1 — Catalog Page Extraction
| Method & Path | Access | Behavior |
|---|---|---|
| `POST /catalogs/:catalogId/extract-pages` | Admin | Body: `{ pages: number[] }` (1-based, max 5). Queues/runs Gemini page extraction + candidate image cropping. |
| `GET /catalogs/:catalogId/extract-pages/:jobId` | Admin | Returns job status, product candidates, image warnings, and existing-SKU / Price Book hints. |
| `GET /catalogs/:catalogId/extract-pages/:jobId/images/:imageId` | Admin | Streams private candidate image for review. |
| `POST /catalogs/:catalogId/extract-pages/:jobId/import` | Admin | Bulk-creates selected products (allowing null price/currency/MOQ) and copies selected candidate images transactionally. |

### Stage 2 — Price-List Request Communication
| Method & Path | Access | Behavior |
|---|---|---|
| `POST /suppliers/:supplierId/price-request/draft` | Admin | Body: `{ productIds, contactIds?, language, tone, options, polishWithAi? }`. Returns generated subject, plain/HTML body, and `mailto:` URI. Audits draft generation. |
| `POST /suppliers/:supplierId/price-request/template` | Admin | Body: `{ productIds, format: "xlsx" \| "csv" }`. Streams a pre-filled supplier price-request spreadsheet. |

### Phase 2 — Shared Mailboxes
| Method & Path | Access | Behavior |
|---|---|---|
| `POST /mailboxes/connect` | Authenticated | Starts the user's provider authorization after the sharing warning. |
| `GET /mailboxes/oauth/callback` | Authenticated | Validates the OAuth state and completes the connection server-side. |
| `GET /mailboxes` | Authenticated | Lists shared mailboxes and connection status without credentials. |
| `DELETE /mailboxes/:mailboxId` | Admin | Disconnects the mailbox and stops its sync and sending. |
| `GET /mailboxes/:mailboxId/conversations` | Authenticated | Lists shared supplier conversations and request status. |
| `GET /mailboxes/:mailboxId/conversations/:conversationId` | Authenticated | Returns the conversation and its messages; audits views. |
| `POST /mailboxes/:mailboxId/messages` | Admin | Sends a price or catalog request through the selected mailbox. |
| `POST /mailboxes/:mailboxId/conversations/:conversationId/replies` | Admin | Sends a reply through the selected mailbox. |

### Stages 3 & 4 — Price List Analysis & Supplier SKU Price Book
| Method & Path | Access | Behavior |
|---|---|---|
| `POST /suppliers/:supplierId/price-lists/analyze` | Admin | Multipart `.csv`/`.xlsx`/`.xls` upload. Saves as `SupplierAsset`, parses sheets, returns `{ assetId, sheets, detectedMapping, sampleRows }`. |
| `POST /suppliers/:supplierId/price-lists/:assetId/preview` | Admin | Body: `{ sheetName?, headerRow, columnMapping, defaultCurrency? }`. Runs normalization, validation, and SKU matching; returns `matched`, `conflicts`, and `unmatched` rows. |
| `POST /suppliers/:supplierId/price-lists/:assetId/apply` | Admin | Body: `{ productUpdates: [...], priceBookUpserts: [...] }`. Applies all selected updates transactionally and writes audit entries. |
| `GET /suppliers/:supplierId/sku-prices` | Authenticated | Paginated, searchable list of `SupplierSkuPrice` entries for the supplier (with `hasProduct` flag). |
| `GET /suppliers/:supplierId/sku-prices/lookup` | Authenticated | Query: `?sku=...`. Returns exact and normalized `SupplierSkuPrice` matches for 1-click association during product creation. |
| `PATCH /suppliers/:supplierId/sku-prices/:priceId` | Admin | Edit a stored SKU price entry (audited). |
| `DELETE /suppliers/:supplierId/sku-prices/:priceId` | Admin | Delete a stored SKU price entry (audited). |
| `POST /suppliers/:supplierId/sku-prices/match-unpriced` | Admin | Preview or apply `SupplierSkuPrice` matches to currently unpriced products of that supplier. |

---

## 10. New Dependencies to Confirm Before Implementation

Per repository conventions, discuss and approve before adding:
- **Spreadsheet & CSV parsing/export (Server):**
  - `exceljs` (pure JS, supports `.xlsx` read + write for both Stage 2 request templates and Stage 3 imports, actively maintained) and `csv-parse` (streaming RFC 4180 CSV parser).
  - *Note on legacy `.xls`:* `exceljs` handles `.xlsx` and `.csv`; if legacy binary `.xls` is required, either convert/reject with a clear message or evaluate a safe `.xls` parser.
- **Phase 2 Mailbox API (Server):**
  - Zoho Mail REST API with server-side OAuth2. Evaluate any additional
    dependencies before adding them; Microsoft Graph and Gmail are future options.

---

## 11. Suggested Phased Rollout

| Phase | Scope | User Value Delivered |
|---|---|---|
| **Phase 1A (Foundation)** | Allow unpriced product creation from `CatalogWorkspace` + `SupplierSkuPrice` table & UI + 1-click lookup on product create. | Immediate ability to capture catalog products without prices and store supplier SKU prices for reuse. |
| **Phase 1B (Price List Import)** | Excel/CSV upload → column mapping → SKU matching & diff preview → transactional price update + Price Book upsert. | Eliminates manual price entry from supplier spreadsheets while preserving unmatched SKUs. |
| **Phase 1C (Email & Request Sheet)** | Price Request Composer (EN/FR templates, WeChat/email copy, `.eml`, pre-filled `.xlsx`/`.csv` request sheet, optional Gemini polish). | Cuts email-writing time and gets cleaner spreadsheets back from suppliers. |
| **Phase 1D (Catalog Page AI + Images)** | On-demand page-range Gemini extraction + candidate image cropping + bulk product creation inside `CatalogWorkspace`. | Turns browsing a PDF catalog into 1-click multi-product capture with images. |
| **Phase 2 (Shared Mailboxes)** | User-connected Zoho mailboxes shared with all users; admin requests and replies; supplier conversation tracking; attachment review and price-list ingestion with optional guarded auto-apply. | Keeps supplier conversations visible to the team and closes the loop on price and catalog requests. |
