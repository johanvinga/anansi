import { describe, expect, it } from "vitest";
import { matchCatalogTagName, normalizeCatalogTagName } from "./catalog-tag-matching.js";

const rows = [
  { id: "chair", nameEn: "Massage Chair", nameFr: "Fauteuil de massage", nameKey: "massage chair" },
  { id: "massager", nameEn: "Hand Massager", nameFr: "Appareil de massage des mains", nameKey: "hand massager" },
];

describe("catalog tag matching", () => {
  it("normalizes case, accents, punctuation and simple plurals", () => {
    expect(normalizeCatalogTagName("  Fauteuil de massage  ")).toBe("fauteuil de massage");
    expect(normalizeCatalogTagName("Massage-Chairs")).toBe("massage chair");
    expect(normalizeCatalogTagName("Chaises")).toBe("chaise");
  });

  it("matches exact English and French names", () => {
    expect(matchCatalogTagName("Massage Chair", rows)?.id).toBe("chair");
    expect(matchCatalogTagName("Fauteuil de massage", rows)?.id).toBe("chair");
  });

  it("matches normalized and close singular names", () => {
    expect(matchCatalogTagName("massage chairs", rows)?.id).toBe("chair");
    expect(matchCatalogTagName("Fauteuil-de-massage", rows)?.id).toBe("chair");
  });

  it("does not match ambiguous or weakly similar names", () => {
    expect(matchCatalogTagName("Chair", rows)).toBeNull();
    expect(matchCatalogTagName("Completely unrelated", rows)).toBeNull();
  });

  it("skips archived tags", () => {
    expect(matchCatalogTagName("Massage Chair", [
      { id: "archived", nameEn: "Massage Chair", nameFr: "Fauteuil de massage", isArchived: true },
    ])).toBeNull();
  });
});
