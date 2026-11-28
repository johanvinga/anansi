import { ApiError } from "../api/client.ts";

export function sessionErrorAction(error: unknown): "signIn" | "retry" | "showError" {
  if (error instanceof ApiError && error.status === 401) return "signIn";
  if (error instanceof TypeError || (error instanceof ApiError && (error.status >= 500 || error.status === 429))) {
    return "retry";
  }
  return "showError";
}

export function returnLocation(state: unknown) {
  if (!state || typeof state !== "object" || !("from" in state)) return null;
  const from = state.from;
  if (!from || typeof from !== "object" || !("pathname" in from) || !("search" in from) || !("hash" in from)) return null;
  if (
    typeof from.pathname !== "string" ||
    !from.pathname.startsWith("/") ||
    from.pathname.startsWith("//") ||
    /[\\?#]/.test(from.pathname) ||
    Array.from(from.pathname).some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127) ||
    from.pathname === "/login" ||
    typeof from.search !== "string" ||
    (from.search !== "" && !from.search.startsWith("?")) ||
    typeof from.hash !== "string" ||
    (from.hash !== "" && !from.hash.startsWith("#"))
  ) return null;
  return {
    pathname: from.pathname,
    search: from.search,
    hash: from.hash,
    state: "state" in from ? from.state : null,
  };
}
