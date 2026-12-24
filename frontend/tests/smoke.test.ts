import { describe, expect, it } from "vitest";

describe("smoke", () => {
  it("runs vitest in strict TypeScript environment", () => {
    expect(1 + 1).toBe(2);
  });
});