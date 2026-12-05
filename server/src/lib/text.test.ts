import { describe, expect, it } from "vitest";
import { nameKeyOf } from "./text.js";

describe("nameKeyOf", () => {
  it("normalizes case, surrounding whitespace, and Unicode composition for accented text", () => {
    const composed = "  Réfrigérateur  ";
    const decomposed = "  Re\u0301frige\u0301rateur  ";

    expect(nameKeyOf(composed)).toBe("réfrigérateur");
    expect(nameKeyOf(decomposed)).toBe(nameKeyOf(composed));
  });
});
