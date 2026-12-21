const safeErrorNames = new Set(["Error", "TypeError", "AbortError", "TimeoutError", "ApiError", "GeminiRateLimitError"]);
const safeErrorCodes = new Set([
  "ENOTFOUND", "EAI_AGAIN", "ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "EHOSTUNREACH", "ENETUNREACH",
  "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT", "UND_ERR_SOCKET",
  "CERT_HAS_EXPIRED", "UNABLE_TO_VERIFY_LEAF_SIGNATURE", "DEPTH_ZERO_SELF_SIGNED_CERT",
  "SELF_SIGNED_CERT_IN_CHAIN", "ERR_TLS_CERT_ALTNAME_INVALID",
]);

export function safeErrorDetails(error: unknown): { errorName?: string; status?: number; code?: string } {
  const details: { errorName?: string; status?: number; code?: string } = {};
  let current = error;
  for (let depth = 0; depth < 5 && typeof current === "object" && current !== null; depth++) {
    if ("name" in current && typeof current.name === "string" && safeErrorNames.has(current.name)) {
      details.errorName ??= current.name;
    }
    if ("status" in current && typeof current.status === "number" && Number.isInteger(current.status) && current.status >= 100 && current.status <= 599) {
      details.status ??= current.status;
    }
    if ("code" in current && typeof current.code === "string" && safeErrorCodes.has(current.code)) {
      details.code ??= current.code;
    }
    current = "cause" in current ? current.cause : undefined;
  }
  return details;
}
