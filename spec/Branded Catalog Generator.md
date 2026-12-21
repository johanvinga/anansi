# Branded Catalog Generator

Status: **Agreed feature definition; incorporated into SPEC.md v0.4; not
implemented.** [SPEC.md](../SPEC.md) is the source of truth for requirements
and current application behavior. This document provides additional feature
detail and does not change existing catalog analysis or product-import
behavior.

## Goal

Let an admin convert an existing supplier PDF catalog into an English,
white-label PDF, create or update supplier-specific product records with
permanent internal product codes, and export a product CSV. The generated
catalog and products remain linked internally to the original supplier and
source catalog.

## Scope and workflow

- Conversion is a separate, explicit admin action on a catalog already linked
  to a supplier. It does not start on upload or as a side effect of existing
  catalog analysis. If the source catalog has no supplier, assign one before
  conversion so products and codes have a supplier context.
- Process the entire source PDF. Classify its pages, then include product pages
  and relevant technical, safety, and product-support content. Omit
  supplier-specific introductions, promotions, and terms.
- Conversion runs asynchronously. Admins can see the current processing stage
  and reliable progress, cancel a run, and retry failed steps only. Cancellation
  and partial failure retain completed products; a partial branded PDF is
  generated when possible. The report identifies skipped or failed work.
- Each completed run creates a version of the branded catalog. Keep earlier
  versions. When a product is absent from a later version, mark it as absent
  from the latest catalog; do not delete or archive it automatically.
- An admin may optionally preview the resulting PDF, but preview and approval
  are not required. Generation and product creation are automatic after the
  admin starts the run.
- Do not add a permission-verification gate. The operator remains responsible
  for having the rights needed to modify and redistribute source material.

## PDF transformation and content

- Use a hybrid transformation: preserve the source layout where supplier marks
  can be removed cleanly; rebuild difficult pages with a consistent branded
  template. Rebuilt pages use the dimensions of the source page being replaced
  and adapt the product layout to its content.
- Remove supplier identity from the output, including supplier names, logos,
  contact details, websites, social links, QR codes, watermarks, promotional
  text, supplier SKUs, and all prices. Do not print supplier or source-catalog
  references in the PDF.
- Keep product and manufacturer identities, manufacturer/model numbers,
  accurate product information, and relevant safety or legal information.
  Replace supplier design colors with the brand palette, but do not recolor
  product images or remove product color information.
- If a supplier watermark is embedded in a product image, remove it where
  practical. If cleanup would damage the image, omit that image and report it.
  Save distinct available product images to the product record; a missing image
  does not block product creation.
- The PDF contains no prices, whether from the supplier or another source.
  Price-list and pricing workflows remain separate from this feature.
- Add a branded cover using the fixed company profile. Use the generated title
  "Product Catalog" and list the included categories as a subtitle. Put the
  full company identity on the cover; use only the logo and company name in
  page footers. Tax or business-registration identifiers are optional profile
  fields and appear only when enabled.
- Provide one fixed brand profile with the company logo, legal/company name,
  contact and address details, brand colors supplied by the user, and optional
  brand fonts. Use a readable default font if no brand font is supplied.
- Always include a table of contents with category names, product-page numbers,
  and clickable links. Group products by their mapped category, put
  uncategorized products in a final "Other products" section, and preserve
  source order within each category. Leave the cover and contents unnumbered;
  start printed page numbering at 1 on the first product page.
- Show each generated product code beside the product name and replace the
  supplier SKU where it appears in the source layout. Product records link
  internally to both the original source page and the generated PDF page.
  These references are clickable and use 1-based physical PDF pages.

## Language and extraction quality

- The target language is English. Translate visible Simplified and Traditional
  Chinese text, including text embedded in images, while preserving product,
  manufacturer, and model identifiers as appropriate. Supplier-identifying
  text is removed rather than translated.
- Keep original source-language product names, descriptions, and extracted
  values alongside the English versions. If Chinese translation confidence is
  low, retain the original Chinese text in the PDF and product data and flag
  the affected product/page in the report.
- Other detected languages may be translated best-effort, but are outside the
  initial quality guarantee and must be marked unverified in the report.
- Test candidate models on 3-5 varied supplier catalogs, including different
  layouts and scanned/text-based PDFs. Evaluate each AI task separately and
  select the least expensive model that passes the quality bar for that task.
- The benchmark must achieve, across the combined sample set:
  - At least 98% accuracy for extracted product names and specifications.
  - At least 98% fidelity for Chinese-to-English translation.
  - No duplicate generated product codes and no visible supplier branding in
    the branded output.
- Investigate any individual catalog that falls below the 98% bar. For a
  production run with a catalog-specific quality failure, retry with another
  tested model for that task; if it still fails, stop that portion and report
  the failure rather than lowering the quality bar.
- Cloud AI providers may receive catalog content only if their terms prevent
  training on it and limit retention. Show estimated cost before a run and
  actual cost in the report. Enforce a configurable per-run cost cap; choose
  its default after benchmarking. Do not start a run whose estimate exceeds
  the cap unless an admin raises the limit.

## Product records and product codes

- Automatically create official product records from confidently extracted
  products. Assign product codes only to products created or confidently
  matched through this workflow; do not backfill unrelated products. Create
  separate records for the same physical product when it is supplied by
  different suppliers.
- Keep the supplier's original SKU internally when present for matching and
  traceability, but never print it in the branded PDF. The source supplier SKU
  may be absent on a product created by this feature; in that case, keep it
  absent rather than inventing a supplier SKU.
- Add a distinct, required internal product code, globally unique across
  suppliers and catalogs. Use an uppercase supplier prefix and a six-digit,
  zero-padded sequence, for example `ACME-000123`.
- Use a manually assigned, unique prefix for a supplier when available. If it
  is missing, generate a short acronym from the supplier name and add a numeric
  suffix if needed to keep the prefix unique. Continue one sequence per
  supplier across catalogs.
- Reuse a supplier's product record and code across that supplier's catalogs
  when the source SKU/model matches, or when product details match with high
  confidence. Do not reuse codes across suppliers. If a generated code
  collides, allocate the next unused sequence and report the collision.
- Product codes are permanent and are never reused, including after a product
  is archived or deleted. Supplier renames do not change existing prefixes or
  product codes.
- If a supplier reuses an SKU for a substantially different product, create a
  separate product with a new code and report the conflict. When the same
  supplier product is confidently matched in a newer catalog, update its
  product details from the latest source and retain change history.
- Skip products whose extraction is too uncertain; do not create an
  official product from a guess. Include successful products in a partial PDF
  and product CSV where possible, and list skipped products in the processing
  report.
- Extract product name, manufacturer/model, description, specifications, and
  distinct product images when present. Assign a product to existing categories
  only when the match is confident; otherwise leave it uncategorized. Do not
  create categories or attribute fields automatically.
- Map specifications only to confident matches in existing attributes. Keep
  unmatched or uncertain specifications in the product description and report
  them. Preserve original measurement values and units alongside normalized
  SI values. Display normalized SI values in the PDF. If unit conversion is
  uncertain, retain the original value, leave its normalized value blank, and
  report it.

## Product CSV export

- Generate a separate product-data CSV at conversion completion. It contains
  all successfully processed products found in that source catalog, including
  existing products that were matched and updated; omit skipped/uncertain
  products. The CSV contains no price or cost fields.
- Include the product code, English and original source-language names and
  descriptions, supplier, manufacturer/model, category, specifications, source
  catalog, and original and generated page references.
- Use one row per product, stable machine-friendly `snake_case` headers, and
  columns for the union of matched attributes across the export. Leave an
  attribute cell blank when that product has no value.
- Keep the supplier SKU in product data for matching, but make its CSV column
  optional and off by default. Allow an admin to opt in when exporting.
- Use UTF-8, comma-delimited CSV with standard quoting and an Excel-compatible
  BOM. Provide the export when the run completes and keep it available from
  the branded catalog details under its supplier.
- Admins generate and cancel conversions. All authenticated users may view
  and download branded PDFs and product CSVs. Do not create public share links;
  users download files and distribute them outside the application.

## Reports, audit, and access

- Show an in-app processing summary and provide a downloadable processing
  report CSV. Include failed or skipped products/pages, retained untranslated
  Chinese, unverified-language translations, omitted watermarked images,
  uncertain category/attribute/unit mappings, SKU/code conflicts, and model
  quality failures. Do not send email notifications.
- Report job stages and progress where reliable, estimated and actual model
  costs, and the final branded PDF and product CSV.
- Follow the application's existing authentication, role, private-file,
  CSRF/Origin, and append-only audit requirements. Audit conversion starts,
  cancellations, retries, product changes, catalog/PDF views, and downloads.
  Keep the original supplier/catalog relationship available only in the
  application; do not leak private storage paths or URLs.

## Implementation boundaries and dependencies

This feature is not implemented and does not change current behavior. Follow
[SPEC.md](../SPEC.md) for the canonical requirements. In particular:

- Keep conversion as a separate, explicit admin action. Existing catalog
  upload and analysis must not create products or start conversion.
- Automatic category/attribute mapping and SI normalization apply only to this
  branded-catalog workflow. Existing catalog imports retain their manual
  review and no-assumed-conversion requirements.
- A supplier SKU may be absent only for products created by this workflow;
  manual product creation continues to require one.
- Product codes are assigned only to products created or matched through this
  workflow. They are globally unique, permanent, and not backfilled onto
  unrelated products.
- The product CSV is the spreadsheet-export exception. It contains no prices
  or cost fields, and its supplier SKU column is off by default.
- Preserve original source-language text per branded-catalog version while
  storing translated product fields according to the existing localization
  requirements.

The separate [catalog product images proposal](./catalog-product-images.md)
limits products to one image; this proposal calls for retaining multiple
distinct product images. Reconcile image cardinality, ownership, and lifecycle
before implementing either proposal. Any schema/API changes require a versioned
Prisma migration; never edit an applied migration.

## Acceptance criteria

- Uploading or analyzing a source catalog alone never starts white-label
  conversion. Only an explicit admin action starts it.
- Representative test catalogs meet the extraction, translation, branding,
  and code uniqueness thresholds. Low-quality runs retry only with a tested
  alternative model, then fail visibly if the bar is still missed.
- The generated PDF contains no supplier branding, supplier SKU, or prices;
  retains manufacturer identity and relevant safety/product content; includes
  the required cover, table of contents, category sections, product codes, and
  page numbering; and links back to the original source internally.
- Product codes remain unique and stable across suppliers, catalogs, retries,
  supplier renames, and archived/deleted products. Matching updates only the
  confidently matched supplier product; conflicts and uncertain items are
  reported without corrupting existing records.
- Product records and CSV exports preserve original values, English
  translations, SI-normalized measurements, source page references, and
  category/attribute decisions. Uncertain conversions are never fabricated.
- Partial failure and cancellation retain completed products and available
  partial outputs; retry does not duplicate products or codes. Catalog versions
  and prior source/output page links remain available.
- Verify admin-only generation/cancellation/retry, authenticated read access,
  private PDF/CSV delivery, audit records, processing reports, cost caps, and
  absence of credentials, PDF contents, storage keys, or private URLs in logs
  and API responses.
