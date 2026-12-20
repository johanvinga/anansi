# Supplier & Product Management Application – Specification

| Field | Value |
|---|---|
| Version | 0.4 |
| Status | Confirmed – ready for implementation |
| Date | 2026-12-18 |

---

## 1. Overview

A web application that lets authenticated users manage **suppliers**, the **assets** attached to them (such as PDF catalogs), the **products** each supplier provides, and **attribute sets** that define custom product attributes.

### 1.1 Goals

- Secure login for users.
- Create and maintain suppliers with a name, an address, contacts, and directly assigned categories; supplier category summaries also include product categories.
- Attach supporting files of any type to each supplier.
- Link products to suppliers with a name and, when available, a supplier SKU; include optional cost, currency and minimum quantity for catalog imports.
- Define reusable **attribute sets** (for example, "MDF Panel" or "Paint") containing custom fields, and apply them to products.
- Browse and filter suppliers, products and catalogs using a shared category hierarchy.
- Generate white-label PDF catalogs from supplier catalogs, with permanent product codes and a product CSV export.

### 1.2 Non-Goals (this release)

- Purchase orders, inventory levels, or pricing history.
- Multi-tenant (organization-level) separation.
- Supplier self-service portal.
- Spreadsheet import/export is otherwise out of scope; the branded catalog product CSV export in FR-WLC is an exception. Price-list import remains separate.

### 1.3 Terminology

| Term | Definition |
|---|---|
| Supplier | An organization that provides products. Previously referred to as "vendor". |
| Supplier Contact | A person or contact channel associated with a supplier. |
| Category | A node in a shared hierarchy, directly assignable to suppliers, products or catalogs. Ancestor membership is derived; supplier summaries also include product-inherited categories. |
| Asset | A file of any type attached to a supplier. |
| Catalog | A named, versioned PDF price or product catalog attached to a supplier. A catalog is a separate entity from an asset. |
| Branded Catalog | A versioned, branded PDF generated from a source catalog and linked to its supplier and source catalog. |
| Product | An item provided by a supplier. |
| Supplier SKU | The supplier's own identifier for a product. Optional for products created by FR-WLC; unique per supplier when present. |
| Product Code | The application's permanent, supplier-prefixed identifier assigned to products participating in branded catalog generation. It is distinct from the supplier SKU. |
| Product Image | A private image owned by a product. A product may have zero or more images. |
| Attribute Set | A named template containing attribute fields. |
| Attribute Field | A single typed property within an attribute set (for example, Width). |
| Attribute Value | The value of an attribute field for a specific product. |

---

## 2. Decisions

| # | Topic | Decision |
|---|---|---|
| D1 | User roles | Two roles: `admin` and `standard`. Standard users are read-only. Admins have full write access and manage users. |
| D2 | Registration | No self-registration. Admins create accounts and reset passwords. |
| D3 | First admin | Created by a command-line seed script that takes an email and password. |
| D4 | Currency | A product's currency, when specified, is a valid ISO 4217 code. |
| D5 | Stack | TypeScript end-to-end: React with Vite (frontend), Node.js with Fastify (backend), PostgreSQL with Prisma. |
| D6 | UI components | All React UI components must come from shadcn/ui (https://ui.shadcn.com), built on Radix UI and Tailwind CSS. Untitled UI and Ark UI are no longer used. |
| D7 | Hosting | Local or on-premises only for now. |
| D8 | Units | Attribute fields may specify a unit (for example `mm`), stored as metadata only. |
| D9 | Audit log | Every action is logged (see §4.10). Viewable by admins only, retained indefinitely. |
| D10 | Locales | English (`en`) and French (`fr`) are the supported locales for translatable data. Each translatable field is stored as one column per locale (see section 5). |
| D11 | Creation UX | Creating a category, attribute set, product, or supplier opens a modal dialog, the same pattern as creating a catalog. List pages do not use inline text inputs for creation. |
| D12 | Supplier contacts | Contacts are independent supplier child records. All contact fields are optional, duplicate details are allowed, and contacts are managed after supplier creation from the supplier Details tab. |
| D13 | Branded catalog generation | Conversion is an explicit admin action on an assigned supplier catalog, separate from upload and existing catalog analysis. Product creation and PDF generation are automatic after the admin starts it. |
| D14 | Product codes | Products created or matched by branded catalog generation receive a globally unique, permanent supplier-prefixed code. Unrelated products are not backfilled. Codes are distinct from supplier SKUs. |
| D15 | Branded catalog pricing | Branded PDFs contain no prices. Pricing and price-list workflows remain separate; the product CSV export contains no price or cost fields. |
| D16 | Product images | A product may have multiple private images. Admins may add, replace, or remove individual images; all authenticated users may view them. |

---

## 3. Actors

| Actor | Description |
|---|---|
| Standard User | Logged-in user with read-only access to all data. |
| Admin | Logged-in user with full read/write access, user management, and audit log access. |
| Anonymous Visitor | Can only access the login page. |

---

## 4. Functional Requirements

### 4.1 Authentication (FR-AUTH)

| ID | Requirement |
|---|---|
| FR-AUTH-01 | The system shall allow a user to log in with email and password. |
| FR-AUTH-02 | Passwords shall be stored only as hashes (bcrypt or argon2). |
| FR-AUTH-03 | Successful session login shall create a session identified by an `httpOnly`, `Secure` (in production), `SameSite=Lax` cookie. |
| FR-AUTH-04 | The user shall be able to log out, which invalidates the session. |
| FR-AUTH-05 | All routes except the login page and health check shall require an authenticated session, except the machine-to-machine catalog upload route in FR-CLG-15, which requires HTTP Basic authentication. |
| FR-AUTH-06 | Login attempts shall be rate-limited per IP and per account. |
| FR-AUTH-07 | Generic error messages shall be returned for failed logins (no user-enumeration). |
| FR-AUTH-08 | A command-line seed script shall create the first admin account from an email and password. |
| FR-AUTH-09 | Sessions shall expire after a configurable period of inactivity (default 8 hours). |
| FR-AUTH-10 | If the session check fails for a reason other than an unauthenticated response, the client shall retain the requested page, display the error and allow retry. Transient network, rate-limit and server failures shall also be retried automatically. |
| FR-AUTH-11 | When authentication is required, the client shall return the user to the requested internal page, including its query and fragment, after login and any required password change. Explicit logout shall not automatically restore the previous page. |

### 4.2 Suppliers (FR-SUP)

| ID | Requirement |
|---|---|
| FR-SUP-01 | The user shall be able to create a supplier with: **name** (required, 1–200 chars), **address** (street, city, state/region, postal code, country), zero or more directly assigned **categories**, and an optional product-code prefix for FR-WLC. |
| FR-SUP-02 | The user shall be able to view a list of suppliers with pagination (default 25 per page). |
| FR-SUP-03 | The user shall be able to view a single supplier's details. |
| FR-SUP-04 | The user shall be able to edit a supplier's name, address, categories, and optional product-code prefix. Changing the prefix does not change existing product codes. |
| FR-SUP-05 | An admin shall be able to delete a supplier. Deletion is blocked if the supplier has products or branded catalog versions (see §8.3 and FR-WLC-19). |
| FR-SUP-06 | The supplier list shall support filtering by free-text name match. |
| FR-SUP-07 | Supplier category filtering matches any selected category or its descendants, including direct and product-inherited assignments. Results are not duplicated. |
| FR-SUP-08 | Supplier name shall be unique (case-insensitive) to prevent accidental duplicates. |
| FR-SUP-09 | Supplier creation shall open a modal dialog (FR-MODAL-01). The categories editor and asset upload remain available inside the dialog. Supplier name and address are not translated. |
| FR-SUP-10 | After a supplier is created from the dialog, the app shall navigate to the supplier detail page. |
| FR-SUP-11 | Supplier category summaries and category filters shall include the union of directly assigned categories and categories assigned to the supplier's products. Editing a supplier changes only its directly assigned categories. |

### 4.2A Supplier Contacts (FR-SCT)

| ID | Requirement |
|---|---|
| FR-SCT-01 | Each supplier may have zero or more contacts. A contact is an independent child record with a stable ID and belongs to exactly one supplier. |
| FR-SCT-02 | A contact has optional **first name**, **last name**, **email**, **phone number**, and **WeChat ID** fields. Every field may be omitted, null, or whitespace-only, including all fields on the same contact. |
| FR-SCT-03 | All string inputs are trimmed. Empty or whitespace-only values are stored as null. The system shall allow contacts with identical or duplicate field values. |
| FR-SCT-04 | Field limits are: first name 100 chars, last name 100 chars, email 254 chars, phone number 50 chars, and WeChat ID 100 chars. A non-empty email shall be syntactically valid. Phone numbers remain free-form text and are not normalized. |
| FR-SCT-05 | Standard users and admins may list the contacts for a supplier. Only admins may create, edit, or delete a contact. Authorization shall be enforced by the server. |
| FR-SCT-06 | The contact list endpoint shall return every contact belonging to the selected supplier, ordered by `created_at` descending (newest first), then by ID descending for deterministic ties. The list is not paginated. |
| FR-SCT-07 | Contacts shall be added after supplier creation. The create-supplier dialog shall not manage contacts. |
| FR-SCT-08 | A successful contact create, update, or delete shall be audited in the same transaction as the data change, using `SUPPLIER_CONTACT_CREATE`, `SUPPLIER_CONTACT_UPDATE`, or `SUPPLIER_CONTACT_DELETE`; create and update changes record before/after values, and delete records the deleted values. Listing is audited as `SUPPLIER_CONTACT_LIST`. |
| FR-SCT-09 | A contact is deleted automatically when its supplier is deleted. The supplier delete audit entry shall identify the deleted supplier and include the number of cascaded contact records. |
| FR-SCT-10 | The contact labels and UI text shall be localized through the supported application locales. Contact values themselves are not translated. |

### 4.3 Categories (FR-CAT)

| ID | Requirement |
|---|---|
| FR-CAT-01 | Categories form a shared tree with at most one parent; roots have no parent. English names are case-insensitively unique among siblings, including roots; French names are required (FR-I18N-02). No taxonomy is preloaded. |
| FR-CAT-02 | Users can list and search categories, identify their parents and display full paths, including when names repeat in different branches. |
| FR-CAT-03 | Admins can create, rename and move categories. Moves preserve IDs, assignments and subtrees; self-parenting, cycles and sibling-name conflicts are rejected. Hierarchy changes are audited. |
| FR-CAT-04 | Before deletion the UI shows direct product, supplier and catalog assignment counts, products left without any direct category, and immediate children to be moved. Confirmed deletion removes the category's direct assignments and moves immediate children to its parent, or to root if it has no parent. Descendant assignments and records remain. Sibling-name conflicts block deletion. Products with no remaining assignment are uncategorized; no special category is created. Changes are transactional and audited. |
| FR-CAT-05 | Products, suppliers and catalogs may have any number of direct categories at any tree level. Only direct assignments are stored; ancestor membership is derived. |
| FR-CAT-06 | Assignment editors offer a searchable, keyboard-accessible tree with full paths and multiple selections. Inline creation requires a parent selection. Name-only inputs must not silently resolve ambiguous names. |
| FR-CAT-07 | Category tree filters allow multiple selections at any level and match any selected category or descendant, without duplicate results. Product lists support an uncategorized filter. |
| FR-CAT-08 | Existing flat categories become roots during migration; IDs, translated names and direct assignments remain unchanged. |
| FR-CAT-09 | Category suggestions in catalog imports must be reviewed: reuse unambiguous matches; resolve ambiguous or unknown suggestions by selecting an existing category or approving each new category and parent. A suggestion must be resolved before import; products without a suggestion may remain uncategorized. Import revalidates changes transactionally. |

Assignment inputs may identify an existing category with `{ id }`, or explicitly
create one with `{ name, parentId }` (`parentId: null` selects the root). Explicit
creation is part of the enclosing write transaction and initially uses the
provided name for both languages. Legacy `{ name }` inputs reuse a unique match
or create a root, but reject ambiguous names.

### 4.4 Supplier Assets (FR-AST)

| ID | Requirement |
|---|---|
| FR-AST-01 | The user shall be able to upload files of any type to a supplier, including text, CSV, spreadsheets, documents, PDFs and images. |
| FR-AST-02 | Asset downloads shall use a safe attachment disposition and the stored, syntactically valid MIME type, with `nosniff`. Client-supplied types are not proof of content. |
| FR-AST-03 | Maximum file size shall be configurable (default 25 MB). |
| FR-AST-04 | Stored file names shall be generated (UUID-based); the original name is kept as metadata and sanitized. |
| FR-AST-05 | The user shall be able to list a supplier's assets with name, size, uploader name and ID, and upload date and time. The uploader identity is saved at upload; when no name is available, the user's email is used. Older assets with no recoverable identity show an unknown uploader. |
| FR-AST-06 | The user shall be able to download an asset. |
| FR-AST-07 | The user shall be able to delete an asset (file and metadata). |
| FR-AST-08 | Files shall be stored outside the publicly served directory. |
| FR-AST-09 | Storage shall be accessed through an interface so the backing store (local disk or S3) can be swapped. New assets and catalogs use separate `assets/` and `catalogs/` prefixes; legacy keys remain accessible. |
| FR-AST-10 | Optional: the user may give an asset a display title and a short description. |
| FR-AST-11 | On a supplier's Assets tab, admins shall see one upload button. Selecting it opens a shadcn dialog containing the file, optional title, and optional description inputs; the upload form shall not remain inline on the tab. |

### 4.4A Supplier Catalogs (FR-CLG)

| ID | Requirement |
|---|---|
| FR-CLG-01 | The user shall be able to upload a catalog with or without a supplier and assign, change or remove its supplier later. A catalog has a stored **name** (1–200 chars) and an optional **version** (1–50 chars). Uploads complete immediately without making a Gemini request. The upload name may be omitted, in which case a sanitized filename is used as a temporary name. Tag analysis identifies catalog tags without extracting product candidates. |
| FR-CLG-02 | Catalog uploads shall be PDF only, validated by MIME type and `%PDF-` signature, and follow FR-AST-03 and FR-AST-04. Uploading a byte-identical PDF already present in any catalog returns `409` with the existing catalog ID; it does not create another catalog or queue analysis. Existing files without a recorded content hash are checked from private storage; if they cannot be checked, the upload fails rather than bypassing duplicate detection. An admin may still explicitly rerun analysis on an existing catalog. The public catalog endpoint has a separate configurable size limit, default 100 MiB. It supports an optional `Idempotency-Key` header: a successful retry with the same uploader, key, filename, name, and file content returns the original catalog without another catalog-upload audit entry or stored file; reusing the key for different upload content returns `409`. |
| FR-CLG-03 | The catalog's **weight** is its file size in bytes. It is computed at upload and is read-only. |
| FR-CLG-04 | The user shall be able to list a supplier's catalogs with name, version, weight, and last updated date. |
| FR-CLG-05 | The user shall be able to download a catalog. |
| FR-CLG-06 | An admin may edit a catalog's name, version, supplier and categories. **Last updated** is set automatically to the time of the most recent change. |
| FR-CLG-07 | An admin may delete a catalog (file and metadata) only when no branded catalog versions reference it. Otherwise deletion is blocked until those versions are explicitly deleted under FR-WLC-19. File removal is recorded transactionally and retried if private storage is unavailable. |
| FR-CLG-08 | Full catalog analysis is disabled by default. When enabled, an upload (browser or machine-to-machine) queues asynchronous supplier (Prompt A) and tag (Prompt B) analysis; the upload response itself never waits on Gemini. An admin can also start or rerun analysis manually. Each catalog shall expose `not_processed`, `queued`, `processing`, `metadata_only`, `processed`, or `failed` status, plus job progress and errors. The global catalog list can be filtered by analysis status. `metadata_only` means the supplier metadata analysis (Prompt A) has completed but the tag analysis (Prompt B) has not; `processed` means the tag analysis completed. |
| FR-CLG-09 | Prompt A (supplier metadata) renders and OCRs only the first four and last three PDF pages, deduplicates overlap, bounds rendered images, and sends Gemini those page images rather than the whole PDF; it does not send the existing tag list. It extracts visibly evidenced supplier contact methods (including email, phone, WhatsApp, and WeChat) and other company details from those selected pages. Prompt B may send the whole PDF but shall not send the existing tag catalog. It returns only distinct free-text catalog tag names, without product candidates, confidence, source pages or excerpts. The application resolves names outside Gemini using normalized exact and fuzzy English/French matching, then stores resolved bilingual names for review and application. Output is unverified and is validated before storage. |
| FR-CLG-10 | New tag analyses do not extract product or attribute candidates. Previously stored candidates remain available for review and import while their analysis is the latest eligible job; rerunning tag analysis replaces those candidates for review. Analysis shall not create products or attribute sets automatically. An admin may retry a failed or completed analysis. |
| FR-CLG-11 | Catalogs have independent categories. Assigning a supplier or adding catalog categories merges those categories into the supplier's direct categories without duplicates. Existing supplier categories remain, including after catalog unassignment, reassignment, category removal, or deletion. |
| FR-CLG-12 | Gemini catalog analysis shall limit requests to eight per rolling minute per API key across application instances using the same Redis. Uploads, readiness checks, analysis, retries, and deletion count toward the limit. Requests wait for capacity; Redis errors prevent requests rather than bypassing the limit. |
| FR-CLG-13 | For an unassigned catalog, an admin may review a suggested supplier, select an existing supplier, or create one. Supplier creation and catalog assignment require separate confirmation; a suggested name is not proof of identity. |
| FR-CLG-14 | Catalog imports list extracted fields without an exact compatible independent attribute before product information. An admin may select which new text attributes to create, map fields to existing independent attributes, or skip them. Exact compatible independent attributes are reused unless changed or skipped. Selected attributes receive each product's extracted value. For typed or unit-bearing attributes, an admin must explicitly review each product value in the selected type and unit; the system validates it and never assumes or converts units. |
| FR-CLG-15 | An external client may upload a PDF to the machine-to-machine catalog endpoint using an active admin's email and password over HTTPS. The caller may omit the name; the server immediately applies the same sanitized filename fallback as browser-session uploads without waiting for Gemini. Uploads are unassigned, are reported as `not_processed` in the response, queue supplier and tag analysis when analysis is enabled, and follow the same storage, validation, authorization and audit rules as other catalog uploads. |
| FR-CLG-19 | When a supplier (Prompt A) or tag (Prompt B) analysis completes, the server applies its results to the catalog immediately, without confirmation, and writes system audit entries. A supplier is assigned only if the catalog has none: an exact case-insensitive name match reuses the supplier (filling only its empty address fields), otherwise a supplier is created. If a supplier is already assigned, supplier data is applied only when its name exactly matches the extracted name. Detected contact names and valid email, phone, WhatsApp, and WeChat values not already present are added as supplier contacts without changing existing contacts; WhatsApp values use the free-form phone field prefixed with `WhatsApp: `. Unsupported contact methods and other company details remain in the analysis results for review. Tags are only added (existing tags are matched by English or French name, new ones are created, archived tags are skipped) to the catalog. New analyses do not assign tags to products. Failures to apply are logged and do not fail the analysis job. |
| FR-CLG-20 | On the catalogs page, admins see a Populate action on every catalog missing a supplier or tags, and a bulk Populate action for the selected catalogs. It queues only the missing analyses (supplier for catalogs without a supplier, tags for catalogs without tags); results apply automatically per FR-CLG-19. |
| FR-CLG-21 | The catalog deduplication command previews byte-identical PDFs by default. When applied, duplicate catalog file removals use the durable cleanup queue. For R2 it reports potential unreferenced catalog objects and pending removals without deleting untracked objects; in-progress uploads can appear as potential orphans. |
| FR-CLG-16 | On a supplier's Catalogs tab, admins shall see one upload button. Selecting it opens a shadcn dialog containing the supplier-scoped catalog upload fields; the upload form shall not remain inline on the tab. |
| FR-CLG-17 | Authenticated users may open a catalog workspace at a stable route. The server shall stream catalog PDFs inline from a protected endpoint without exposing storage URLs. Catalog metadata views and inline PDF views shall be audited separately. Previous and next navigation retains the list's browsing order when analysis changes the current catalog. After deletion, the workspace opens the next catalog, or returns to the list if there is none. |
| FR-CLG-18 | The catalog workspace shall preserve the open PDF while an admin creates a product for the same supplier. The MVP shall provide a split view with the browser-native PDF viewer, a product creation form, and an editable 1-based source page number sent with the product. Catalog and product state shall remain available while the form saves or is reset. |

### 4.4B Branded Catalog Generation (FR-WLC)

| ID | Requirement |
|---|---|
| FR-WLC-01 | An admin may explicitly start a branded catalog conversion for an existing catalog that is assigned to a supplier. An unassigned catalog must be assigned before conversion. Uploading or analyzing a catalog alone shall never start conversion. |
| FR-WLC-02 | Conversion shall process the complete source PDF asynchronously. Include product pages and relevant technical, safety, and product-support content; omit supplier-specific introductions, promotions, and terms. Preserve the source file unchanged. |
| FR-WLC-03 | Use a hybrid PDF transformation: preserve the source layout when supplier marks can be removed cleanly and rebuild difficult pages in the branded template using the source page dimensions. Remove supplier names, logos, contacts, websites, social links, QR codes, watermarks, promotional copy, supplier SKUs, and all prices. Retain manufacturer/product identity, model numbers, accurate product details, and relevant safety or legal information. Replace supplier design colors, not product colors. |
| FR-WLC-04 | Admins shall be able to configure one application-wide brand profile through an admin-only settings form. It contains the company name and legal identity, logo, contact/address details, user-supplied brand colors, and optional brand fonts and tax/business-registration identifiers. A profile must be configured before conversion. Use a readable default font if no brand font is supplied. Put the full company identity on the cover, optional registration identifiers only when enabled, and only the logo and company name in page footers. Profile changes apply to future conversions; existing versions remain unchanged. |
| FR-WLC-05 | Add a branded cover titled "Product Catalog" with included categories as a subtitle and an always-present table of contents with clickable category/page links. Group products by existing mapped category, place uncategorized products in an "Other products" section, and retain source order within each category. Use adaptive product layouts. Leave cover and contents unnumbered; number the first product page as 1. Product codes appear beside product names and replace supplier SKUs where shown in the source. |
| FR-WLC-06 | Translate visible Simplified and Traditional Chinese product text into English, including text in images. Remove supplier-identifying text rather than translating it. Preserve manufacturer/product names and model identifiers as appropriate. Retain original source-language product text and values alongside English versions. If Chinese translation confidence is low, retain the Chinese text and flag the product/page. Other detected languages may be translated best-effort but must be marked unverified. |
| FR-WLC-07 | Test candidate models on 3–5 varied catalogs, including scanned and text-based PDFs and different layouts. Evaluate AI tasks separately and choose the least expensive model that passes the quality bar for each task. Across the combined sample set require at least 98% accuracy for product names/specifications and 98% fidelity for Chinese-to-English translation, no duplicate product codes, and no visible supplier branding. Investigate any individual catalog below 98%. For a production catalog below the bar, retry with another tested model for the task; if it still fails, stop that portion and report it rather than lowering the bar. |
| FR-WLC-08 | Cloud AI providers may receive source catalog content only when provider terms prevent training on the content and limit retention. Show estimated processing cost before conversion and recorded model cost in the report, including thinking tokens and any failed response with available usage. Clearly disclose when usage is unavailable and that provider billing may differ. Enforce a configurable per-run cost cap; set its default after benchmarking. Do not start a run whose estimate exceeds the cap unless an admin raises the limit. |
| FR-WLC-09 | Create or update official product records automatically after an admin starts conversion; no per-product approval is required. Assign a product code only to products created or matched through this workflow; do not backfill unrelated products. Use an uppercase unique supplier prefix, a hyphen, and a six-digit sequence (for example, `ACME-000123`). A manually assigned prefix takes precedence; if none exists, generate an acronym from the supplier name and add a numeric suffix if required for uniqueness. Continue one sequence per supplier across catalogs. |
| FR-WLC-10 | Reuse a product and its code across catalogs from the same supplier when the supplier SKU/model matches or product details match with high confidence. Products from different suppliers remain separate records with different codes. Do not merge uncertain matches; create a separate record and report the possible match. If a supplier reuses an SKU for a substantially different product, create a separate record/code and report the conflict. Update confidently matched product details from the latest catalog and retain history. If a product is absent from a later catalog, mark it absent from that version without archiving or deleting it. |
| FR-WLC-11 | The supplier SKU is retained internally when present for matching, but is never shown in the branded PDF. A product created by this workflow may have no supplier SKU; manual product creation continues to require one. Supplier SKU uniqueness applies per supplier when an SKU is present. A generated product code is not a supplier SKU. |
| FR-WLC-12 | Extract product name, manufacturer/model, description, specifications, and all distinct available product images into the product's image collection. Remove supplier watermarks from images where practical; if removal would damage an image, omit it and report the omission. Assign only confident matches to existing categories and attributes; otherwise leave a product uncategorized or preserve unmatched specifications in its description and report. Do not create categories or attribute fields automatically. Preserve original measurement values/units and normalized SI values; display SI values in the PDF. If conversion is uncertain, preserve the original, leave the normalized value blank, and report it. |
| FR-WLC-13 | Each branded catalog version shall remain linked internally to its supplier and source catalog. Product records shall retain clickable 1-based physical page references in both the original and generated PDFs. Do not expose source supplier/catalog references in the branded PDF, storage keys, or private storage URLs. |
| FR-WLC-14 | Generate a product-data CSV at conversion completion and keep it available from the branded catalog details under its supplier. Include every successfully processed product in that catalog, including matched existing products; omit skipped/uncertain products. Use one row per product, stable `snake_case` headers, UTF-8 comma-delimited CSV with standard quoting and an Excel-compatible BOM, and columns for the union of matched attributes. Include English and original source-language text, product code, supplier, manufacturer/model, category, specifications, source catalog, and original/generated page references. The supplier SKU column is optional and off by default. The export contains no price/cost fields. |
| FR-WLC-15 | Show an in-app processing summary and provide a downloadable processing report CSV. Report failed/skipped pages and products, retained Chinese, unverified-language translations, omitted watermarked images, uncertain category/attribute/unit mappings, SKU/code conflicts, and model quality failures. Do not send email notifications. |
| FR-WLC-16 | Conversion is asynchronous and exposes stage/progress where reliable. Admins may cancel and retry failed steps only. Cancellation and partial failure retain completed products; generate partial PDF/CSV outputs when possible and report the partial result. Retries shall not duplicate products or codes. Keep prior branded catalog versions. |
| FR-WLC-17 | Admins may optionally preview the generated PDF; preview is not a required approval step. Admins alone may start, cancel, or retry conversion. All authenticated users may view and download branded PDFs and product CSVs. Do not create public share links. All mutations and downloads follow the existing authentication, CSRF/Origin, private-file, and audit requirements. |
| FR-WLC-18 | The application does not verify copyright or redistribution permission. Operators are responsible for ensuring they are authorized to modify and redistribute each source catalog. |
| FR-WLC-19 | Deleting a supplier or source catalog is blocked while branded catalog versions reference it. An admin may explicitly delete a terminal branded catalog version; active versions must first be cancelled. Deletion removes that version's private PDF, CSV, report, and version-specific records using the durable cleanup process, but never deletes or changes products, product codes/reservations, product images, or audit history. |

FR-WLC's automatic high-confidence attribute mapping and SI normalization
apply only to the branded catalog workflow. They do not change the manual
review and no-assumed-conversion requirements for existing catalog imports in
FR-CLG-14.

### 4.5 Attribute Sets (FR-ATS)

| ID | Requirement |
|---|---|
| FR-ATS-01 | The user shall be able to create an attribute set with an English name that is unique (case-insensitive) and a French name (see FR-I18N-02). |
| FR-ATS-02 | The user shall be able to list, view, rename, and delete attribute sets. |
| FR-ATS-03 | The user shall be able to add fields to an attribute set. |
| FR-ATS-04 | Each field shall have: **name** (required), **code** (auto-generated, unique within the set), **data type** (required), **unit** (optional), **required** flag, **options** (for select type), and **sort order**. |
| FR-ATS-05 | Supported data types: `text`, `number` (integer), `decimal`, `boolean`, `date`, `select` (single choice from a defined option list). |
| FR-ATS-06 | The user shall be able to edit a field's name, unit, required flag, options, and sort order. |
| FR-ATS-07 | Changing a field's data type is not allowed once products have values for it. |
| FR-ATS-08 | The user shall be able to reorder fields. |
| FR-ATS-09 | Fields in use by products shall be **archived**, not hard-deleted. Archived fields are hidden from forms but their values are preserved. |
| FR-ATS-10 | An attribute set may be deleted only if no products reference it. |
| FR-ATS-11 | Independent attributes of the supported field types may be created, listed, renamed and removed without an attribute set. Their type, unit and select options are fixed at creation. Removing an attribute with product values archives it and preserves those values; an unused attribute is deleted. Product API requests may submit `directAttributeValues` for attributes outside the selected set; these values are preserved when an existing product is edited without them. |
| FR-ATS-12 | An independent attribute can be shared by multiple sets, with required status, order and archival status stored per membership. Products use the same attribute and option IDs whether assigned directly or through a set. An attribute referenced by a set cannot be removed. |
| FR-ATS-13 | An admin may convert existing set fields into reusable attributes individually or in bulk. Exact compatible definitions may be merged only if translated names, type, unit and ordered translated options agree and no product has values for both definitions. Product values are preserved; option references are remapped to the retained definition. Incompatible, archived or conflicting fields remain unchanged and are reported for review. Each bulk conversion is separately transactional and audited. |

**Example attribute sets (seed data):**

| Attribute Set | Field | Type | Unit | Required |
|---|---|---|---|---|
| MDF Panel | Width | number | mm | Yes |
| MDF Panel | Length | number | mm | Yes |
| MDF Panel | Thickness | number | mm | Yes |
| Paint | Color | text | – | Yes |
| Paint | Texture | select (matte, satin, gloss) | – | No |
| Paint | Finish | text | – | No |

### 4.6 Products (FR-PRD)

| ID | Requirement |
|---|---|
| FR-PRD-01 | The user shall be able to create a product linked to exactly one supplier. |
| FR-PRD-02 | A product shall have a **name** (English and French, 1–200 chars) and, when available, a **supplier SKU**. Manual creation requires a non-empty supplier SKU; branded catalog generation may leave it unset. Manual creation also requires **minimum quantity** (integer ≥ 0), **cost** (decimal ≥ 0, up to 2 decimal places), and **currency** (ISO 4217). Catalog imports may leave these three fields unset; editing a product may preserve or clear them. |
| FR-PRD-03 | A non-null supplier SKU shall be unique per supplier (case-insensitive). The same SKU may exist under different suppliers. |
| FR-PRD-04 | A product may optionally be assigned one attribute set. |
| FR-PRD-05 | When an attribute set is assigned, the product form shall render that set's fields and validate values against their types, units, and required flags. |
| FR-PRD-06 | Attribute values shall be stored per product and per field. |
| FR-PRD-07 | The user shall be able to edit a product, including changing its attribute set. Changing the set requires confirmation; values for fields not in the new set are removed. |
| FR-PRD-08 | The user shall be able to delete a product. |
| FR-PRD-09 | Products shall be listed on the supplier detail page and in a global product list with pagination and filtering by supplier and name/SKU. |
| FR-PRD-10 | A product may have an optional **description** in English and French, each up to 2000 characters. |
| FR-PRD-11 | The product create and edit forms shall include the name and description fields in both locales. The product detail view shows the description in the active language, falling back to English. |
| FR-PRD-10 | Products shall display their cost with the product's own currency. |
| FR-PRD-12 | A product may have zero or more categories. Product create/edit forms shall allow admins to assign categories; supplier category summaries inherit the categories of their products (FR-SUP-11). |
| FR-PRD-13 | A product imported from a catalog shall retain the source catalog and all distinct 1-based physical PDF page numbers on which it was identified. Products included in a branded catalog shall additionally retain the branded catalog version and generated PDF page numbers. Manually created products may have no catalog source. |
| FR-PRD-14 | A product participating in branded catalog generation shall have a separate internal product code. Products not created or matched through that workflow may have no code; they are not backfilled. Product codes are globally unique and immutable, are never reused after product deletion, and do not change when a supplier is renamed. |

### 4.6A Product Images (FR-IMG)

| ID | Requirement |
|---|---|
| FR-IMG-01 | A product may have zero or more distinct images. Existing products start with an empty image collection. |
| FR-IMG-02 | Admins may add, replace, or remove individual product images. Replacing or removing one image shall not affect the product's other images. All authenticated users may view images; only admins may mutate them. |
| FR-IMG-03 | Product images are private, product-owned files. Deleting a source catalog clears the image's nullable source-catalog reference but does not delete the image. Deleting a product removes its image metadata and queues its private files for durable cleanup. |
| FR-IMG-04 | Catalog image review shall allow an admin to select any number of image candidates for a product, including none. Only confirmed product import attaches selected candidates; analysis alone does not create products or attach images. Selected images are copied into product-owned storage and survive reanalysis and catalog deletion. |
| FR-IMG-05 | Product details shall display the image collection to all authenticated users. Admins may manage images from the product UI; standard users shall not see mutation controls. |

### 4.7 Supplier Detail View (FR-UI)

| ID | Requirement |
|---|---|
| FR-UI-01 | The supplier detail page shall have tabs: **Details**, **Categories**, **Assets**, **Catalogs**, **Products**. |
| FR-UI-02 | The attribute set builder shall support drag-and-drop reordering of fields. |
| FR-UI-03 | Forms shall display inline validation errors. |
| FR-UI-04 | Destructive actions (delete supplier, delete supplier contact, delete product, remove a product image, delete asset, delete a branded catalog version, change attribute set) shall require confirmation. |
| FR-UI-05 | All UI components in the React app shall come from shadcn/ui (https://ui.shadcn.com). |
| FR-UI-06 | Admins may select individual rows or a whole page of suppliers, products or catalogs for deletion. Paginated lists offer selection of all records matching the current filters across pages. A confirmation warns about the scope and consequences. Each deletion follows existing authorization, audit and dependency rules; failures are reported individually while remaining selections are processed. |
| FR-UI-07 | The Details tab shall display a Contacts card to the left of the Address card at wide breakpoints and stack the cards on smaller screens. The Contacts card remains visible while the supplier address form is open. The existing supplier address edit remains responsible only for supplier identity, address, and categories. |
| FR-UI-08 | The Contacts card shall list all contacts newest first. Each contact shall show labeled first/last-name, email, phone, and WeChat ID values, using an em dash for null values. Non-empty email values shall render as `mailto:` links; phone and WeChat values shall be plain text. A fully empty contact remains a visible list item. |
| FR-UI-09 | The Contacts card shall show an Add Contact button to admins. Add and edit shall open a shadcn `Dialog` with all five inputs, Cancel, and Save. Inline field and request errors follow FR-MODAL-03 and the dialog remains open after validation failure. |
| FR-UI-10 | Each contact row shall show admin-only edit and delete actions. Delete shall open a confirmation dialog and only remove that contact after confirmation. Standard users see no contact mutation controls. |
| FR-UI-11 | Branded catalog details shall show each version and its status. Admins may delete terminal versions after confirmation; explain that output files and version-specific records are removed while products, product codes, and product images remain. If supplier or source-catalog deletion is blocked by branded versions, identify those versions and link to their details. |

---

### 4.8 Roles and Permissions (FR-ROL)

| ID | Requirement |
|---|---|
| FR-ROL-01 | Every user shall have exactly one role: `admin` or `standard`. |
| FR-ROL-02 | Standard users shall be able to view all suppliers, supplier contacts, categories, assets (including download), products, and attribute sets. |
| FR-ROL-03 | Standard users shall not be able to create, edit, or delete any data. |
| FR-ROL-04 | Admins shall have full create, edit, and delete access to all data, and shall manage user accounts. |
| FR-ROL-05 | Role checks shall be enforced on the server for every endpoint, not only in the UI. |
| FR-ROL-06 | Standard users shall not see the audit log or user management screens. |

Where other requirements say "the user", they apply to admins only. Standard users are read-only per this section.

**Permissions matrix**

| Capability | Standard | Admin |
|---|---|---|
| View suppliers, supplier contacts, categories, products, attribute sets, assets, catalogs, branded catalogs | Yes | Yes |
| View or manage the application brand profile | No | Yes |
| View product images | Yes | Yes |
| Download assets and catalogs | Yes | Yes |
| Download branded PDFs and product CSVs | Yes | Yes |
| Start, cancel, or retry branded catalog conversion | No | Yes |
| Delete a terminal branded catalog version | No | Yes |
| Create or edit suppliers, supplier contacts, categories, assets, catalogs, products, attribute sets | No | Yes |
| Delete suppliers, supplier contacts, categories, assets, catalogs, products, attribute sets | No | Yes |
| Manage user accounts and reset passwords | No | Yes |
| View audit log | No | Yes |

---

### 4.13 Pinned Items and Shared Items (FR-PIN)

| ID | Requirement |
|---|---|
| FR-PIN-01 | Authenticated admins and standard users may pin one catalog, supplier, or product at a time per item. Re-pinning the same item is idempotent. |
| FR-PIN-02 | Pins are personal and do not alter item permissions. A user may open, pin, and share a view-only item. |
| FR-PIN-03 | The Dashboard is the application's landing route and includes Pins, Shared with me, and Recently shared sections. Pins and Shared with me use card grids; Recently shared uses an ordered list. |
| FR-PIN-04 | Pins and shared sections support search, item-type filtering, and lazy-loaded pagination. Shared with me also supports sender filtering and a Hidden filter. |
| FR-PIN-05 | An item has pin/unpin controls in list rows and detail/header views. Pinned controls use a filled pin state and unpinned controls use an outline state. |
| FR-PIN-06 | Authenticated users may share an item with multiple active users in one action. A share may include one optional note up to 500 characters. The same note is used for all recipients in that action. |
| FR-PIN-07 | A sender may change the recipient list and note from the item share dialog or Recently shared. Adding/removing recipients applies immediately; re-sharing restores a recipient's hidden share and updates the note. |
| FR-PIN-08 | Recipients may open an item, pin it personally, hide the share, restore it from the Hidden filter, and share it onward. Hiding and onward sharing do not grant domain edit permissions. |
| FR-PIN-09 | Senders may edit notes and recipients or revoke individual shares. Recipient list changes revoke removed recipients. |
| FR-PIN-10 | The Dashboard has a Recently viewed catalogs card listing up to eight catalogs the current user most recently opened (metadata or inline PDF view), newest first, each linking to its workspace with supplier, view time and analysis status. It is derived from the user's own audit entries; deleted catalogs are omitted. |
| FR-PIN-10 | Sharing to self is rejected. Sharing with inactive or unknown users is rejected at save time. |
| FR-PIN-11 | Deleting an item removes its pins and shares immediately. Pin and share records contain no public file URLs. |
| FR-PIN-12 | Share and revoke operations are transactionally audited; pin/unpin and hidden/restore operations are personal UI state and are not separately appended. |
| FR-PIN-13 | Catalog cards open the catalog workspace, supplier cards open supplier details, and product cards open a stable product detail route. |
| FR-PIN-14 | In the catalog, supplier, and product tables, the user's pinned items are listed first, most recently pinned first, followed by the remaining items in the table's default order. Search and filters still apply, and pagination covers the combined order. |

### 4.9 User Management (FR-USR)

| ID | Requirement |
|---|---|
| FR-USR-01 | Admins shall be able to create a user with email, display name, role, and an initial password. |
| FR-USR-02 | Admins shall be able to change a user's role and display name. |
| FR-USR-03 | Admins shall be able to reset any user's password. The user shall be required to change it at next login. |
| FR-USR-04 | Admins shall be able to deactivate and reactivate a user. Deactivated users cannot log in, and their sessions are revoked. |
| FR-USR-05 | Users shall be able to change their own password. |
| FR-USR-06 | The last active admin shall not be deactivated or demoted. |
| FR-USR-07 | Users shall be able to view their own profile. |

---

### 4.10 Audit Log (FR-AUD)

| ID | Requirement |
|---|---|
| FR-AUD-01 | Every user action shall be recorded: login success and failure, logout, create, update, delete, record view, list view, asset download, catalog download, and user management actions. |
| FR-AUD-02 | Each entry shall record: actor (user ID and email at the time), action, entity type, entity ID, outcome, UTC timestamp, IP address, and request ID. |
| FR-AUD-03 | Changes shall record before and after values for each changed field. Password hashes, tokens, and file contents shall never be recorded. |
| FR-AUD-04 | Failed login entries shall record the attempted email. No password shall be recorded. |
| FR-AUD-05 | Audit entries shall be append-only. No API or UI shall update or delete them. |
| FR-AUD-06 | Only admins shall be able to view the audit log. |
| FR-AUD-07 | The audit log UI shall support filtering by user, action, date range, and entity, with pagination. |
| FR-AUD-08 | Audit entries shall be retained indefinitely. |
| FR-AUD-09 | For actions that modify data, the audit entry shall be written in the same transaction as the change. |

---

### 4.11 Translations (FR-I18N)

| ID | Requirement |
|---|---|
| FR-I18N-01 | A translatable field has two values: `en` and `fr`. For categories, attribute sets, attribute fields, and products, the name is required in both locales. |
| FR-I18N-02 | On create, the `fr` value defaults to the `en` value. The server applies the same rule if `fr` is omitted, so `fr` is never empty. |
| FR-I18N-03 | In create and edit dialogs, the `fr` input is pre-filled from `en` until the user edits `fr` manually. After that, the two inputs are no longer linked. |
| FR-I18N-04 | Rename dialogs show both `en` and `fr` inputs side by side. |
| FR-I18N-05 | Lists, filter chips, and detail views display the name in the active UI language, falling back to `en` when the active value is empty. |
| FR-I18N-06 | Search matches text in either locale, case-insensitively. |
| FR-I18N-07 | Name uniqueness (case-insensitive) applies to the `en` value: within a parent for categories, globally for attribute sets, and within a set for attribute fields. |
| FR-I18N-08 | Audit entries for renames record before and after values for both `en` and `fr`. |
| FR-I18N-09 | Attribute option labels follow the same rules as attribute field names. Supplier name, address, and supplier contact values are not translated. |

### 4.12 Creation Dialogs (FR-MODAL)

| ID | Requirement |
|---|---|
| FR-MODAL-01 | Creating a category, attribute set, product, supplier, or supplier contact, and editing a supplier contact, shall open a shadcn `Dialog` with a title, a description, a form body, and a footer with Cancel and Save. This matches the catalog upload dialog. |
| FR-MODAL-02 | List page headers keep a single primary button that opens the dialog. Inline text inputs for creation are removed from the category and attribute set pages. |
| FR-MODAL-03 | Validation errors are shown in an error alert inside the dialog, and field errors are shown under the field. The dialog stays open on error. |
| FR-MODAL-04 | Save is disabled while the request is in flight. On success the dialog closes and the list reloads. |
| FR-MODAL-05 | Escape and the close button dismiss the dialog without saving. |
| FR-MODAL-06 | Rename uses the same dialog component as create, with fields pre-filled. |
| FR-MODAL-07 | Only admins see create entry points (existing role rule). |

### 4.14 List Pagination and URL State (FR-LST)

| ID | Requirement |
|---|---|
| FR-LST-01 | Every browsable table is paginated: suppliers, products, catalogs, users, audit log, tags, attribute sets, independent attributes, supplier assets, supplier catalogs, and supplier products. The dashboard, the category tree, the attribute-set builder fields, the catalog workspace review tables, and the supplier contact list are not paginated. |
| FR-LST-02 | List endpoints accept `page` (integer ≥ 1) and `pageSize` (1–100, default 25) and return `{ items, total, page, pageSize }`. Invalid values return 400 `VALIDATION_ERROR`. Ordering is deterministic (ties are broken by ID) so pages never overlap or skip rows. |
| FR-LST-03 | Endpoints that also feed dropdowns and filters (`/tags`, `/attribute-sets`, `/attributes`, `/suppliers/{id}/assets`, `/suppliers/{id}/catalogs`) paginate only when `page` or `pageSize` is sent. Without them they return the full list as `{ items }`. |
| FR-LST-04 | Search (`q`), every filter, `page`, and `pageSize` are stored in the page URL query string, so a list view can be bookmarked, shared, and survives a reload. Default values (page 1, page size 25) are omitted. Embedded tables on the supplier detail page use the same parameters on `/suppliers/{id}/{tab}`; switching tab clears them. |
| FR-LST-05 | Changing the search or a filter returns to page 1. Page changes add a browser history entry, so Back steps through pages; search and filter changes replace the current entry. |
| FR-LST-06 | A malformed `page` or `pageSize` in the URL is replaced with its canonical value. A `page` past the last page (for example after deleting the last row of a page) moves to the last page. |
| FR-LST-07 | While another page loads, the table keeps showing the previous rows, and the view scrolls to the top of the table on a page change. |
| FR-LST-08 | Bulk selection keeps working across pages and is cleared when the search or a filter changes. |

---

## 5. Data Model

```mermaid
erDiagram
  USER ||--o{ SESSION : has
  USER ||--o{ AUDIT_LOG : performs
  USER ||--o{ SUPPLIER : creates
  SUPPLIER ||--o{ SUPPLIER_CONTACT : has
  SUPPLIER ||--o{ SUPPLIER_ASSET : has
  SUPPLIER ||--o{ CATALOG : has
  SUPPLIER ||--o{ BRANDED_CATALOG : owns
  CATALOG ||--o{ BRANDED_CATALOG : source_for
  USER ||--o{ CATALOG : uploads
  SUPPLIER }o--o{ CATEGORY : tagged_with
  SUPPLIER ||--o{ PRODUCT : supplies
  PRODUCT ||--o| PRODUCT_CODE_RESERVATION : has_code
  BRANDED_CATALOG ||--o{ BRANDED_CATALOG_PRODUCT : contains
  PRODUCT ||--o{ BRANDED_CATALOG_PRODUCT : appears_in
  PRODUCT ||--o{ BRANDED_PRODUCT_IMAGE : has
  ATTRIBUTE_SET ||--o{ ATTRIBUTE_FIELD : defines
  ATTRIBUTE_SET ||--o{ PRODUCT : applied_to
  PRODUCT ||--o{ PRODUCT_ATTRIBUTE_VALUE : has
  ATTRIBUTE_FIELD ||--o{ PRODUCT_ATTRIBUTE_VALUE : provides
  ATTRIBUTE_FIELD ||--o{ ATTRIBUTE_OPTION : offers
```

### 5.1 Entity Definitions

**User**

| Column | Type | Constraints |
|---|---|---|
| id | UUID | PK |
| email | varchar(254) | Unique, not null, stored lowercase |
| password_hash | varchar(255) | Not null |
| display_name | varchar(100) | Nullable |
| role | enum | `admin` or `standard`, not null |
| is_active | boolean | Not null, default true |
| must_change_password | boolean | Not null, default false |
| last_login_at | timestamptz | Nullable |
| created_at | timestamptz | Not null |
| updated_at | timestamptz | Not null |

**Session**

| Column | Type | Constraints |
|---|---|---|
| id | UUID | PK |
| user_id | UUID | FK → User, not null |
| expires_at | timestamptz | Not null |
| created_at | timestamptz | Not null |

**Supplier**

| Column | Type | Constraints |
|---|---|---|
| id | UUID | PK |
| name | varchar(200) | Not null, unique (case-insensitive index) |
| street | varchar(200) | Nullable |
| city | varchar(100) | Nullable |
| state_region | varchar(100) | Nullable |
| postal_code | varchar(20) | Nullable |
| country | varchar(100) | Nullable |
| product_code_prefix | varchar | Nullable; unique case-insensitive prefix used by FR-WLC |
| created_by | UUID | FK → User |
| created_at | timestamptz | Not null |
| updated_at | timestamptz | Not null |

**SupplierContact**

| Column | Type | Constraints |
|---|---|---|
| id | UUID | PK |
| supplier_id | UUID | FK → Supplier, not null, on delete cascade |
| first_name | varchar(100) | Nullable |
| last_name | varchar(100) | Nullable |
| email | varchar(254) | Nullable |
| phone_number | varchar(50) | Nullable |
| wechat_id | varchar(100) | Nullable |
| created_at | timestamptz | Not null |
| updated_at | timestamptz | Not null |

There is no uniqueness constraint on contact fields. A row with all nullable
fields set to null is valid.

**Category**

| Column | Type | Constraints |
|---|---|---|
| id | UUID | PK |
| name | varchar(100) | Not null, case-insensitively unique within parent |
| parent_id | UUID | Nullable FK → Category, on delete restrict |
| created_at | timestamptz | Not null |

**SupplierCategory** (join table)

| Column | Type | Constraints |
|---|---|---|
| supplier_id | UUID | FK → Supplier, on delete cascade |
| category_id | UUID | FK → Category, on delete cascade |
| | | PK (supplier_id, category_id) |

**SupplierAsset**

| Column | Type | Constraints |
|---|---|---|
| id | UUID | PK |
| supplier_id | UUID | FK → Supplier, on delete cascade |
| original_file_name | varchar(255) | Not null |
| storage_key | varchar(255) | Not null, unique |
| mime_type | varchar(100) | Not null |
| size_bytes | bigint | Not null |
| title | varchar(200) | Nullable |
| description | text | Nullable |
| uploaded_by_id | UUID | Nullable FK → User, on delete set null |
| uploader_id | UUID | Nullable uploader ID snapshot |
| uploader_name | varchar(254) | Nullable uploader display-name or email snapshot |
| created_at | timestamptz | Not null |

**Catalog**

| Column | Type | Constraints |
|---|---|---|
| id | UUID | PK |
| supplier_id | UUID | FK → Supplier, nullable; on delete set null |
| name | varchar(200) | Not null |
| version | varchar(50) | Nullable (optional since FR-CLG-01 was relaxed) |
| original_file_name | varchar(255) | Not null |
| storage_key | varchar(255) | Not null, unique |
| mime_type | varchar(100) | Not null |
| size_bytes | bigint | Not null (the catalog's weight, FR-CLG-03) |
| uploaded_by | UUID | FK → User |
| created_at | timestamptz | Not null |
| updated_at | timestamptz | Not null (last updated, FR-CLG-06) |

**CatalogCategory** links a catalog and a category with a composite primary key;
both foreign keys cascade on deletion.

**AttributeSet**

| Column | Type | Constraints |
|---|---|---|
| id | UUID | PK |
| name | varchar(100) | Not null, unique (case-insensitive) |
| created_at | timestamptz | Not null |
| updated_at | timestamptz | Not null |

**AttributeField**

| Column | Type | Constraints |
|---|---|---|
| id | UUID | PK |
| attribute_set_id | UUID | FK → AttributeSet, on delete restrict |
| name | varchar(100) | Not null |
| code | varchar(100) | Not null, unique within set |
| data_type | enum | `text`, `number`, `decimal`, `boolean`, `date`, `select` |
| unit | varchar(20) | Nullable |
| is_required | boolean | Not null, default false |
| is_archived | boolean | Not null, default false |
| sort_order | int | Not null |

**AttributeOption** (for `select` fields)

| Column | Type | Constraints |
|---|---|---|
| id | UUID | PK |
| attribute_field_id | UUID | FK → AttributeField, on delete cascade |
| label | varchar(100) | Not null |
| sort_order | int | Not null |

Unique: (attribute_field_id, label).

**Product**

| Column | Type | Constraints |
|---|---|---|
| id | UUID | PK |
| supplier_id | UUID | FK → Supplier, on delete restrict |
| name | varchar(200) | Not null |
| supplier_sku | varchar(100) | Nullable for products created by FR-WLC; manual creation still requires it |
| product_code | varchar | Nullable until the product participates in FR-WLC; globally unique when set |
| min_quantity | int | Nullable, ≥ 0 when set |
| cost | numeric(12,2) | Nullable, ≥ 0 when set |
| currency | char(3) | Nullable, ISO 4217 code when set |
| attribute_set_id | UUID | FK → AttributeSet, nullable, on delete restrict |
| created_at | timestamptz | Not null |
| updated_at | timestamptz | Not null |

Unique: (supplier_id, lower(supplier_sku)) where supplier_sku is not null;
product_code is globally unique where not null.

**ProductCodeReservation**

| Column | Type | Constraints |
|---|---|---|
| code | varchar | PK; permanently reserved and never reused |
| supplier_prefix | varchar | Not null; snapshot used to create the code |
| product_id | UUID | Nullable FK → Product, on delete set null; unique when set |
| created_at | timestamptz | Not null |

This registry preserves code uniqueness after a product is deleted. A product's
`product_code` and registry entry must agree; enforce this invariant in the
service layer and transaction.

**BrandProfile**

One application-wide profile stores the company/legal name, address and contact
details, logo storage key, user-supplied brand colors, optional fonts, and
optional tax/business-registration identifiers. Logo files remain private.

**BrandedCatalog**

| Column | Type | Constraints |
|---|---|---|
| id | UUID | PK |
| supplier_id | UUID | FK → Supplier, on delete restrict |
| source_catalog_id | UUID | FK → Catalog, on delete restrict |
| version | int | Not null; unique per source catalog |
| status | enum | `queued`, `processing`, `partial`, `completed`, `failed`, `cancelled` |
| pdf_storage_key | varchar(255) | Nullable until generated; private |
| products_csv_storage_key | varchar(255) | Nullable until generated; private |
| report_storage_key | varchar(255) | Nullable until generated; private |
| estimated_cost | numeric | Nullable |
| actual_cost | numeric | Nullable |
| created_by | UUID | FK → User |
| created_at | timestamptz | Not null |

Deleting a referenced supplier or source catalog is blocked until all associated
branded catalog versions have been explicitly deleted (FR-WLC-19).

**BrandedCatalogProduct**

| Column | Type | Constraints |
|---|---|---|
| id | UUID | PK |
| branded_catalog_id | UUID | FK → BrandedCatalog, on delete cascade |
| product_id | UUID | Nullable FK → Product, on delete set null |
| product_code | varchar | Product-code snapshot for this version |
| source_page_numbers | integer[] | Not null; 1-based physical source PDF pages |
| generated_page_numbers | integer[] | Not null; 1-based physical generated PDF pages |
| source_language | varchar | Nullable; source language tag |
| source_text | jsonb | Original-language product text and values, translations, and normalized SI values for this version |

Unique: (branded_catalog_id, product_id) where product_id is not null. The
generated PDF, product CSV, and version-specific source text remain associated
with this branded catalog version, including after a product is deleted.

**ProductImage**

| Column | Type | Constraints |
|---|---|---|
| id | UUID | PK |
| product_id | UUID | FK → Product, on delete cascade |
| storage_key | varchar(255) | Not null, unique; private |
| mime_type | varchar | Not null |
| size_bytes | bigint | Not null |
| source_catalog_id | UUID | Nullable FK → Catalog, on delete set null |
| source_page_number | int | Nullable; 1-based physical PDF page |
| created_at | timestamptz | Not null |

Every product may have zero or more distinct images, regardless of how the
images were added. Product images are private, product-owned files and survive
source catalog deletion; deleting a product removes its images through the
durable file-cleanup process.

**ProductAttributeValue**

| Column | Type | Constraints |
|---|---|---|
| product_id | UUID | FK → Product, on delete cascade |
| attribute_field_id | UUID | FK → AttributeField, on delete restrict |
| value_text | text | Nullable |
| value_number | numeric(18,4) | Nullable |
| value_boolean | boolean | Nullable |
| value_date | date | Nullable |
| option_id | UUID | FK → AttributeOption, nullable |

PK: (product_id, attribute_field_id). Exactly one value column (or `option_id`) is populated, matching the field's `data_type`; enforced in the service layer.

**ProductCategory** (join table)

| Column | Type | Constraints |
|---|---|---|
| product_id | UUID | FK → Product, on delete cascade |
| category_id | UUID | FK → Category, on delete cascade |
| | | PK (product_id, category_id) |

---

**AuditLog** (append-only)

| Column | Type | Constraints |
|---|---|---|
| id | UUID | PK |
| occurred_at | timestamptz | Not null, UTC |
| actor_user_id | UUID | FK → User, nullable (unknown user on failed login) |
| actor_email | varchar(254) | Not null (snapshot at time of action) |
| action | varchar(50) | Not null (for example `LOGIN_FAILED`, `SUPPLIER_UPDATE`) |
| outcome | enum | `success` or `failure`, not null |
| entity_type | varchar(50) | Nullable |
| entity_id | varchar(64) | Nullable |
| changes | jsonb | Nullable. Format: `{ "field": { "before": ..., "after": ... } }` |
| ip_address | varchar(45) | Nullable |
| request_id | varchar(64) | Not null |

No update or delete operations are permitted on this table.

---

## 6. API Specification

Base path: `/api/v1`. All responses are JSON except file downloads. Errors use the shape `{ "error": { "code": "string", "message": "string", "details": [] } }`.

### 6.1 Auth

| Method | Path | Description |
|---|---|---|
| POST | `/auth/login` | Body: `{ email, password }`. Sets session cookie. |
| POST | `/auth/logout` | Ends session. |
| GET | `/auth/me` | Returns current user. |

### 6.2 Suppliers

| Method | Path | Description |
|---|---|---|
| GET | `/suppliers?page&pageSize&q&category` | List with filters. `category` matches any selected ID or its descendants against direct or product-inherited categories. Pagination follows FR-LST-02. |
| POST | `/suppliers` | Create. Admin only. Optional `productCodePrefix` is normalized to uppercase and must be unique case-insensitively. |
| GET | `/suppliers/{id}` | Detail including effective `categories`, directly assigned `assignedCategories`, product-derived `inheritedCategories`, and nullable `productCodePrefix`. |
| PUT | `/suppliers/{id}` | Update name, address, directly assigned categories, and optional nullable `productCodePrefix`. Existing product codes do not change when the prefix is updated. Admin only. |
| DELETE | `/suppliers/{id}` | Delete (see §8.3). |

### 6.2A Supplier Contacts

| Method | Path | Description |
|---|---|---|
| GET | `/suppliers/{id}/contacts` | Authenticated list for a supplier. Returns `{ contacts: [...] }`, all records newest first. Audited as `SUPPLIER_CONTACT_LIST` against the supplier entity ID. |
| POST | `/suppliers/{id}/contacts` | Admin-only create. Body contains optional nullable `firstName`, `lastName`, `email`, `phoneNumber`, and `weChatId`. Returns `201` with `{ contact }`. |
| PUT | `/suppliers/{id}/contacts/{contactId}` | Admin-only full update. All five fields are optional and omitted fields are stored as null. Returns `{ contact }`; rejects a contact that does not belong to the supplier. |
| DELETE | `/suppliers/{id}/contacts/{contactId}` | Admin-only delete. Returns `204`; rejects a contact that does not belong to the supplier. |

A contact DTO contains `id`, `supplierId`, `firstName`, `lastName`, `email`,
`phoneNumber`, `weChatId`, `createdAt`, and `updatedAt`. Unknown supplier IDs and
unknown or mismatched contact IDs return `404 NOT_FOUND`, without revealing
whether a different supplier owns the contact. Mutating routes require the
normal authenticated `Origin` check.

### 6.2B Application Brand Profile

| Method | Path | Access | Behavior |
|---|---|---|---|
| GET | `/brand-profile` | Admin | Return the application-wide brand profile, if configured. |
| PUT | `/brand-profile` | Admin | Create or update company/legal identity, contact/address details, colors, optional fonts, and registration identifiers. |
| PUT | `/brand-profile/logo` | Admin | Upload or replace the private brand logo. |
| GET | `/brand-profile/logo` | Admin | Stream the private brand logo. |

### 6.3 Categories

| Method | Path | Description |
|---|---|---|
| GET | `/categories?q` | List categories with `parentId` and full translated `path`. |
| POST | `/categories` | Create. Body `name: { en, fr? }`, optional nullable `parentId`; `fr` defaults to `en`. |
| PUT | `/categories/{id}` | Rename and/or move. Body optional `name: { en, fr }` and nullable `parentId`; at least one is required and an omitted parent is unchanged. |
| GET | `/categories/{id}/deletion-impact` | Admin-only deletion preview: direct assignment counts, products left uncategorized and children moved. |
| DELETE | `/categories/{id}` | Delete and unlink, promoting immediate children to the deleted node's parent. |

### 6.4 Supplier Assets

| Method | Path | Description |
|---|---|---|
| GET | `/suppliers/{id}/assets` | List. |
| POST | `/suppliers/{id}/assets` | Upload (`multipart/form-data`, field `file`, optional `title`, `description`). |
| GET | `/assets/{assetId}/download` | Download with `Content-Disposition: attachment`. |
| PATCH | `/assets/{assetId}` | Update title or description. |
| DELETE | `/assets/{assetId}` | Delete. |

### 6.4A Supplier Catalogs

| Method | Path | Description |
|---|---|---|
| GET | `/catalogs` | Global list including unassigned catalogs. Query: `q` (searches name, version, supplier name), repeated `category` (any selected category or descendants of a catalog or effective supplier assignment), `status` (catalog analysis status), `page`, `pageSize`, and optional UUID `anchorId`. When the anchor matches the filters, the returned page contains it in pinned-first order; otherwise the requested page is returned. Each item includes nullable `supplierName`, catalog `categories`, effective `supplierCategoryNames`, and `analysisStatus`. |
| GET | `/catalogs/recent` | Up to eight catalogs the current user most recently viewed (newest first), each with `id`, `name`, `version`, `supplierName`, `analysisStatus`, and `viewedAt`. |
| GET | `/catalogs/{catalogId}` | Authenticated catalog metadata for a workspace. Audited as `CATALOG_VIEW`. |
| GET | `/suppliers/{id}/catalogs` | List, ordered by name then version. Each item includes `sizeBytes`, `updatedAt`, and `analysisStatus`. |
| POST | `/catalogs` | Upload (`multipart/form-data`, field `file`, optional `name`, `version`, `supplierId`, and JSON `tags` containing tag IDs). An omitted name is deduced from the vendor on physical pages 1–3 or generated from the sanitized filename. Admin only. Analysis is queued automatically for new catalogs when enabled. |
| POST | `/public/catalogs` | Machine-to-machine PDF upload using HTTPS and HTTP Basic with an active admin's email and password. Requires `X-Catalog-Upload: 1`; rejects `Origin` and `Sec-Fetch-*` headers and CORS preflights. Multipart field `file` is required; `name` is optional and follows the same vendor deduction and filename fallback as browser uploads. Returns `201` with `{ catalog }`; no session is created. See [public upload specification](spec/public-catalog-upload-api.md). |
| POST | `/suppliers/{id}/catalogs` | Upload for an existing supplier using the same fields; catalog categories are merged into that supplier. Admin only. |
| POST | `/catalogs/populate` | Admin only. Body: `catalogIds` (1–500 UUIDs for `immediate`, 1–2000 UUIDs for `batch`) and optional `mode` (`immediate` or `batch`). For each catalog, queues supplier analysis if it has no supplier and tag analysis if it has no tags. Returns `results: [{ catalogId, outcome }]` where outcome is `queued`, `complete` (nothing missing) or `running` (and `runId` for batch mode). Returns 503 `FEATURE_DISABLED` when analysis is disabled. |
| GET | `/catalogs/{catalogId}/extraction` | Get analysis status, progress, errors, and extracted product candidates. `supplierJobId` identifies the latest supplier analysis when it has completed, independently of the latest overall job, or is null otherwise. Returns 503 `FEATURE_DISABLED` when analysis is disabled. |
| POST | `/catalogs/{catalogId}/extraction` | Queue a new analysis or retry after a completed/failed run. Admin only. Returns 503 `FEATURE_DISABLED` when analysis is disabled. |
| POST | `/catalogs/{catalogId}/extraction/preview` | Admin-only, read-only review of the latest completed analysis. Body: `jobId` and distinct zero-based product `indexes`. Returns selected products, missing required information, existing or repeated SKU warnings, extracted attribute examples and possible matches to existing set fields. Preview mappings are suggestions and do not create or import records. |
| POST | `/catalogs/{catalogId}/extraction/import` | Admin-only confirmed import using the latest completed analysis and an already assigned supplier. Name comes from the analysis and SKU is required; cost, currency and minimum quantity may be omitted. For products with category suggestions, `categoryDecisions` explicitly maps each suggestion to an existing `categoryId` or approves creation under nullable `parentId`; `additionalCategoryIds` adds other direct assignments. `categoryTreeVersion` from the preview is required for category decisions and additional assignments; a changed tree requires a refreshed review. Attribute mappings select an existing `attributeId`, explicitly create a text attribute with `attributeId: null`, or skip it with `attributeId: null, skip: true`. Only exact compatible independent attributes can be reused without an explicit mapping. Each product's `attributeValues` supplies reviewed values by extracted name for typed or unit-bearing mappings; select values are option IDs and booleans are JSON booleans. Existing supplier SKUs are skipped; approved categories, attributes, products, values and audit entries are created in one transaction. |
| GET | `/catalogs/{catalogId}/download` | Download with `Content-Disposition: attachment`. |
| GET | `/catalogs/{catalogId}/view` | Authenticated inline PDF stream for the catalog workspace, with `Content-Disposition: inline`, `private, no-store` caching, and a `CATALOG_PDF_VIEW` audit entry. |
| PATCH | `/catalogs/{catalogId}` | Update `name`, `version`, nullable `supplierId`, and/or `categories` (at least one required). Admin only. |
| DELETE | `/catalogs/{catalogId}` | Delete the catalog and its file. Admin only; returns `409 CONFLICT` while branded versions reference it. |

### 6.4B Branded Catalogs

| Method | Path | Access | Behavior |
|---|---|---|---|
| GET | `/catalogs/{catalogId}/branded-catalogs/estimate` | Admin | Locally count source pages and return the configured cost estimate and preflight status. Does not send catalog content to a provider. |
| POST | `/catalogs/{catalogId}/branded-catalogs` | Admin | Start a new conversion/version for the assigned source catalog. Requires `confirmCloudProcessing: true` and `confirmRedistributionRights: true`; optional `costCapUsd` raises this run's configured cap. |
| GET | `/branded-catalogs` | Authenticated user | List branded catalogs and their suppliers; optional `supplierId`, `page`, and `pageSize` filters. |
| GET | `/suppliers/{supplierId}/branded-catalogs` | Authenticated user | List branded catalog versions for the supplier; optional `page` and `pageSize`. |
| GET | `/branded-catalogs/{brandedCatalogId}` | Authenticated user | Return conversion status, source links, and available outputs. |
| POST | `/branded-catalogs/{brandedCatalogId}/cancel` | Admin | Cancel active work; retain completed products and partial outputs. |
| POST | `/branded-catalogs/{brandedCatalogId}/retry` | Admin | Resume failed steps only. |
| GET | `/branded-catalogs/{brandedCatalogId}/view` | Authenticated user | Stream the branded PDF inline for optional preview. |
| GET | `/branded-catalogs/{brandedCatalogId}/download` | Authenticated user | Download the private branded PDF. |
| GET | `/branded-catalogs/{brandedCatalogId}/products.csv` | Authenticated user | Download the product CSV; `includeSupplierSku=true` opts into the supplier SKU column, which is otherwise omitted. |
| GET | `/branded-catalogs/{brandedCatalogId}/report.csv` | Authenticated user | Download the processing report. |
| DELETE | `/branded-catalogs/{brandedCatalogId}` | Admin | Delete a terminal version, its version-specific records, and private output files through the durable cleanup process. Products, codes, images, and audit history are retained. |

### 6.5 Attribute Sets

| Method | Path | Description |
|---|---|---|
| GET | `/attributes` | List active independent attributes, including type, unit, options and value usage. |
| POST | `/attributes` | Admin-only creation. Body: `name`, optional `dataType` (defaults to text), optional `unit`, and `options` for select fields. |
| PUT | `/attributes/{id}` | Admin-only rename with `name: { en, fr }`; type, unit and options cannot be changed. |
| DELETE | `/attributes/{id}` | Admin-only removal: archives if used, otherwise deletes. |
| POST | `/attributes/migrate-legacy` | Admin-only conversion of compatible legacy set fields. Returns converted fields and conflicts; each conversion commits independently. |
| GET | `/attribute-sets` | List. |
| POST | `/attribute-sets` | Create. Body `name: { en, fr? }`; `fr` defaults to `en`. Optional `fields` creates initial fields in the same transaction. |
| GET | `/attribute-sets/{id}` | Detail including fields and options. |
| PUT | `/attribute-sets/{id}` | Rename. Body `name: { en, fr }`. |
| DELETE | `/attribute-sets/{id}` | Delete if unused. |
| POST | `/attribute-sets/{id}/fields` | Add field. |
| POST | `/attribute-sets/{id}/shared-fields` | Add an existing independent attribute, with an optional set-specific `isRequired` flag. |
| POST | `/attribute-sets/{id}/shared-fields/create` | Atomically create a reusable attribute and add it to the set. |
| POST | `/attribute-sets/{id}/fields/{fieldId}/share` | Convert a legacy set field into a shared attribute or merge it with an explicitly selected compatible independent attribute. |
| PUT | `/attribute-sets/{id}/fields/{fieldId}` | Update field. |
| POST | `/attribute-sets/{id}/fields/reorder` | Body: ordered list of field IDs. |
| DELETE | `/attribute-sets/{id}/fields/{fieldId}` | Archive if used, otherwise delete. |

### 6.6 Products

| Method | Path | Description |
|---|---|---|
| GET | `/products?page&pageSize&supplierId&q&category&uncategorized` | Global list, including `productCode` when assigned. Repeated `category` IDs match any selected category or descendant. `uncategorized=true` also includes products with no direct category (OR with any selected categories). |
| GET | `/suppliers/{id}/products` | Products for one supplier. |
| POST | `/suppliers/{id}/products` | Create product under supplier. Body `name: { en, fr? }` (`fr` defaults to `en`), optional `description: { en?, fr? }` (FR-PRD-10), and optional `categories` (category IDs or names). |
| GET | `/products/{id}` | Detail including categories, attribute values, nullable `productCode`, and an `images` array of non-sensitive image metadata. |
| PUT | `/products/{id}` | Update. Body may include `name`, `description`, `categories`, `attributeSetId`, and `attributeValues`. |
| DELETE | `/products/{id}` | Delete. |
| GET | `/products/{id}/images` | List the product's image metadata, without storage keys or public URLs. |
| POST | `/products/{id}/images` | Admin-only upload of one image; adds to the collection without replacing other images. |
| GET | `/products/{id}/images/{imageId}` | Authenticated stream of a private product image; audit the view. |
| PUT | `/products/{id}/images/{imageId}` | Admin-only replacement of one image; preserve all other images. |
| DELETE | `/products/{id}/images/{imageId}` | Admin-only removal of one image. |

---

### 6.7 Users (admin only)

| Method | Path | Description |
|---|---|---|
| GET | `/users?page&pageSize&q` | List users. |
| POST | `/users` | Create user. |
| GET | `/users/{id}` | Detail. |
| PATCH | `/users/{id}` | Update display name, role, or active flag. |
| POST | `/users/{id}/reset-password` | Set temporary password; forces change at next login. |
| POST | `/users/me/password` | Change own password (any user). |

### 6.8 Audit Log (admin only)

| Method | Path | Description |
|---|---|---|
| GET | `/audit-log?page&pageSize&userId&action&entityType&from&to` | List with filters. |
| GET | `/audit-log/{id}` | Detail, including changes. |

---

## 7. Validation Rules

| Entity | Rule |
|---|---|
| Supplier.name | Required; trimmed; 1–200 chars; unique case-insensitive. |
| Supplier.product_code_prefix | Optional; normalized to uppercase; unique case-insensitive. Updating it does not change existing product codes. |
| SupplierContact fields | Optional and nullable. Trimmed; first name ≤ 100 chars, last name ≤ 100, email ≤ 254, phone number ≤ 50, WeChat ID ≤ 100. A fully null record is valid. Duplicate field values are valid. |
| SupplierContact.email | Empty values become null; otherwise a syntactically valid email address. |
| Category.name | Required; trimmed; 1–100 chars; unique case-insensitive among siblings. |
| Product.name | Required; trimmed; 1–200 chars. |
| Product.supplier_sku | Required and trimmed for manual creation; nullable for FR-WLC products; when present, 1–100 chars and unique per supplier. |
| Product.min_quantity | Integer; ≥ 0. |
| Product.cost | Decimal; ≥ 0; max 2 decimal places. |
| Product.currency | Valid ISO 4217 alphabetic code (for example `USD`, `EUR`). |
| AttributeField.number | Integer; within ±2,147,483,647. |
| AttributeField.decimal | Numeric; max 4 decimal places. |
| AttributeField.select | Value must be an existing option of that field. |
| AttributeField.date | ISO 8601 date (`YYYY-MM-DD`). |
| Asset upload | Any file type; size ≤ configured max. An invalid or overly long MIME type is stored as `application/octet-stream`. |
| Catalog upload | PDF MIME type, `%PDF-` signature, size ≤ configured max. |
| Catalog name | Stored name is trimmed and 1–200 characters. On all upload endpoints, omitted, empty, or whitespace-only names trigger vendor deduction from physical pages 1–3 and then sanitized-filename fallback. A non-empty supplied name is preserved. |
| Catalog version | Trimmed, 1–50 characters, optional. |
| Catalog upload | Same rules as asset upload. |
| Password (on creation or reset) | Minimum 12 characters. |

---

## 8. Business Rules

### 8.1 Attribute Values

- Values are validated against the field definition when a product is saved.
- Required fields of the assigned attribute set must have a value before the product can be saved.
- Archived fields are not shown or validated on new saves, but existing values are kept and returned in detail responses.

### 8.2 Attribute Set Changes

- Changing a product's attribute set deletes values for fields not in the new set. The UI must confirm first.
- A field's `data_type` cannot change if any `ProductAttributeValue` references it.

### 8.3 Deletion Rules

| Action | Behavior |
|---|---|
| Delete supplier | Blocked if the supplier has products or branded catalog versions. Contacts, assets and their files are deleted. Catalogs and their files are retained and become unassigned. |
| Delete supplier contact | Deletes only the selected contact. |
| Delete category | Removes direct supplier, product and catalog links and promotes immediate children, subject to sibling-name conflicts. |
| Delete attribute set | Blocked if any product references it. |
| Delete attribute field | Archived if any product has a value for it; otherwise deleted. |
| Delete product | Deletes its attribute values and image metadata; private image files are removed through the durable cleanup process. |
| Delete asset | Deletes the stored file and metadata. |
| Delete catalog | Blocked while branded catalog versions reference it; otherwise deletes the stored file and metadata. |
| Delete branded catalog version | Admin-only; active versions must be cancelled first. Removes version outputs and version-specific records, but not products, product codes/reservations, product images, or audit history. File cleanup uses the durable cleanup process. |

---

### 8.4 User Management and Audit

- The last active admin cannot be deactivated or demoted.
- Deactivating a user revokes all of their sessions.
- A password reset sets `must_change_password`. Until the user changes it, only the password change and logout endpoints are available.
- Audit entries are never pruned or edited.

---

## 9. Non-Functional Requirements

| ID | Category | Requirement |
|---|---|---|
| NFR-01 | Security | Passwords hashed with bcrypt (cost ≥ 12) or argon2id. |
| NFR-02 | Security | All API inputs validated with a schema library (for example Zod). |
| NFR-03 | Security | CSRF protection for cookie-authenticated, state-changing requests. |
| NFR-04 | Security | Secure HTTP headers (for example via helmet); CORS restricted to the app origin. |
| NFR-05 | Security | Authorization checked on every resource; no direct storage URLs exposed. |
| NFR-06 | Security | No secrets in source control; configuration via environment variables. |
| NFR-07 | Security | Parameterized queries only (ORM-managed). |
| NFR-08 | Performance | List endpoints respond in under 300 ms at 10,000 suppliers and 100,000 products, given indexes. |
| NFR-09 | Performance | Uploads up to the configured maximum complete without timeout. |
| NFR-10 | Reliability | Multi-step writes (for example, supplier + categories) run in a transaction. |
| NFR-11 | Reliability | Failed uploads leave no orphaned file or metadata. |
| NFR-12 | Observability | Structured logs with request ID; errors logged without sensitive data. |
| NFR-13 | Maintainability | Database changes made through versioned migrations. |
| NFR-14 | Accessibility | Keyboard-navigable forms; labeled inputs; WCAG 2.1 AA target. |
| NFR-15 | Localization | Currency and date display respect the configured locale; English UI in this release. |
| NFR-16 | Portability | Application runs locally via Docker Compose (app + PostgreSQL). |
| NFR-17 | Auditability | Audit entries are append-only and written in the same transaction as the change they record. |
| NFR-18 | Security | The Basic-authenticated catalog upload endpoint accepts machine-to-machine requests only, requires HTTPS in production, rejects browser Origin and Fetch Metadata headers and preflights, and rate-limits authentication failures per account and IP. Credentials and file contents must never be logged. Production Fastify binds to loopback behind a trusted TLS proxy that overwrites forwarding headers. |

---

## 10. Indexes

| Table | Index | Purpose |
|---|---|---|
| Supplier | `lower(name)` unique | Duplicate prevention, search. |
| Supplier | `lower(product_code_prefix)` unique where set | Supplier code-prefix uniqueness for FR-WLC. |
| Category | `(parent_id, name_key)` unique, including roots | Sibling duplicate prevention. |
| SupplierCategory | `category_id` | Supplier category search. |
| ProductCategory | `category_id` | Product and inherited supplier category search. |
| Product | `supplier_id` | Supplier product list. |
| Product | `(supplier_id, lower(supplier_sku))` unique where set | Supplier SKU uniqueness. |
| Product | `product_code` unique where set | Global product-code uniqueness. |
| Product | `lower(name)` | Name search. |
| ProductCodeReservation | `code` unique | Prevent product-code reuse after product deletion. |
| ProductCodeReservation | `product_id` unique where set | At most one reserved code per product. |
| BrandedCatalog | `(source_catalog_id, version)` unique | Versioned branded outputs for a source catalog. |
| BrandedCatalog | `supplier_id` | Supplier branded-catalog list. |
| BrandedCatalogProduct | `(branded_catalog_id, product_id)` unique where product is set | Product references per branded version. |
| ProductImage | `(product_id, created_at, id)` | Stable product image listing. |
| SupplierAsset | `supplier_id` | Asset list. |
| SupplierContact | `(supplier_id, created_at desc, id desc)` | Supplier contact list in deterministic newest-first order. |
| Catalog | `supplier_id` | Catalog list. |
| AttributeField | `(attribute_set_id, sort_order)` | Ordered fields. |
| Session | `expires_at` | Cleanup of expired sessions. |
| User | `lower(email)` unique | Login lookup. |
| AuditLog | `occurred_at` | Chronological listing. |
| AuditLog | `(actor_user_id, occurred_at)` | Filter by user. |
| AuditLog | `(entity_type, entity_id)` | Filter by entity. |
| AuditLog | `(action, occurred_at)` | Filter by action. |

---

## 11. Configuration

| Variable | Description | Default |
|---|---|---|
| `DATABASE_URL` | PostgreSQL connection string | – |
| `CATALOG_EXTRACTION_ENABLED` | Enable manual Gemini catalog analysis | `false` |
| `GEMINI_API_KEY` | Server-side Google AI Studio API key; required when analysis is enabled | – |
| `GEMINI_MODEL` | Gemini model used for catalog analysis | `gemini-3.1-flash-lite` |
| `CATALOG_EXTRACTION_MAX_PAGES` | Maximum pages analyzed per catalog | 300 |
| `CATALOG_EXTRACTION_MAX_MB` | Maximum catalog PDF size in MiB accepted for analysis | 50 |
| `CATALOG_EXTRACTION_CONCURRENCY` | Maximum concurrent catalog jobs | 1 |
| `SESSION_SECRET` | Secret for session signing | – (required) |
| `SESSION_IDLE_MINUTES` | Idle session timeout | 480 |
| `UPLOAD_DIR` | Local storage path for assets | `./storage/assets` |
| `MAX_UPLOAD_MB` | Maximum size in MiB for session-authenticated asset and catalog uploads | 25 |
| `PUBLIC_CATALOG_MAX_UPLOAD_MB` | Maximum size in MiB for public catalog API uploads | 100 |
| `DEFAULT_CURRENCY` | Currency pre-selected in new product forms (ISO 4217) | `USD` |
| `LOGIN_RATE_LIMIT` | Attempts per 15 minutes per IP | 10 |
| `APP_ORIGIN` | Allowed frontend origin | `http://localhost:5173` |

Gemini generation responses log the job ID, prompt, model and available input, output, thinking, cached and total token counts at info level, without catalog content. Missing usage metadata is logged as a warning. Failed requests may not include usage, so provider billing remains authoritative. For Prompt B, `gemini-3.1-flash-lite` explicitly uses its minimum thinking level; other models retain their provider defaults.

---

## 12. Error Handling

| HTTP | Code | Used when |
|---|---|---|
| 400 | `VALIDATION_ERROR` | Input fails validation. |
| 401 | `UNAUTHENTICATED` | Missing or expired session, or invalid HTTP Basic credentials on the public catalog upload endpoint. |
| 403 | `FORBIDDEN` | CSRF failure or insufficient permission. |
| 404 | `NOT_FOUND` | Resource does not exist. |
| 409 | `CONFLICT` | Duplicate name or SKU, or delete blocked by references. |
| 413 | `PAYLOAD_TOO_LARGE` | Upload exceeds limit. |
| 415 | `UNSUPPORTED_MEDIA_TYPE` | Unsupported upload media type, including catalog and product-image uploads. |
| 429 | `RATE_LIMITED` | Too many login attempts. |
| 500 | `INTERNAL_ERROR` | Unhandled error (generic message returned). |

---

## 13. Testing Strategy

| Level | Scope | Tools |
|---|---|---|
| Unit | Validators, attribute value validation, business rules | Vitest |
| API | All endpoints, auth, validation, error codes | Vitest + Supertest |
| Database | Migrations, constraints, cascades | Test PostgreSQL container |
| E2E | Login → create supplier → upload PDF → add product with attributes | Playwright |
| Security | Authorization on every route, upload validation, CSRF | Automated tests + manual review |

Acceptance tests must cover every requirement ID in §4.

Branded catalog tests shall additionally cover:

- The separate explicit start action, admin-only start/cancel/retry, standard
  read/download access, CSRF/Origin enforcement, and private PDF/CSV streams.
- Admin-only brand-profile settings, profile-required conversion, and supplier
  prefix normalization and uniqueness.
- Benchmarks using 3–5 varied catalogs; measured extraction and Chinese
  translation accuracy; provider data-retention terms; and model fallback or
  visible failure when the quality bar is not met.
- Supplier-brand and price removal, manufacturer/product identity retention,
  Chinese text in page images, low-confidence translation flags, watermarked
  image omission, cover/table-of-contents links, category ordering, and page
  references in both PDFs.
- Product-code prefix uniqueness, concurrent sequence allocation, global
  uniqueness, no reuse after deletion, retries without duplicate products,
  per-supplier matching, conflicting reused SKUs, absent supplier SKUs, and
  product update history.
- Automatic category/attribute mapping, uncategorized products, preservation
  of unmatched specifications, original and SI measurement values, and
  uncertain-unit reporting.
- Product CSV shape, source-language fields, dynamic attribute columns,
  supplier-SKU opt-in, UTF-8/BOM handling, omitted uncertain products, and
  private download access.
- Supplier/source-catalog deletion conflicts while branded versions exist;
  admins can delete only terminal versions after confirmation. Active versions
  must be cancelled first. Version deletion removes outputs/associations through
  durable cleanup while leaving products, codes, images, and audit history
  intact; blocked-delete UI links to the affected versions.
- Multiple private images per product across manual uploads, catalog imports,
  and branded catalogs; replacing or deleting one image leaves the others
  intact, and source-catalog deletion does not remove product-owned image files.
- Product and source-catalog deletion clean up private image files and null
  image source-catalog references without leaving storage or database orphans.
- Partial failure, cancellation, retry of failed steps only, retained prior
  versions, processing reports, cost estimates/caps, and audit records.

Supplier contact tests shall additionally cover:

- API list, create, update, and delete for authenticated admins; standard users
  can list but receive `403 FORBIDDEN` on every mutation.
- Anonymous requests, invalid supplier/contact UUIDs, unknown suppliers,
  mismatched supplier/contact ownership, and the `404 NOT_FOUND` response that
  does not reveal ownership.
- Trimming and null normalization, a fully blank record, duplicate records,
  every length boundary, invalid email, and free-form international phone text.
- Newest-first deterministic ordering and an unpaginated response.
- Contact audit entries and before/after values, including an all-null contact.
- Database cascade behavior when a supplier is deleted, its ordered query
  index, and the transaction boundary for each write.
- Dialog validation, admin-only controls, responsive card placement, em-dash
  placeholders, and `mailto:` links for only non-empty email values.

---

## 14. Delivery Milestones

| Milestone | Scope | Exit criteria |
|---|---|---|
| M1 | Project setup, database, authentication, roles, user management, audit logging (FR-AUTH, FR-ROL, FR-USR, FR-AUD) | Users can log in and out; roles enforced; every action is audited. |
| M2 | Suppliers, supplier contacts, categories, supplier assets, supplier catalogs (FR-SUP, FR-SCT, FR-CAT, FR-AST, FR-CLG) | Supplier/contact CRUD works; PDF upload and download verified. |
| M3 | Attribute sets, products, dynamic attribute forms (FR-ATS, FR-PRD) | Products created with attribute values per set. |
| M4 | UI polish, tests, security review, Docker Compose (FR-UI, NFR) | All tests green; security checklist complete. |
| M5 | Branded catalog generation, product-code/CSV support, and multi-image product support (FR-WLC, FR-PRD-14, FR-IMG) | Benchmark meets the quality bar; versioned branded PDFs, product CSVs, and private product-image collections are protected, traceable, and covered by tests. |

---

## 15. Future Enhancements (out of scope)

- Full-text search across suppliers and products.
- Additional data types (multi-select, file attributes, currency).
- Spreadsheet import/export remains out of scope except for the branded catalog product CSV in FR-WLC; Excel export is not included.
- Cloud object storage (S3 / Azure Blob).
- Product price history.

---

## 16. Resolved Decisions

All open questions from draft 0.1 have been resolved. See §2.
