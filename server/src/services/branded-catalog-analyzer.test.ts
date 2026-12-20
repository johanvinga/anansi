import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ generate: vi.fn() }));
vi.mock("@google/genai", () => ({
  GoogleGenAI: class {
    models = { generateContent: mocks.generate };
  },
}));

import { loadConfig } from "../config.js";
import { safeErrorDetails } from "../lib/safe-error-details.js";
import { BrandedCatalogAnalysisError, createBrandedCatalogAnalyzer } from "./branded-catalog-analyzer.js";

const config = loadConfig({
  DATABASE_URL: "postgresql://test:test@localhost/test",
  SESSION_SECRET: "test-session-secret-that-is-long-enough",
  GEMINI_API_KEY: "test-key",
  BRANDED_CATALOG_CLOUD_ENABLED: "true",
  BRANDED_CATALOG_PROVIDER_TERMS_CONFIRMED: "true",
  BRANDED_CATALOG_QUALITY_BENCHMARK_PASSED: "true",
  BRANDED_CATALOG_COST_PER_PAGE_USD: "0.01",
  BRANDED_CATALOG_MAX_COST_USD: "1",
  BRANDED_CATALOG_INPUT_COST_PER_MILLION_TOKENS_USD: "1",
  BRANDED_CATALOG_OUTPUT_COST_PER_MILLION_TOKENS_USD: "1",
});
const page = { pageNumber: 1, width: 1, height: 1, text: "private catalog text", png: Buffer.alloc(0) };
const analyze = createBrandedCatalogAnalyzer(config, vi.fn());

describe("branded catalog analysis diagnostics", () => {
  beforeEach(() => {
    mocks.generate.mockReset();
  });

  it("requests the page analysis schema and accepts a matching product response", async () => {
    const analysis = {
      classification: "product",
      sourceLanguage: "en",
      translationConfidence: 0.99,
      supplierSpecific: false,
      supportContentEn: null,
      supportContentOriginal: null,
      products: [{
        nameEn: "Pressure washer",
        nameOriginal: null,
        manufacturer: null,
        model: null,
        supplierSku: null,
        descriptionEn: null,
        descriptionOriginal: null,
        sourceLanguage: "en",
        translationConfidence: 0.99,
        categoryName: null,
        confidence: 0.99,
        specifications: [{
          nameEn: "Pressure",
          nameOriginal: null,
          valueEn: "100 bar",
          valueOriginal: null,
          siValue: null,
          siUnit: null,
          confidence: 0.99,
        }],
        imageBoxes: [{ x: 0.1, y: 0.1, width: 0.4, height: 0.4, confidence: 0.99, supplierWatermark: false }],
      }],
    };
    mocks.generate.mockResolvedValue({
      text: JSON.stringify(analysis),
      usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 200 },
    });

    await expect(analyze(page)).resolves.toMatchObject({ analysis, promptTokens: 100, outputTokens: 200 });
    expect(mocks.generate).toHaveBeenCalledWith(expect.objectContaining({
      config: expect.objectContaining({
        responseMimeType: "application/json",
        responseJsonSchema: expect.objectContaining({
          type: "object",
          required: expect.arrayContaining(["classification", "products", "supportContentEn"]),
          properties: expect.objectContaining({
            products: expect.objectContaining({
              type: "array",
              items: expect.objectContaining({
                required: expect.arrayContaining(["nameEn", "specifications", "imageBoxes"]),
              }),
            }),
          }),
        }),
      }),
    }));
    const sentSchema = JSON.stringify(mocks.generate.mock.calls[0]?.[0].config.responseJsonSchema);
    for (const unsupported of ["$schema", "default", "minLength", "maxLength", "exclusiveMinimum", "maxItems"]) {
      expect(sentSchema).not.toContain(`"${unsupported}":`);
    }

    mocks.generate.mockResolvedValue({
      text: JSON.stringify({
        ...analysis,
        products: [{ ...analysis.products[0], imageBoxes: [{ ...analysis.products[0].imageBoxes[0], width: 0 }] }],
      }),
      usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 200 },
    });
    await expect(analyze(page)).rejects.toMatchObject({ stage: "invalid_schema" });
  });

  it("classifies provider failures without exposing their messages", async () => {
    mocks.generate.mockRejectedValue({ status: 429, message: "private provider message", cause: { code: "ETIMEDOUT" } });
    const error: unknown = await analyze(page).catch((failure: unknown) => failure);
    expect(error).toBeInstanceOf(BrandedCatalogAnalysisError);
    expect(error).toMatchObject({ stage: "provider_request" });
    expect(safeErrorDetails(error)).toEqual({ errorName: "Error", status: 429, code: "ETIMEDOUT" });
    expect(JSON.stringify({ ...safeErrorDetails(error), message: error instanceof Error ? error.message : "" })).not.toContain("private");
  });

  it("includes thinking tokens in the cost of a successful response", async () => {
    mocks.generate.mockResolvedValue({
      text: '{"classification":"irrelevant","translationConfidence":1,"supplierSpecific":false,"supportContentEn":null,"supportContentOriginal":null,"products":[]}',
      candidates: [{ finishReason: "STOP" }],
      usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 200, thoughtsTokenCount: 50 },
    });

    await expect(analyze(page)).resolves.toMatchObject({
      promptTokens: 100,
      outputTokens: 250,
      costUsd: 0.00035,
    });
  });

  it.each([
    ["not JSON", "invalid_json"],
    ['{"private catalog text":true}', "invalid_schema"],
    ['{"classification":"irrelevant","translationConfidence":1,"supplierSpecific":false,"supportContentEn":null,"supportContentOriginal":null,"products":[]}', "missing_usage"],
  ] as const)("classifies response failures without exposing response content", async (text, stage) => {
    mocks.generate.mockResolvedValue({ text });
    const error: unknown = await analyze(page).catch((failure: unknown) => failure);
    expect(error).toBeInstanceOf(BrandedCatalogAnalysisError);
    expect(error).toMatchObject({ stage, message: "Branded catalog page analysis failed." });
  });

  it("rejects a truncated response and reports its safe finish reason", async () => {
    mocks.generate.mockResolvedValue({
      text: "private incomplete response",
      candidates: [{ finishReason: "MAX_TOKENS" }],
    });
    await expect(analyze(page)).rejects.toMatchObject({
      stage: "incomplete_response",
      finishReason: "MAX_TOKENS",
      message: "Branded catalog page analysis failed.",
    });
  });

  it("does not expose unrecognized provider finish reasons", async () => {
    mocks.generate.mockResolvedValue({
      text: "invalid JSON",
      candidates: [{ finishReason: "private provider data" }],
    });
    const error: unknown = await analyze(page).catch((failure: unknown) => failure);
    expect(error).toBeInstanceOf(BrandedCatalogAnalysisError);
    expect(error).toMatchObject({ stage: "incomplete_response", finishReason: undefined });
  });

  it("rejects incomplete responses even if their JSON is valid", async () => {
    mocks.generate.mockResolvedValue({
      text: '{"classification":"irrelevant","translationConfidence":1,"supplierSpecific":false,"supportContentEn":null,"supportContentOriginal":null,"products":[]}',
      candidates: [{ finishReason: "MAX_TOKENS" }],
      usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 200 },
    });
    await expect(analyze(page)).rejects.toMatchObject({
      stage: "incomplete_response",
      finishReason: "MAX_TOKENS",
    });
  });

  it("preserves available usage when response JSON is invalid", async () => {
    mocks.generate.mockResolvedValue({
      text: "invalid JSON",
      candidates: [{ finishReason: "STOP" }],
      usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 200, thoughtsTokenCount: 50 },
    });
    await expect(analyze(page)).rejects.toMatchObject({
      stage: "invalid_json",
      usage: { promptTokens: 100, outputTokens: 250, costUsd: 0.00035 },
    });
  });
});
