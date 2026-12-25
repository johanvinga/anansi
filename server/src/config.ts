import { z } from "zod";
import { isCurrencyCode } from "./lib/currency.js";

export const DEFAULT_CATALOG_OCR_LANGUAGES = "eng+fra+chi_sim+chi_tra";

const optionalPositiveNumber = z.preprocess(
  (value) => value === undefined || value === "" ? undefined : Number(value),
  z.number().positive().finite().optional(),
);

const envSchema = z.object({
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  REDIS_URL: z.url().default("redis://127.0.0.1:6379"),
  CATALOG_EXTRACTION_ENABLED: z.enum(["true", "false"]).default("false"),
  GEMINI_BATCH_ENABLED: z.enum(["true", "false"]).default("false"),
  GEMINI_API_KEY: z.string().default(""),
  GEMINI_MODEL: z.string().trim().min(1).default("gemini-3.1-flash-lite"),
  CATALOG_OCR_LANGUAGES: z.string().min(1).default(DEFAULT_CATALOG_OCR_LANGUAGES),
  CATALOG_EXTRACTION_MAX_PAGES: z.coerce
    .number()
    .int()
    .positive()
    .max(500)
    .default(500),
  CATALOG_EXTRACTION_MAX_MB: z.coerce.number().positive().default(50),
  CATALOG_EXTRACTION_CONCURRENCY: z.coerce
    .number()
    .int()
    .positive()
    .max(2)
    .default(1),
  BRANDED_CATALOG_CLOUD_ENABLED: z.enum(["true", "false"]).default("false"),
  BRANDED_CATALOG_PROVIDER_TERMS_CONFIRMED: z.enum(["true", "false"]).default("false"),
  BRANDED_CATALOG_QUALITY_BENCHMARK_PASSED: z.enum(["true", "false"]).default("false"),
  BRANDED_CATALOG_COST_PER_PAGE_USD: optionalPositiveNumber,
  BRANDED_CATALOG_MAX_COST_USD: optionalPositiveNumber,
  BRANDED_CATALOG_INPUT_COST_PER_MILLION_TOKENS_USD: optionalPositiveNumber,
  BRANDED_CATALOG_OUTPUT_COST_PER_MILLION_TOKENS_USD: optionalPositiveNumber,
  BRANDED_CATALOG_MAX_PAGES: z.coerce.number().int().positive().max(500).default(300),
  BRANDED_CATALOG_MAX_MB: z.coerce.number().positive().default(150),
  SESSION_SECRET: z
    .string()
    .min(32, "SESSION_SECRET must be at least 32 characters"),
  SESSION_IDLE_MINUTES: z.coerce.number().int().positive().default(480),
  UPLOAD_DIR: z.string().min(1).default("./storage/assets"),
  STORAGE_BACKEND: z.enum(["local", "r2"]).default("local"),
  R2_ENDPOINT: z.string().min(1).default(""),
  R2_ACCESS_KEY_ID: z.string().min(1).default(""),
  R2_SECRET_ACCESS_KEY: z.string().min(1).default(""),
  R2_BUCKET: z.string().min(1).default(""),
  MAX_UPLOAD_MB: z.coerce.number().positive().default(25),
  PUBLIC_CATALOG_MAX_UPLOAD_MB: z.coerce.number().positive().default(100),
  DEFAULT_CURRENCY: z
    .string()
    .refine(isCurrencyCode, "DEFAULT_CURRENCY must be an ISO 4217 code")
    .default("USD"),
  LOGIN_RATE_LIMIT: z.coerce.number().int().positive().default(10),
  APP_ORIGIN: z.url().default("http://localhost:5173"),
  PORT: z.coerce.number().int().min(0).max(65535).default(3000),
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  LOG_LEVEL: z
    .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
    .default("info"),
});

export interface AppConfig {
  databaseUrl: string;
  redisUrl: string;
  catalogExtractionEnabled: boolean;
  geminiBatchEnabled: boolean;
  geminiApiKey: string;
  geminiModel: string;
  catalogOcrLanguages: string;
  catalogExtractionMaxPages: number;
  catalogExtractionMaxMb: number;
  catalogExtractionConcurrency: number;
  brandedCatalogEnabled: boolean;
  brandedCatalogCostPerPageUsd: number | null;
  brandedCatalogMaxCostUsd: number | null;
  brandedCatalogInputCostPerMillionTokensUsd: number | null;
  brandedCatalogOutputCostPerMillionTokensUsd: number | null;
  brandedCatalogMaxPages: number;
  brandedCatalogMaxMb: number;
  sessionSecret: string;
  sessionIdleMinutes: number;
  uploadDir: string;
  storageBackend: "local" | "r2";
  r2Endpoint: string;
  r2AccessKeyId: string;
  r2SecretAccessKey: string;
  r2Bucket: string;
  maxUploadMb: number;
  publicCatalogMaxUploadMb: number;
  defaultCurrency: string;
  loginRateLimit: number;
  appOrigin: string;
  port: number;
  nodeEnv: "development" | "test" | "production";
  logLevel: "fatal" | "error" | "warn" | "info" | "debug" | "trace" | "silent";
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues
      .map((i) => `${i.path.join(".")}: ${i.message}`)
      .join("; ");
    throw new Error(`Invalid configuration: ${problems}`);
  }
  const e = parsed.data;
  if (e.CATALOG_EXTRACTION_ENABLED === "true" && !e.GEMINI_API_KEY.trim()) {
    throw new Error("Invalid configuration: CATALOG_EXTRACTION_ENABLED=true requires GEMINI_API_KEY");
  }
  if (e.GEMINI_BATCH_ENABLED === "true" && e.CATALOG_EXTRACTION_ENABLED !== "true") {
    throw new Error("Invalid configuration: GEMINI_BATCH_ENABLED=true requires CATALOG_EXTRACTION_ENABLED=true");
  }
  if (e.BRANDED_CATALOG_CLOUD_ENABLED === "true") {
    const missing = [
      ["BRANDED_CATALOG_PROVIDER_TERMS_CONFIRMED", e.BRANDED_CATALOG_PROVIDER_TERMS_CONFIRMED === "true"],
      ["BRANDED_CATALOG_QUALITY_BENCHMARK_PASSED", e.BRANDED_CATALOG_QUALITY_BENCHMARK_PASSED === "true"],
      ["GEMINI_API_KEY", Boolean(e.GEMINI_API_KEY.trim())],
      ["BRANDED_CATALOG_COST_PER_PAGE_USD", e.BRANDED_CATALOG_COST_PER_PAGE_USD !== undefined],
      ["BRANDED_CATALOG_MAX_COST_USD", e.BRANDED_CATALOG_MAX_COST_USD !== undefined],
      ["BRANDED_CATALOG_INPUT_COST_PER_MILLION_TOKENS_USD", e.BRANDED_CATALOG_INPUT_COST_PER_MILLION_TOKENS_USD !== undefined],
      ["BRANDED_CATALOG_OUTPUT_COST_PER_MILLION_TOKENS_USD", e.BRANDED_CATALOG_OUTPUT_COST_PER_MILLION_TOKENS_USD !== undefined],
    ].filter(([, available]) => !available).map(([name]) => name);
    if (missing.length > 0) {
      throw new Error(`Invalid configuration: BRANDED_CATALOG_CLOUD_ENABLED=true requires ${missing.join(", ")}`);
    }
  }
  if (e.STORAGE_BACKEND === "r2") {
    const missing = [
      ["R2_ENDPOINT", e.R2_ENDPOINT],
      ["R2_ACCESS_KEY_ID", e.R2_ACCESS_KEY_ID],
      ["R2_SECRET_ACCESS_KEY", e.R2_SECRET_ACCESS_KEY],
      ["R2_BUCKET", e.R2_BUCKET],
    ]
      .filter(([, value]) => !value)
      .map(([name]) => name);
    if (missing.length > 0) {
      throw new Error(
        `Invalid configuration: STORAGE_BACKEND=r2 requires ${missing.join(", ")}`,
      );
    }
  }
  return {
    databaseUrl: e.DATABASE_URL,
    redisUrl: e.REDIS_URL,
    catalogExtractionEnabled: e.CATALOG_EXTRACTION_ENABLED === "true",
    geminiBatchEnabled: e.GEMINI_BATCH_ENABLED === "true",
    geminiApiKey: e.GEMINI_API_KEY,
    geminiModel: e.GEMINI_MODEL,
    catalogOcrLanguages: e.CATALOG_OCR_LANGUAGES,
    catalogExtractionMaxPages: e.CATALOG_EXTRACTION_MAX_PAGES,
    catalogExtractionMaxMb: e.CATALOG_EXTRACTION_MAX_MB,
    catalogExtractionConcurrency: e.CATALOG_EXTRACTION_CONCURRENCY,
    brandedCatalogEnabled: e.BRANDED_CATALOG_CLOUD_ENABLED === "true",
    brandedCatalogCostPerPageUsd: e.BRANDED_CATALOG_COST_PER_PAGE_USD ?? null,
    brandedCatalogMaxCostUsd: e.BRANDED_CATALOG_MAX_COST_USD ?? null,
    brandedCatalogInputCostPerMillionTokensUsd: e.BRANDED_CATALOG_INPUT_COST_PER_MILLION_TOKENS_USD ?? null,
    brandedCatalogOutputCostPerMillionTokensUsd: e.BRANDED_CATALOG_OUTPUT_COST_PER_MILLION_TOKENS_USD ?? null,
    brandedCatalogMaxPages: e.BRANDED_CATALOG_MAX_PAGES,
    brandedCatalogMaxMb: e.BRANDED_CATALOG_MAX_MB,
    sessionSecret: e.SESSION_SECRET,
    sessionIdleMinutes: e.SESSION_IDLE_MINUTES,
    uploadDir: e.UPLOAD_DIR,
    storageBackend: e.STORAGE_BACKEND,
    r2Endpoint: e.R2_ENDPOINT,
    r2AccessKeyId: e.R2_ACCESS_KEY_ID,
    r2SecretAccessKey: e.R2_SECRET_ACCESS_KEY,
    r2Bucket: e.R2_BUCKET,
    maxUploadMb: e.MAX_UPLOAD_MB,
    publicCatalogMaxUploadMb: e.PUBLIC_CATALOG_MAX_UPLOAD_MB,
    defaultCurrency: e.DEFAULT_CURRENCY,
    loginRateLimit: e.LOGIN_RATE_LIMIT,
    appOrigin: e.APP_ORIGIN,
    port: e.PORT,
    nodeEnv: e.NODE_ENV,
    logLevel: e.LOG_LEVEL,
  };
}
