import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { describe, expect, it } from "vitest";
import { generateBrandedCatalogOutputs, type BrandedCatalogBrand, type BrandedCatalogProductSnapshot } from "./branded-catalog-generation.js";

const brand: BrandedCatalogBrand = {
  companyName: "Example Brand",
  legalName: null,
  email: null,
  phone: null,
  website: null,
  street: null,
  city: null,
  stateRegion: null,
  postalCode: null,
  country: null,
  taxIdentifier: null,
  businessRegistrationId: null,
  showRegistrationIds: false,
  brandFont: null,
  brandColors: { primary: "#153B50", secondary: "#52636B", accent: "#D47739" },
  logo: null,
};

const product: BrandedCatalogProductSnapshot = {
  productId: "product-1",
  productCode: "EX-000001",
  supplierSku: "private-supplier-sku",
  supplierName: "private supplier name",
  sourceCatalogName: "private source catalog",
  nameEn: "Precision machine",
  nameOriginal: null,
  manufacturer: "Example Manufacturer",
  model: "PM-1",
  descriptionEn: "Technical description. ".repeat(400),
  descriptionOriginal: null,
  sourceLanguage: "en",
  categoryName: "Equipment",
  sourcePageNumbers: [4],
  generatedPageNumbers: [],
  sourceWidth: 595,
  sourceHeight: 842,
  specifications: [],
  images: [],
};

describe("branded catalog PDF generation", () => {
  it("preserves source page proportions when bounding oversized output pages", async () => {
    const output = await generateBrandedCatalogOutputs(
      brand,
      1,
      [{
        ...product,
        descriptionEn: null,
        sourceWidth: 2_000,
        sourceHeight: 1_000,
      }],
      [],
      [],
    );
    const task = getDocument({ data: new Uint8Array(output.pdf) });
    try {
      const document = await task.promise;
      const page = await document.getPage(3);
      try {
        const viewport = page.getViewport({ scale: 1 });
        expect(viewport.width / viewport.height).toBeCloseTo(2);
      } finally {
        page.cleanup();
      }
    } finally {
      await task.destroy();
    }
  });

  it("numbers product pages from one while storing physical page references and keeps supplier details out of the PDF", async () => {
    const output = await generateBrandedCatalogOutputs(
      brand,
      1,
      [product],
      [{
        sourcePageNumber: 8,
        width: 595,
        height: 842,
        english: "Safety information. ".repeat(220),
        original: null,
      }],
      [],
    );

    expect(output.products[0]?.generatedPageNumbers[0]).toBe(3);
    expect(output.products[0]?.generatedPageNumbers.length).toBeGreaterThan(1);
    expect(output.productsCsv.toString("utf8")).not.toContain("supplier_sku");
    expect(output.productsCsvWithSku.toString("utf8")).toContain("supplier_sku");

    const task = getDocument({ data: new Uint8Array(output.pdf) });
    try {
      const document = await task.promise;
      expect(document.numPages).toBeGreaterThan(output.products[0]!.generatedPageNumbers.length + 2);
      const text = (await Promise.all(
        Array.from({ length: document.numPages }, async (_, index) => {
          const page = await document.getPage(index + 1);
          try {
            const content = await page.getTextContent();
            return content.items.map((item) => "str" in item ? item.str : "").join(" ");
          } finally {
            page.cleanup();
          }
        }),
      )).join(" ");
      expect(text).toContain("Example Brand");
      expect(text).toContain("Precision machine");
      expect(text).not.toContain("private supplier name");
      expect(text).not.toContain("private source catalog");
      expect(text).not.toContain("private-supplier-sku");
    } finally {
      await task.destroy();
    }
  });
});
