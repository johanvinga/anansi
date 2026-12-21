import { describe, expect, it } from "vitest";
import { supplierPrefixAcronym } from "./product-code.service.js";

describe("supplier product-code prefixes", () => {
  it("builds stable ASCII acronyms and falls back for names without ASCII words", () => {
    expect(supplierPrefixAcronym("À La Carte Panels")).toBe("ALCP");
    expect(supplierPrefixAcronym("北京家具")).toBe("SUP");
  });
});
