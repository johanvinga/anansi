import { describe, expect, it } from "vitest";
import {
  brandedPageAnalysisSchema,
  type BrandedPageAnalysisResult,
  type BrandedPageImage,
} from "./branded-catalog-analyzer.js";
import { collectSupportPage } from "./branded-catalog.runtime.js";
import type { BrandedCatalogReportRow } from "./branded-catalog-generation.js";

const page: BrandedPageImage = {
  pageNumber: 5,
  width: 595,
  height: 842,
  text: "",
  png: Buffer.alloc(0),
};

function analysisResult(
  classification: "product" | "supplier_specific",
  supplierSpecific: boolean,
): BrandedPageAnalysisResult {
  return {
    analysis: brandedPageAnalysisSchema.parse({
      classification,
      translationConfidence: 1,
      supplierSpecific,
      supportContentEn: "Safety instructions for installation.",
      supportContentOriginal: "Installation safety instructions.",
      products: [],
    }),
    promptTokens: 1,
    outputTokens: 1,
    costUsd: 0,
  };
}

describe("branded catalog support page collection", () => {
  it("preserves technical support content found on a product page", () => {
    const reportRows: BrandedCatalogReportRow[] = [];

    expect(collectSupportPage(page, analysisResult("product", false), reportRows)).toEqual([{
      sourcePageNumber: 5,
      width: 595,
      height: 842,
      english: "Safety instructions for installation.",
      original: "Installation safety instructions.",
    }]);
    expect(reportRows).toEqual([]);
  });

  it("excludes support content classified as supplier-specific", () => {
    const reportRows: BrandedCatalogReportRow[] = [];

    expect(collectSupportPage(page, analysisResult("supplier_specific", true), reportRows)).toEqual([]);
    expect(reportRows.map((row) => row.type)).toEqual(["supplier_specific_page"]);
  });
});
