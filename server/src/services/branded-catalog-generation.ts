import { loadImage, PDFDocument, type SKRSContext2D } from "@napi-rs/canvas";

export interface BrandedCatalogProductSnapshot {
  productId: string;
  productCode: string;
  supplierSku: string | null;
  supplierName: string;
  sourceCatalogName: string;
  nameEn: string;
  nameOriginal: string | null;
  manufacturer: string | null;
  model: string | null;
  descriptionEn: string | null;
  descriptionOriginal: string | null;
  sourceLanguage: string;
  categoryName: string | null;
  sourcePageNumbers: number[];
  generatedPageNumbers: number[];
  sourceWidth: number;
  sourceHeight: number;
  specifications: Array<{
    nameEn: string;
    nameOriginal: string | null;
    valueEn: string;
    valueOriginal: string | null;
    siValue: string | null;
    siUnit: string | null;
  }>;
  images: Buffer[];
}

export interface BrandedCatalogSupportPage {
  sourcePageNumber: number;
  width: number;
  height: number;
  english: string;
  original: string | null;
}

export interface BrandedCatalogReportRow {
  type: string;
  sourcePage: number | null;
  product: string | null;
  details: string;
}

export interface BrandedCatalogBrand {
  companyName: string;
  legalName: string | null;
  email: string | null;
  phone: string | null;
  website: string | null;
  street: string | null;
  city: string | null;
  stateRegion: string | null;
  postalCode: string | null;
  country: string | null;
  taxIdentifier: string | null;
  businessRegistrationId: string | null;
  showRegistrationIds: boolean;
  brandFont: string | null;
  brandColors: { primary: string; secondary: string; accent: string };
  logo: Buffer | null;
}

export interface BrandedCatalogGeneratedOutput {
  pdf: Buffer;
  productsCsv: Buffer;
  productsCsvWithSku: Buffer;
  reportCsv: Buffer;
  products: BrandedCatalogProductSnapshot[];
}

const A4_WIDTH = 595.28;
const A4_HEIGHT = 841.89;
const FOOTER_HEIGHT = 36;
const MIN_CONFIDENCE = 0.98;

function scaledPageSize(width: number, height: number): { width: number; height: number } {
  if (![width, height].every((dimension) => Number.isFinite(dimension) && dimension > 0)) {
    throw new Error("Branded catalog page dimensions must be positive finite numbers.");
  }
  const scale = Math.min(1, 1_200 / width, 1_600 / height);
  return { width: width * scale, height: height * scale };
}

function normalizedWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function wrapText(context: SKRSContext2D, text: string, width: number): string[] {
  const cleaned = normalizedWhitespace(text);
  if (!cleaned) return [];
  const segments = /[\u3400-\u9fff]/u.test(cleaned) ? Array.from(cleaned) : cleaned.split(" ");
  const lines: string[] = [];
  let line = "";
  for (const segment of segments) {
    const candidate = line ? (/[\u3400-\u9fff]/u.test(cleaned) ? `${line}${segment}` : `${line} ${segment}`) : segment;
    if (line && context.measureText(candidate).width > width) {
      lines.push(line);
      line = segment;
    } else {
      line = candidate;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function drawWrapped(
  context: SKRSContext2D,
  text: string,
  x: number,
  y: number,
  width: number,
  lineHeight: number,
): number {
  for (const line of wrapText(context, text, width)) {
    context.fillText(line, x, y);
    y += lineHeight;
  }
  return y;
}

function csvCell(value: unknown): string {
  const text = value === null || value === undefined ? "" : Array.isArray(value) ? value.join("; ") : String(value);
  return `"${text.replace(/"/g, '""')}"`;
}

function csv(rows: unknown[][]): Buffer {
  return Buffer.from(`\uFEFF${rows.map((row) => row.map(csvCell).join(",")).join("\r\n")}\r\n`, "utf8");
}

function slug(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function makeProductsCsv(products: BrandedCatalogProductSnapshot[], includeSupplierSku: boolean): Buffer {
  const attributes = [...new Set(products.flatMap((product) => product.specifications.map((spec) => spec.nameEn)))].sort();
  const headers = [
    "product_code",
    "supplier",
    ...(includeSupplierSku ? ["supplier_sku"] : []),
    "manufacturer",
    "model",
    "name_en",
    "name_source",
    "description_en",
    "description_source",
    "source_language",
    "category",
    "source_catalog",
    "source_page_numbers",
    "generated_page_numbers",
    ...attributes.map((attribute) => `spec_${slug(attribute)}_en`),
    ...attributes.map((attribute) => `spec_${slug(attribute)}_source`),
  ];
  const rows: unknown[][] = [headers];
  for (const product of products) {
    const specByName = new Map(product.specifications.map((spec) => [spec.nameEn, spec]));
    rows.push([
      product.productCode,
      product.supplierName,
      ...(includeSupplierSku ? [product.supplierSku] : []),
      product.manufacturer,
      product.model,
      product.nameEn,
      product.nameOriginal,
      product.descriptionEn,
      product.descriptionOriginal,
      product.sourceLanguage,
      product.categoryName,
      product.sourceCatalogName,
      product.sourcePageNumbers,
      product.generatedPageNumbers,
      ...attributes.map((attribute) => specByName.get(attribute)?.valueEn ?? null),
      ...attributes.map((attribute) => specByName.get(attribute)?.valueOriginal ?? null),
    ]);
  }
  return csv(rows);
}

function makeReportCsv(rows: BrandedCatalogReportRow[]): Buffer {
  return csv([
    ["type", "source_page", "product", "details"],
    ...rows.map((row) => [row.type, row.sourcePage, row.product, row.details]),
  ]);
}

function useFont(font: string | null, size: number, weight: "normal" | "bold" = "normal"): string {
  const family = font?.trim() || "Arial";
  return `${weight} ${size}px "${family}", Arial, sans-serif`;
}

function drawFooter(
  context: SKRSContext2D,
  brand: BrandedCatalogBrand,
  logo: Awaited<ReturnType<typeof loadImage>> | null,
  width: number,
  height: number,
): void {
  context.strokeStyle = brand.brandColors.secondary;
  context.lineWidth = 0.8;
  context.beginPath();
  context.moveTo(36, height - FOOTER_HEIGHT);
  context.lineTo(width - 36, height - FOOTER_HEIGHT);
  context.stroke();
  context.fillStyle = "#333333";
  context.font = useFont(brand.brandFont, 9);
  const labelX = 36;
  if (logo) {
    const ratio = Math.min(20 / logo.width, 20 / logo.height);
    const logoWidth = logo.width * ratio;
    const logoHeight = logo.height * ratio;
    context.drawImage(logo, labelX, height - 29, logoWidth, logoHeight);
    context.fillText(brand.companyName, labelX + logoWidth + 8, height - 16);
  } else {
    context.fillText(brand.companyName, labelX, height - 16);
  }
}

function addPdfPage(
  document: PDFDocument,
  width: number,
  height: number,
): SKRSContext2D {
  const context = document.beginPage(width, height) as SKRSContext2D;
  context.fillStyle = "#FFFFFF";
  context.fillRect(0, 0, width, height);
  return context;
}

function drawCover(
  document: PDFDocument,
  brand: BrandedCatalogBrand,
  logo: Awaited<ReturnType<typeof loadImage>> | null,
  categories: string[],
  version: number,
): void {
  const context = addPdfPage(document, A4_WIDTH, A4_HEIGHT);
  const margin = 52;
  context.fillStyle = brand.brandColors.primary;
  context.fillRect(0, 0, A4_WIDTH, 190);
  if (logo) {
    const ratio = Math.min(120 / logo.width, 64 / logo.height);
    context.drawImage(logo, margin, 42, logo.width * ratio, logo.height * ratio);
  }
  context.fillStyle = "#FFFFFF";
  context.font = useFont(brand.brandFont, 30, "bold");
  context.fillText("Product Catalog", margin, 138);
  context.font = useFont(brand.brandFont, 11);
  context.fillText(`Version ${version}`, A4_WIDTH - margin - 80, 162);

  context.fillStyle = "#202020";
  context.font = useFont(brand.brandFont, 18, "bold");
  context.fillText(brand.companyName, margin, 252);
  let y = 282;
  context.font = useFont(brand.brandFont, 11);
  for (const line of [
    brand.legalName,
    brand.street,
    [brand.city, brand.stateRegion, brand.postalCode].filter(Boolean).join(", ") || null,
    brand.country,
    brand.email,
    brand.phone,
    brand.website,
    brand.showRegistrationIds ? brand.taxIdentifier : null,
    brand.showRegistrationIds ? brand.businessRegistrationId : null,
  ]) {
    if (!line) continue;
    y = drawWrapped(context, line, margin, y, A4_WIDTH - margin * 2, 16);
  }
  context.fillStyle = brand.brandColors.accent;
  context.fillRect(margin, 548, A4_WIDTH - margin * 2, 2);
  context.fillStyle = "#202020";
  context.font = useFont(brand.brandFont, 13);
  drawWrapped(context, categories.join("  ·  "), margin, 582, A4_WIDTH - margin * 2, 19);
  drawFooter(context, brand, logo, A4_WIDTH, A4_HEIGHT);
  document.endPage();
}

function drawContents(
  document: PDFDocument,
  brand: BrandedCatalogBrand,
  logo: Awaited<ReturnType<typeof loadImage>> | null,
  categories: Array<{ name: string; destination: string; pageNumber: number }>,
): void {
  const margin = 52;
  let context = addPdfPage(document, A4_WIDTH, A4_HEIGHT);
  let y = 80;
  context.fillStyle = brand.brandColors.primary;
  context.font = useFont(brand.brandFont, 23, "bold");
  context.fillText("Contents", margin, y);
  y += 42;
  context.font = useFont(brand.brandFont, 12);
  context.fillStyle = "#202020";
  categories.forEach((category, index) => {
    if (y > A4_HEIGHT - 72) {
      drawFooter(context, brand, logo, A4_WIDTH, A4_HEIGHT);
      document.endPage();
      context = addPdfPage(document, A4_WIDTH, A4_HEIGHT);
      y = 72;
    }
    const label = category.name;
    const pageLabel = String(category.pageNumber);
    context.fillText(label, margin, y);
    context.fillText(pageLabel, A4_WIDTH - margin - context.measureText(pageLabel).width, y);
    context.annotateLinkToDestination(margin, y - 14, A4_WIDTH - margin, y + 4, category.destination);
    context.strokeStyle = "#D5D5D5";
    context.lineWidth = 0.5;
    context.beginPath();
    context.moveTo(margin, y + 8);
    context.lineTo(A4_WIDTH - margin, y + 8);
    context.stroke();
    y += 32;
    if (index === categories.length - 1) y += 4;
  });
  drawFooter(context, brand, logo, A4_WIDTH, A4_HEIGHT);
  document.endPage();
}

async function renderProductPages(
  document: PDFDocument,
  brand: BrandedCatalogBrand,
  logo: Awaited<ReturnType<typeof loadImage>> | null,
  product: BrandedCatalogProductSnapshot,
  categoryDestination: string | null,
  firstPrintedPage: number,
  firstPhysicalPage: number,
): Promise<number[]> {
  const { width, height } = scaledPageSize(product.sourceWidth, product.sourceHeight);
  const margin = Math.min(42, Math.max(28, width * 0.06));
  const contentWidth = width - margin * 2;
  const physicalPages = [firstPhysicalPage];
  let printedPage = firstPrintedPage;
  let physicalPage = firstPhysicalPage;
  let context = addPdfPage(document, width, height);
  let y = margin + 18;
  if (categoryDestination) context.annotateNamedDestination(margin, margin, categoryDestination);
  const drawPageNumber = () => {
    context.fillStyle = "#555555";
    context.font = useFont(brand.brandFont, 9);
    const label = String(printedPage);
    context.fillText(label, width - margin - context.measureText(label).width, margin);
  };
  drawPageNumber();

  const startContinuation = () => {
    drawFooter(context, brand, logo, width, height);
    document.endPage();
    printedPage++;
    physicalPage++;
    physicalPages.push(physicalPage);
    context = addPdfPage(document, width, height);
    y = margin + 18;
    drawPageNumber();
    context.fillStyle = brand.brandColors.primary;
    context.font = useFont(brand.brandFont, 17, "bold");
    y = drawWrapped(context, `${product.nameEn} (${product.productCode}) — continued`, margin, y, contentWidth, 22) + 10;
  };
  const ensureSpace = (needed: number) => {
    if (y + needed > height - FOOTER_HEIGHT - margin) startContinuation();
  };
  const drawPaginatedText = (text: string, font: string, color: string, lineHeight: number) => {
    context.font = font;
    context.fillStyle = color;
    for (const line of wrapText(context, text, contentWidth)) {
      ensureSpace(lineHeight);
      context.fillText(line, margin, y);
      y += lineHeight;
    }
  };

  drawPaginatedText(product.nameEn, useFont(brand.brandFont, 23, "bold"), brand.brandColors.primary, 29);
  y += 5;
  ensureSpace(25);
  context.fillStyle = brand.brandColors.accent;
  context.fillRect(margin, y, 44, 3);
  y += 22;
  context.fillStyle = "#202020";
  context.font = useFont(brand.brandFont, 12, "bold");
  context.fillText(product.productCode, margin, y);
  y += 22;
  if (product.manufacturer || product.model) {
    const identity = [product.manufacturer, product.model].filter(Boolean).join(" · ");
    drawPaginatedText(identity, useFont(brand.brandFont, 11), "#202020", 16);
    y += 10;
  }

  if (product.images.length > 0) {
    const imageBoxWidth = Math.min(contentWidth, width * 0.58);
    const imageBoxHeight = Math.min(height * 0.34, 260);
    for (const imageBuffer of product.images) {
      const image = await loadImage(imageBuffer);
      const ratio = Math.min(imageBoxWidth / image.width, imageBoxHeight / image.height);
      const drawWidth = image.width * ratio;
      const drawHeight = image.height * ratio;
      ensureSpace(Math.min(drawHeight, height - FOOTER_HEIGHT - margin * 2) + 20);
      context.drawImage(image, margin, y, drawWidth, drawHeight);
      y += drawHeight + 16;
    }
  }
  if (product.descriptionEn) {
    drawPaginatedText(product.descriptionEn, useFont(brand.brandFont, 12), "#202020", 17);
    y += 10;
  }
  if (product.descriptionOriginal && product.descriptionOriginal !== product.descriptionEn) {
    drawPaginatedText(product.descriptionOriginal, useFont(brand.brandFont, 10), "#444444", 14);
    y += 10;
  }
  if (product.nameOriginal && product.nameOriginal !== product.nameEn) {
    drawPaginatedText(product.nameOriginal, useFont(brand.brandFont, 10), "#444444", 14);
    y += 10;
  }
  if (product.specifications.length > 0) {
    ensureSpace(40);
    context.fillStyle = brand.brandColors.primary;
    context.font = useFont(brand.brandFont, 13, "bold");
    context.fillText("Specifications", margin, y);
    y += 23;
    for (const spec of product.specifications) {
      const englishValue = [spec.siValue, spec.siUnit].filter(Boolean).join(" ") || spec.valueEn;
      const sourceLine = spec.valueOriginal && spec.valueOriginal !== englishValue
        ? `  ${spec.nameOriginal || spec.nameEn}: ${spec.valueOriginal}`
        : "";
      drawPaginatedText(`${spec.nameEn}: ${englishValue}${sourceLine}`, useFont(brand.brandFont, 10), "#202020", 15);
      y += 5;
    }
  }
  drawFooter(context, brand, logo, width, height);
  document.endPage();
  return physicalPages;
}

function renderSupportPage(
  document: PDFDocument,
  brand: BrandedCatalogBrand,
  logo: Awaited<ReturnType<typeof loadImage>> | null,
  support: BrandedCatalogSupportPage,
  destination: string | null,
  firstPrintedPage: number,
  firstPhysicalPage: number,
): number[] {
  const { width, height } = scaledPageSize(support.width, support.height);
  const margin = Math.min(42, Math.max(28, width * 0.06));
  const contentWidth = width - margin * 2;
  const physicalPages = [firstPhysicalPage];
  let printedPage = firstPrintedPage;
  let physicalPage = firstPhysicalPage;
  let context = addPdfPage(document, width, height);
  let y = margin + 16;
  const drawPageNumber = () => {
    context.fillStyle = "#555555";
    context.font = useFont(brand.brandFont, 9);
    const label = String(printedPage);
    context.fillText(label, width - margin - context.measureText(label).width, margin);
  };
  const startContinuation = () => {
    drawFooter(context, brand, logo, width, height);
    document.endPage();
    printedPage++;
    physicalPage++;
    physicalPages.push(physicalPage);
    context = addPdfPage(document, width, height);
    y = margin + 16;
    drawPageNumber();
    context.fillStyle = brand.brandColors.primary;
    context.font = useFont(brand.brandFont, 17, "bold");
    y = drawWrapped(context, "Technical & safety information — continued", margin, y, contentWidth, 22) + 10;
  };
  const drawText = (text: string, font: string, color: string, lineHeight: number) => {
    context.font = font;
    context.fillStyle = color;
    for (const line of wrapText(context, text, contentWidth)) {
      if (y + lineHeight > height - FOOTER_HEIGHT - margin) startContinuation();
      context.fillText(line, margin, y);
      y += lineHeight;
    }
  };
  drawPageNumber();
  if (destination) context.annotateNamedDestination(margin, margin, destination);
  context.fillStyle = brand.brandColors.primary;
  context.font = useFont(brand.brandFont, 21, "bold");
  y = drawWrapped(context, "Technical & safety information", margin, y, contentWidth, 27) + 18;
  drawText(support.english, useFont(brand.brandFont, 11), "#202020", 17);
  if (support.original && support.original !== support.english) {
    y += 18;
    drawText(support.original, useFont(brand.brandFont, 10), "#444444", 15);
  }
  drawFooter(context, brand, logo, width, height);
  document.endPage();
  return physicalPages;
}

export async function generateBrandedCatalogOutputs(
  brand: BrandedCatalogBrand,
  version: number,
  products: BrandedCatalogProductSnapshot[],
  supportPages: BrandedCatalogSupportPage[],
  reportRows: BrandedCatalogReportRow[],
): Promise<BrandedCatalogGeneratedOutput> {
  const categories = [...new Set(products.map((product) => product.categoryName || "Other products"))];
  const logo = brand.logo ? await loadImage(brand.logo) : null;
  const document = new PDFDocument({
    title: "Product Catalog",
    author: brand.companyName,
    subject: "Branded product catalog",
  });
  const categoryGroups = categories.map((name, index) => {
    const groupProducts = products
      .filter((product) => (product.categoryName || "Other products") === name)
      .sort((left, right) => (left.sourcePageNumbers[0] ?? 0) - (right.sourcePageNumbers[0] ?? 0));
    return {
      name,
      destination: `category-${index + 1}`,
      products: groupProducts,
      pageNumber: 1,
    };
  });

  const layoutDocument = new PDFDocument();
  const productPageCounts = new Map<string, number>();
  let layoutPageNumber = 1;
  for (const group of categoryGroups) {
    for (const product of group.products) {
      const pages = await renderProductPages(layoutDocument, brand, logo, product, null, layoutPageNumber, layoutPageNumber);
      productPageCounts.set(product.productId, pages.length);
      layoutPageNumber = (pages[pages.length - 1] ?? layoutPageNumber) + 1;
    }
  }
  for (const support of supportPages) {
    const pages = renderSupportPage(layoutDocument, brand, logo, support, null, layoutPageNumber, layoutPageNumber);
    layoutPageNumber = (pages[pages.length - 1] ?? layoutPageNumber) + 1;
  }
  layoutDocument.close();

  const contentsEntries = [
    ...categoryGroups.map(({ name, destination }) => ({ name, destination, pageNumber: 0 })),
    ...(supportPages.length > 0
      ? [{ name: "Technical & safety information", destination: "support-content", pageNumber: 0 }]
      : []),
  ];
  const contentsPageCount = contentsEntries.length <= 21
    ? 1
    : 1 + Math.ceil((contentsEntries.length - 21) / 22);
  let nextPrintedPage = 1;
  for (const group of categoryGroups) {
    group.pageNumber = nextPrintedPage;
    nextPrintedPage += group.products.reduce((count, product) => count + (productPageCounts.get(product.productId) ?? 1), 0);
  }
  for (const entry of contentsEntries) {
    const group = categoryGroups.find((candidate) => candidate.destination === entry.destination);
    if (group) entry.pageNumber = group.pageNumber;
    else entry.pageNumber = nextPrintedPage;
  }

  drawCover(document, brand, logo, categories, version);
  drawContents(document, brand, logo, contentsEntries);

  let printedPage = 1;
  let physicalPage = contentsPageCount + 2;
  const updatedProducts: BrandedCatalogProductSnapshot[] = [];
  for (const group of categoryGroups) {
    for (const product of group.products) {
      const pages = await renderProductPages(
        document,
        brand,
        logo,
        product,
        product === group.products[0] ? group.destination : null,
        printedPage,
        physicalPage,
      );
      const generatedPageNumbers = pages.length ? pages : [physicalPage];
      printedPage += generatedPageNumbers.length;
      physicalPage = generatedPageNumbers[generatedPageNumbers.length - 1]! + 1;
      updatedProducts.push({ ...product, generatedPageNumbers });
    }
  }
  let supportPrintedPage = printedPage;
  for (let index = 0; index < supportPages.length; index++) {
    const support = supportPages[index]!;
    const pages = renderSupportPage(
      document,
      brand,
      logo,
      support,
      index === 0 ? "support-content" : null,
      supportPrintedPage,
      physicalPage,
    );
    supportPrintedPage += pages.length;
    physicalPage = (pages[pages.length - 1] ?? physicalPage) + 1;
  }
  const pdf = document.close();
  return {
    pdf,
    products: updatedProducts,
    productsCsv: makeProductsCsv(updatedProducts, false),
    productsCsvWithSku: makeProductsCsv(updatedProducts, true),
    reportCsv: makeReportCsv(reportRows),
  };
}

export function reportLowConfidenceProducts(
  pageNumber: number,
  products: Array<{ nameEn: string; confidence: number }>,
): BrandedCatalogReportRow[] {
  return products
    .filter((product) => product.confidence < MIN_CONFIDENCE)
    .map((product) => ({
      type: "low_confidence_product",
      sourcePage: pageNumber,
      product: product.nameEn,
      details: "Product details did not meet the 98% confidence threshold and were skipped.",
    }));
}
