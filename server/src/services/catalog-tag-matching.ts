export interface CatalogTagDictionaryRow {
  id: string;
  nameEn: string;
  nameFr: string;
  nameKey?: string;
  isArchived?: boolean;
}

function stripPlural(value: string): string {
  if (value.endsWith("ies") && value.length > 4) return `${value.slice(0, -3)}y`;
  if (value.endsWith("ches") || value.endsWith("shes") || value.endsWith("sses") || value.endsWith("xes")) {
    return value.endsWith("sses") ? value.slice(0, -2) : value.slice(0, -2);
  }
  if (value.endsWith("s") && !value.endsWith("ss") && !value.endsWith("us") && !value.endsWith("is")) {
    return value.slice(0, -1);
  }
  return value;
}

export function normalizeCatalogTagName(value: string): string {
  const folded = value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/gu, "")
    .toLocaleLowerCase("en")
    .replace(/&/gu, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/gu, " ");
  return folded
    .split(" ")
    .map(stripPlural)
    .join(" ");
}

function levenshtein(left: string, right: string): number {
  if (left === right) return 0;
  if (!left.length) return right.length;
  if (!right.length) return left.length;
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let leftIndex = 1; leftIndex <= left.length; leftIndex++) {
    const current = [leftIndex];
    for (let rightIndex = 1; rightIndex <= right.length; rightIndex++) {
      current[rightIndex] = Math.min(
        (current[rightIndex - 1] ?? 0) + 1,
        (previous[rightIndex] ?? 0) + 1,
        (previous[rightIndex - 1] ?? 0) + ((left[leftIndex - 1] ?? "") === (right[rightIndex - 1] ?? "") ? 0 : 1),
      );
    }
    previous = current;
  }
  return previous[right.length] ?? 0;
}

function similarity(left: string, right: string): number {
  const maxLength = Math.max(left.length, right.length);
  if (maxLength === 0) return 1;
  const editSimilarity = 1 - levenshtein(left, right) / maxLength;
  const leftTokens = new Set(left.split(" "));
  const rightTokens = new Set(right.split(" "));
  const overlap = [...leftTokens].filter((token) => rightTokens.has(token)).length;
  const tokenSimilarity = overlap / Math.max(leftTokens.size, rightTokens.size);
  return Math.max(editSimilarity, tokenSimilarity);
}

export function matchCatalogTagName(
  name: string,
  rows: CatalogTagDictionaryRow[],
): CatalogTagDictionaryRow | null {
  const activeRows = rows.filter((row) => row.isArchived !== true);
  const normalized = normalizeCatalogTagName(name);
  if (!normalized) return null;

  const exact = activeRows.filter((row) =>
    normalizeCatalogTagName(row.nameEn) === normalized ||
    normalizeCatalogTagName(row.nameFr) === normalized);
  if (exact.length === 1) return exact[0] ?? null;
  if (exact.length > 1) return null;

  const candidates = activeRows
    .map((row) => ({
      row,
      score: Math.max(
        similarity(normalized, normalizeCatalogTagName(row.nameEn)),
        similarity(normalized, normalizeCatalogTagName(row.nameFr)),
      ),
    }))
    .filter((candidate) => candidate.score >= 0.86)
    .sort((left, right) => right.score - left.score);
  if (candidates.length !== 1) return null;
  const candidate = candidates[0];
  if (!candidate || candidate.score < 0.86) return null;
  return candidate.row;
}

export function resolveCatalogTagName(
  name: string,
  rows: CatalogTagDictionaryRow[],
): CatalogTagDictionaryRow | null {
  return matchCatalogTagName(name, rows);
}
