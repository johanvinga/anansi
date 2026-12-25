import { beforeEach, describe, expect, it, vi } from "vitest";
import { createWorker } from "tesseract.js";

const mocks = vi.hoisted(() => ({ generate: vi.fn(), upload: vi.fn(), get: vi.fn(), remove: vi.fn(), delay: vi.fn(), ocr: vi.fn(), pdfGetDocument: vi.fn() }));
vi.mock("node:timers/promises", () => ({ setTimeout: mocks.delay }));
vi.mock("@google/genai", () => ({
  GoogleGenAI: class {
    models = { generateContent: mocks.generate };
    files = { upload: mocks.upload, get: mocks.get, delete: mocks.remove };
  },
  createPartFromUri: (uri: string, mimeType: string) => ({ fileData: { fileUri: uri, mimeType } }),
  ThinkingLevel: { MINIMAL: "MINIMAL" },
}));
vi.mock("@napi-rs/canvas", () => ({
  createCanvas: (width: number, height: number) => ({
    width,
    height,
    getContext: () => ({}),
    toBuffer: () => Buffer.from("rendered-page"),
  }),
}));
vi.mock("pdfjs-dist/legacy/build/pdf.mjs", () => ({
  getDocument: mocks.pdfGetDocument,
}));
vi.mock("tesseract.js", () => ({
  createWorker: vi.fn(async () => ({
    recognize: mocks.ocr,
    terminate: vi.fn(async () => undefined),
  })),
}));

import {
  createGeminiCatalogAnalyzer,
  countCatalogPages,
  formatTagHierarchyForPrompt,
  parseGeminiCatalogResponse,
  parseGeminiTagsOnlyResponse,
  promptWithTags,
  renderPromptAPageImages,
  selectedPromptAPages,
} from "./catalog-gemini-extraction.js";
import { GeminiRateLimitError } from "./gemini-request-limiter.js";

const candidate = {
  name: "Massage Chair",
  tags: [{
    en: "Massage Chair",
    fr: "Fauteuil de massage",
    confidence: 0.99,
    evidence: [{ pageNumber: 2, excerpt: "Massage chair" }],
  }],
  evidence: [{ pageNumber: 2, excerpt: "Massage chair" }],
};
const testFetch: typeof fetch = vi.fn();

describe("Gemini whole-catalog analysis", () => {
  beforeEach(() => {
    for (const mock of Object.values(mocks)) mock.mockReset();
    vi.mocked(createWorker).mockClear();
    mocks.delay.mockResolvedValue(undefined);
    mocks.ocr.mockResolvedValue({ data: { text: "OCR supplier context", confidence: 90 } });
    mocks.pdfGetDocument.mockReturnValue({
      promise: Promise.resolve({
        numPages: 2,
        getPage: vi.fn(async (_pageNumber: number) => ({
          getViewport: () => ({ width: 600, height: 800 }),
          render: () => ({ promise: Promise.resolve() }),
          cleanup: vi.fn(),
        })),
        destroy: vi.fn(async () => undefined),
      }),
      destroy: vi.fn(async () => undefined),
    });
    mocks.upload.mockResolvedValue({ name: "files/test", uri: "https://example.test/file", state: "ACTIVE" });
    mocks.remove.mockResolvedValue({});
  });

  it("selects the first four and last three pages with overlap deduplicated", () => {
    expect(selectedPromptAPages(215)).toEqual([1, 2, 3, 4, 213, 214, 215]);
    expect(selectedPromptAPages(3)).toEqual([1, 2, 3]);
    expect(selectedPromptAPages(1)).toEqual([1]);
  });

  it("accepts 500-page catalogs and rejects catalogs above the limit", async () => {
    const document = { numPages: 500 };
    mocks.pdfGetDocument.mockReturnValue({
      promise: Promise.resolve(document),
      destroy: vi.fn(async () => undefined),
    });
    await expect(countCatalogPages(Buffer.from("pdf"), 500)).resolves.toBe(500);
    document.numPages = 501;
    await expect(countCatalogPages(Buffer.from("pdf"), 500)).rejects.toThrow("Catalog has 501 pages; the configured limit is 500.");
  });

  it("validates source pages and rejects invalid or incomplete results", () => {
    expect(parseGeminiCatalogResponse(JSON.stringify({ products: [candidate] }), "STOP", 2, "tags")).toEqual({ products: [candidate], supplier: null });
    const supplier = {
      name: { value: "Example supplier", pageNumber: 1, excerpt: "Supplied by Example supplier" },
      street: null,
      city: null,
      stateRegion: null,
      postalCode: null,
      country: null,
      website: null,
      email: null,
      phone: null,
      contactMethods: [],
      additionalDetails: [],
      contacts: [],
    };
    expect(parseGeminiCatalogResponse(JSON.stringify({ supplier, products: [] }), "STOP", 2).supplier).toEqual(supplier);
    expect(() => parseGeminiCatalogResponse(JSON.stringify({
      supplier: { ...supplier, name: { value: "Example supplier", pageNumber: 3, excerpt: "Supplied by Example supplier" } },
      products: [],
    }), "STOP", 2))
      .toThrow(/out-of-range supplier/);
    expect(() => parseGeminiCatalogResponse(JSON.stringify({ products: [candidate] }), "STOP", 1, "tags")).toThrow(/out-of-range/);
    expect(() => parseGeminiCatalogResponse('{"products":[]}', "MAX_TOKENS", 2)).toThrow(/incomplete/);
    expect(() => parseGeminiCatalogResponse("{", "STOP", 2)).toThrow(/invalid JSON/);
    expect(() => parseGeminiCatalogResponse('{"products":[{}]}', "STOP", 2, "tags")).toThrow(/invalid catalog response/);
  });

  it("accepts free-text tag names and removes supplier metadata from Prompt B", () => {
    const result = parseGeminiCatalogResponse(JSON.stringify({
      supplier: { name: "ignored" },
      catalogTags: [{
        tag: "Massage Chair",
        confidence: 0.97,
        evidence: [{ pageNumber: 1, excerpt: "Massage Chair" }],
      }],
      products: [{
        name: "Massage Chair",
        tags: [{
          tag: "Massage Chair",
          confidence: 0.97,
          evidence: [{ pageNumber: 1, excerpt: "Massage Chair" }],
        }],
        evidence: [{ pageNumber: 1, excerpt: "Massage Chair" }],
      }],
    }), "STOP", 2, "tags");
    expect(result.supplier).toBeNull();
    expect(result).toMatchObject({
      catalogTags: [{ en: "Massage Chair", fr: "Massage Chair", confidence: 0.97 }],
      products: [{ tags: [{ en: "Massage Chair", fr: "Massage Chair", confidence: 0.97 }] }],
    });
  });

  it("expands shared product evidence for each compact tag", () => {
    const evidence = [
      { pageNumber: 1, excerpt: "Massage chair" },
      { pageNumber: 2, excerpt: "Reclining chair" },
    ];
    const result = parseGeminiCatalogResponse(JSON.stringify({
      products: [{
        name: "Chair",
        evidence,
        tags: [
          { tag: "Massage Chair", confidence: 0.9, evidenceIndexes: [0] },
          { tag: "Recliner", confidence: 0.8, evidenceIndexes: [1, 0] },
        ],
      }],
    }), "STOP", 2, "tags");
    expect(result.products).toMatchObject([{
      evidence,
      tags: [
        { en: "Massage Chair", evidence: [evidence[0]] },
        { en: "Recliner", evidence: [evidence[1], evidence[0]] },
      ],
    }]);
  });

  it.each([[2], [-1], [], [0.5]])("rejects invalid tag evidence indexes %j", (evidenceIndexes) => {
    expect(() => parseGeminiCatalogResponse(JSON.stringify({
      products: [{
        name: "Chair",
        evidence: [{ pageNumber: 1, excerpt: "Chair" }],
        tags: [{ tag: "Chair", confidence: 1, evidenceIndexes }],
      }],
    }), "STOP", 2, "tags")).toThrow(/invalid catalog response/);
  });

  it("rejects out-of-range pages in standalone catalog tags", () => {
    expect(() => parseGeminiCatalogResponse(JSON.stringify({
      products: [],
      catalogTags: [{ tag: "Chair", confidence: 1, evidence: [{ pageNumber: 3, excerpt: "Chair" }] }],
    }), "STOP", 2, "tags")).toThrow(/out-of-range source page/);
  });

  it("accepts partial Prompt A supplier evidence", () => {
    const result = parseGeminiCatalogResponse(JSON.stringify({
      supplier: {
        name: { value: "Partial Supplier", pageNumber: 215, excerpt: "Partial Supplier" },
      },
      products: [],
    }), "STOP", 215, "supplier");
    expect(result.supplier?.name?.value).toBe("Partial Supplier");
  });

  it("preserves evidenced contact methods and other company details from selected pages", () => {
    const contactMethods = [
      { type: "email", label: "Sales email", value: { value: "sales@example.test", pageNumber: 1, excerpt: "sales@example.test" } },
      { type: "whatsapp", label: "WhatsApp", value: { value: "+1 555 123", pageNumber: 10, excerpt: "WhatsApp +1 555 123" } },
      { type: "wechat", label: "WeChat", value: { value: "company-id", pageNumber: 10, excerpt: "WeChat company-id" } },
    ];
    const additionalDetails = [{ label: "Registration", value: { value: "12345", pageNumber: 1, excerpt: "Registration 12345" } }];
    const response = { supplier: { name: { value: "Example", pageNumber: 1, excerpt: "Example" }, contactMethods, additionalDetails } };
    const result = parseGeminiCatalogResponse(JSON.stringify(response), "STOP", 10, "supplier");
    expect(result.supplier).toMatchObject({ contactMethods, additionalDetails });
    response.supplier.contactMethods[1]!.value.pageNumber = 5;
    expect(() => parseGeminiCatalogResponse(JSON.stringify(response), "STOP", 10, "supplier"))
      .toThrow(/source page that was not analyzed/);
  });

  it("does not validate irrelevant product fallback data for Prompt A", () => {
    const result = parseGeminiCatalogResponse(JSON.stringify({
      catalog: { name: "Roller Shades" },
      supplier: null,
      products: [{ name: "Roller Shades", tags: [], evidence: [{}, {}] }],
    }), "STOP", 25, "supplier");
    expect(result).toEqual({
      catalog: { name: "Roller Shades" },
      supplier: null,
      products: [],
    });
  });

  it("normalizes scalar Prompt A supplier names and contact lists", () => {
    const result = parseGeminiCatalogResponse(JSON.stringify({
      supplier: {
        name: "Scalar Supplier",
        contacts: [{ name: "Jane Doe", role: "Sales" }],
      },
      products: [],
    }), "STOP", 215, "supplier");
    expect(result.supplier?.name?.value).toBe("Scalar Supplier");
  });

  it("normalizes nested or unusable Prompt A supplier evidence", () => {
    const result = parseGeminiCatalogResponse(JSON.stringify({
      supplier: {
        name: { value: { text: "Nested Supplier" } },
        website: { value: { unexpected: true } },
        contacts: [{ name: { value: { label: "Sales contact" } } }, { name: { value: null } }],
      },
      products: [],
    }), "STOP", 2, "supplier");
    expect(result.supplier?.name?.value).toBe("Nested Supplier");
    expect(result.supplier?.website).toBeNull();
    expect(result.supplier?.contacts).toHaveLength(1);
  });

  it("validates catalog name metadata", () => {
    const catalog = {
      name: "Structural Fasteners",
    };
    expect(parseGeminiCatalogResponse(
      JSON.stringify({ catalog, products: [] }),
      "STOP",
      2,
    ).catalog).toEqual(catalog);
  });

  it("renders selected Prompt A pages and sends page images, never uploads the PDF", async () => {
    mocks.pdfGetDocument.mockReturnValue({
      promise: Promise.resolve({
        numPages: 2,
        getPage: vi.fn(async (_pageNumber: number) => ({
          getViewport: () => ({ width: 600, height: 800 }),
          render: () => ({ promise: Promise.resolve() }),
          cleanup: vi.fn(),
        })),
      }),
      destroy: vi.fn(async () => undefined),
    });
    mocks.generate.mockResolvedValue({
      text: JSON.stringify({
        catalog: { name: null },
        supplier: null,
        products: [{ name: "Roller Shades", tags: [], evidence: [{}, {}] }],
      }),
      candidates: [{ finishReason: "STOP" }],
    });
    const pdf = Buffer.from("%PDF-1.4 test");
    const result = await createGeminiCatalogAnalyzer("test-key", "test-model", testFetch)(
      pdf, 2, "supplier",
    );
    expect(result.products).toEqual([]);
    expect(mocks.upload).not.toHaveBeenCalled();
    expect(mocks.ocr).toHaveBeenCalled();
    expect(createWorker).toHaveBeenCalledWith("eng+fra+chi_sim+chi_tra");
    expect(mocks.generate).toHaveBeenCalledTimes(1);
    expect(mocks.generate).toHaveBeenCalledWith(expect.objectContaining({
      model: "test-model",
      contents: [expect.objectContaining({ parts: expect.arrayContaining([
        { text: expect.stringContaining("Prompt A - Supplier metadata") },
        { text: expect.not.stringContaining("Prompt B - Product tags") },
        { text: expect.stringContaining("OCR hint for physical page 1") },
        { inlineData: { data: expect.any(String), mimeType: "image/png" } },
      ]) })],
    }));
    expect(mocks.remove).not.toHaveBeenCalled();
    expect(JSON.stringify(mocks.generate.mock.calls)).not.toContain("private-tag-id");
    expect(JSON.stringify(mocks.generate.mock.calls)).not.toContain("Existing tag");
  });

  it("requests an English supplier name while preserving Chinese evidence", async () => {
    mocks.ocr.mockResolvedValue({ data: { text: "广州示例家具有限公司", confidence: 90 } });
    const name = { value: "Guangzhou Example Furniture Co., Ltd.", pageNumber: 1, excerpt: "广州示例家具有限公司" };
    mocks.generate.mockResolvedValue({
      text: JSON.stringify({ catalog: { name: null }, supplier: { name } }),
      candidates: [{ finishReason: "STOP" }],
    });

    const result = await createGeminiCatalogAnalyzer("test-key", "test-model", testFetch)(
      Buffer.from("pdf"), 2, "supplier",
    );

    expect(result.supplier?.name).toEqual(name);
    const parts = mocks.generate.mock.calls[0]?.[0].contents[0].parts;
    expect(parts[0].text).toContain("translate\nthe name into English");
    expect(parts[0].text).toContain("name evidence excerpt verbatim in the source language");
    expect(parts[1].text).toContain("广州示例家具有限公司");
  });

  it("uses configured OCR languages for interactive and batch supplier page preparation", async () => {
    mocks.generate.mockResolvedValue({
      text: JSON.stringify({ catalog: { name: null }, supplier: null }),
      candidates: [{ finishReason: "STOP" }],
    });
    await createGeminiCatalogAnalyzer("test-key", "test-model", testFetch, undefined, "eng+chi_sim")(
      Buffer.from("pdf"), 2, "supplier",
    );
    await renderPromptAPageImages(Buffer.from("pdf"), "eng+chi_tra");
    expect(vi.mocked(createWorker).mock.calls.map(([languages]) => languages)).toEqual(["eng+chi_sim", "eng+chi_tra"]);
  });

  it("requests English and French translations for Chinese categories in both analysis paths", async () => {
    mocks.generate.mockResolvedValue({
      text: JSON.stringify({ tags: [{ en: "Barn Door", fr: "Porte de grange", parent: null }] }),
      candidates: [{ finishReason: "STOP" }],
    });
    const result = await createGeminiCatalogAnalyzer("test-key", "test-model", testFetch)(
      Buffer.from("pdf"), 1, "tags",
    );
    expect(result).toMatchObject({ catalogTags: [{ en: "Barn Door", fr: "Porte de grange" }] });
    const prompt = promptWithTags("tags");
    expect(prompt).toContain("Translate Chinese\nproduct categories into English");
    expect(mocks.generate.mock.calls[0]?.[0].contents[0].parts[0].text).toBe(prompt);
  });

  it("waits for the uploaded PDF to become active", async () => {
    mocks.upload.mockResolvedValue({ name: "files/test", state: "PROCESSING" });
    mocks.get.mockResolvedValue({ name: "files/test", uri: "https://example.test/file", state: "ACTIVE" });
    mocks.generate.mockResolvedValue({ text: '{"tags":[]}', candidates: [{ finishReason: "STOP" }] });
    await createGeminiCatalogAnalyzer("test-key", "test-model", testFetch)(
      Buffer.from("pdf"), 1, "tags",
    );
    expect(mocks.get).toHaveBeenCalledWith({ name: "files/test" });
    expect(mocks.delay).toHaveBeenCalledWith(2000);
    expect(JSON.stringify(mocks.generate.mock.calls)).not.toContain("Existing tag");
    expect(JSON.stringify(mocks.generate.mock.calls)).not.toContain("Tag existant");
    expect(JSON.stringify(mocks.generate.mock.calls)).toContain("Do not return tag IDs");
    expect(mocks.generate.mock.calls[0]?.[0].config.thinkingConfig).toBeUndefined();
  });

  it("requests only catalog tag names and does not invent confidence or evidence", async () => {
    mocks.generate.mockResolvedValue({
      text: JSON.stringify({ tags: ["Chair", "Desk"] }),
      candidates: [{ finishReason: "STOP" }],
    });
    const result = await createGeminiCatalogAnalyzer("test-key", "test-model", testFetch)(
      Buffer.from("pdf"), 1, "tags",
    );
    expect(result).toEqual({
      supplier: null,
      products: [],
      catalogTags: [
        { en: "Chair", fr: "Chair", confidence: null, evidence: [] },
        { en: "Desk", fr: "Desk", confidence: null, evidence: [] },
      ],
    });
    const schema = mocks.generate.mock.calls[0]?.[0].config.responseJsonSchema;
    expect(schema.required).toEqual(["tags"]);
    expect(Object.keys(schema.properties)).toEqual(["tags"]);
  });

  it("includes the existing tag hierarchy in Prompt B and parses structured grouped tags", async () => {
    mocks.generate.mockResolvedValue({
      text: JSON.stringify({
        tags: [
          { en: "Refrigerator", fr: "Réfrigérateur", parent: "Refrigeration & Cooling" },
          { en: "Beverage Cooler", fr: "Refroidisseur à boissons", parent: "Refrigeration & Cooling" },
        ],
      }),
      candidates: [{ finishReason: "STOP" }],
    });
    const result = await createGeminiCatalogAnalyzer("test-key", "test-model", testFetch)(
      Buffer.from("pdf"),
      1,
      "tags",
      undefined,
      [
        { id: "root", nameEn: "Kitchen & Cooking", nameFr: "Cuisine et cuisson", parentId: null },
        { id: "child", nameEn: "Refrigeration & Cooling", nameFr: "Réfrigération", parentId: "root" },
      ],
    );
    expect(JSON.stringify(mocks.generate.mock.calls)).toContain("Kitchen & Cooking > Refrigeration & Cooling (fr: Réfrigération)");
    expect(result).toEqual({
      supplier: null,
      products: [],
      catalogTags: [
        { en: "Refrigerator", fr: "Réfrigérateur", parent: "Refrigeration & Cooling", confidence: null, evidence: [] },
        { en: "Beverage Cooler", fr: "Refroidisseur à boissons", parent: "Refrigeration & Cooling", confidence: null, evidence: [] },
      ],
    });
  });

  it("omits large ungrouped tag lists and sends only category branch nodes at production scale", () => {
    const flatTags = Array.from({ length: 250 }, (_, index) => ({
      id: `flat-${index}`,
      nameEn: `Tag ${index}`,
      nameFr: `Étiquette ${index}`,
      parentId: null,
    }));
    expect(formatTagHierarchyForPrompt(flatTags)).toBe("");

    const groupedTags = [
      { id: "root", nameEn: "Building Materials", nameFr: "Matériaux de construction", parentId: null },
      { id: "branch", nameEn: "Wall Panels", nameFr: "Panneaux muraux", parentId: "root" },
      { id: "general", nameEn: "General & Uncategorized", nameFr: "Général et non catégorisé", parentId: null },
      { id: "general-child", nameEn: "Misc Item", nameFr: "Divers", parentId: "general" },
      ...Array.from({ length: 250 }, (_, index) => ({
        id: `leaf-${index}`,
        nameEn: `Leaf Panel ${index}`,
        nameFr: `Panneau ${index}`,
        parentId: "branch",
      })),
    ];
    const formatted = formatTagHierarchyForPrompt(groupedTags);
    expect(formatted).toContain("- Building Materials (fr: Matériaux de construction)");
    expect(formatted).toContain("- Building Materials > Wall Panels (fr: Panneaux muraux)");
    expect(formatted).not.toContain("General & Uncategorized");
    expect(formatted).not.toContain("Misc Item");
    expect(formatted).not.toContain("Leaf Panel 0");
  });

  it("rejects malformed, oversized or incomplete tags-only responses", () => {
    for (const response of ['{}', '{"tags":[""]}', '{"tags":[42]}', JSON.stringify({ tags: ["a".repeat(101)] })]) {
      expect(() => parseGeminiTagsOnlyResponse(response, "STOP")).toThrow(/invalid catalog response/);
    }
    expect(() => parseGeminiTagsOnlyResponse('{"tags":[]}', "MAX_TOKENS")).toThrow(/incomplete/);
    expect(() => parseGeminiTagsOnlyResponse("{", "STOP")).toThrow(/invalid JSON/);
    expect(parseGeminiTagsOnlyResponse('{"tags":[]}', "STOP")).toMatchObject({ catalogTags: [], products: [] });
  });
  it("uses minimal thinking for the default tag model and logs token counts even for an incomplete response", async () => {
    const log = { error: vi.fn(), info: vi.fn(), warn: vi.fn() };
    mocks.generate.mockResolvedValue({
      text: '{"products":[]}',
      candidates: [{ finishReason: "MAX_TOKENS" }],
      usageMetadata: {
        promptTokenCount: 123,
        candidatesTokenCount: 45,
        thoughtsTokenCount: 6,
        cachedContentTokenCount: 10,
        totalTokenCount: 174,
        privateData: "do not log",
      },
    });
    await expect(createGeminiCatalogAnalyzer("test-key", "gemini-3.1-flash-lite", testFetch, log)(
      Buffer.from("pdf"), 1, "tags", "job-id",
    )).rejects.toThrow(/incomplete/);
    expect(mocks.generate.mock.calls[0]?.[0].config.thinkingConfig).toEqual({ thinkingLevel: "MINIMAL" });
    expect(log.info).toHaveBeenCalledWith({
      extractionJobId: "job-id", prompt: "tags", model: "gemini-3.1-flash-lite",
      promptTokens: 123, outputTokens: 45, thinkingTokens: 6, cachedTokens: 10, totalTokens: 174,
    }, "Gemini catalog analysis token usage");
    expect(JSON.stringify(log.info.mock.calls)).not.toContain("do not log");
  });

  it("warns when supplier token usage is unavailable", async () => {
    const log = { error: vi.fn(), info: vi.fn(), warn: vi.fn() };
    mocks.generate.mockResolvedValue({ text: '{"supplier":null}', candidates: [{ finishReason: "STOP" }] });
    await createGeminiCatalogAnalyzer("test-key", "test-model", testFetch, log)(
      Buffer.from("pdf"), 2, "supplier", "job-id",
    );
    expect(log.warn).toHaveBeenCalledWith(
      { extractionJobId: "job-id", prompt: "supplier", model: "test-model" },
      "Gemini token usage unavailable",
    );
  });

  it("logs supplier preparation failures without the underlying message", async () => {
    const log = { error: vi.fn(), info: vi.fn(), warn: vi.fn() };
    mocks.ocr.mockRejectedValue(new Error("private OCR text", { cause: { code: "ETIMEDOUT" } }));
    await expect(createGeminiCatalogAnalyzer("test-key", "test-model", testFetch, log)(
      Buffer.from("pdf"), 2, "supplier", "job-id",
    )).rejects.toThrow("Supplier page preparation failed. Check PDF rendering and OCR language data.");
    expect(log.error).toHaveBeenCalledWith(
      { extractionJobId: "job-id", stage: "supplier_prepare", errorName: "Error", code: "ETIMEDOUT" },
      "Catalog analysis operation failed",
    );
    expect(JSON.stringify(log.error.mock.calls)).not.toContain("private OCR text");
  });

  it("logs safe transport diagnostics for failed uploads without exposing provider data", async () => {
    const log = { error: vi.fn(), info: vi.fn(), warn: vi.fn() };
    mocks.upload.mockRejectedValue({
      name: "private-name",
      message: "private key and catalog",
      status: 500,
      cause: { name: "TypeError", code: "ECONNRESET", message: "private cause" },
    });
    await expect(createGeminiCatalogAnalyzer("test-key", "test-model", testFetch, log)(
      Buffer.from("pdf"), 1, "tags", "job-id",
    )).rejects.toThrow("Gemini request failed");
    expect(log.error).toHaveBeenCalledWith(
      { extractionJobId: "job-id", stage: "tags_upload", status: 500, errorName: "TypeError", code: "ECONNRESET" },
      "Catalog analysis operation failed",
    );
    expect(JSON.stringify(log.error.mock.calls)).not.toContain("private");
  });

  it("logs the generation failure stage after provider retries", async () => {
    const log = { error: vi.fn(), info: vi.fn(), warn: vi.fn() };
    mocks.generate.mockRejectedValue({ status: 503, message: "private provider message" });
    await expect(createGeminiCatalogAnalyzer("test-key", "test-model", testFetch, log)(
      Buffer.from("pdf"), 1, "tags", "job-id",
    )).rejects.toThrow("Gemini is temporarily unavailable");
    expect(log.error).toHaveBeenCalledTimes(1);
    expect(log.error).toHaveBeenCalledWith(
      { extractionJobId: "job-id", stage: "tags_generate", status: 503 },
      "Catalog analysis operation failed",
    );
  });

  it("retries 503 twice using the same uploaded file and reports exhaustion", async () => {
    mocks.generate.mockRejectedValue({ status: 503 });
    await expect(createGeminiCatalogAnalyzer("test-key", "test-model", testFetch)(Buffer.from("pdf"), 1, "tags"))
      .rejects.toThrow("Gemini is temporarily unavailable");
    expect(mocks.generate).toHaveBeenCalledTimes(5);
    expect(mocks.upload).toHaveBeenCalledTimes(1);
    expect(mocks.delay.mock.calls).toEqual([[5000], [15000], [30000], [60000]]);
    expect(mocks.remove).toHaveBeenCalledTimes(1);
  });

  it("surfaces deletion failure instead of saving results", async () => {
    mocks.generate.mockResolvedValue({ text: '{"products":[]}', candidates: [{ finishReason: "STOP" }] });
    mocks.remove.mockRejectedValue(new Error("secret"));
    await expect(createGeminiCatalogAnalyzer("test-key", "test-model", testFetch)(Buffer.from("pdf"), 1, "tags"))
      .rejects.toThrow("Could not delete the temporary PDF");
  });

  it("reports Redis limiter failures when deleting the temporary PDF", async () => {
    mocks.generate.mockResolvedValue({ text: '{"products":[]}', candidates: [{ finishReason: "STOP" }] });
    mocks.remove.mockRejectedValue(new GeminiRateLimitError());
    await expect(createGeminiCatalogAnalyzer("test-key", "test-model", testFetch)(Buffer.from("pdf"), 1, "tags"))
      .rejects.toThrow("Gemini request limiter is unavailable");
  });

  it.each([400, 401, 403, 404, 429])("does not retry HTTP %i", async (status) => {
    mocks.generate.mockRejectedValue({ status });
    await expect(createGeminiCatalogAnalyzer("test-key", "test-model", testFetch)(Buffer.from("pdf"), 1, "tags")).rejects.toThrow();
    expect(mocks.generate).toHaveBeenCalledTimes(1);
    expect(mocks.remove).toHaveBeenCalledTimes(1);
  });
});
