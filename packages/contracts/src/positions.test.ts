import { describe, expect, it } from "vitest";
import { customCategoryKey, defaultPositionYield, manualPositionSchema } from "./index.js";

describe("position yield", () => {
  it("defaults to no yield and accepts % of CDI or a fixed rate", () => {
    const base = { category: "cash", name: "Conta", currentValue: 100, currency: "BRL" };
    expect(manualPositionSchema.parse(base)).toMatchObject({ yieldType: "none", yieldRate: 0 });
    expect(manualPositionSchema.parse({ ...base, yieldType: "cdi", yieldRate: 1.1 })).toMatchObject({ yieldType: "cdi", yieldRate: 1.1 });
    expect(() => manualPositionSchema.parse({ ...base, yieldType: "ipca", yieldRate: 0.06 })).toThrow();
  });

  it("suggests 100% of the CDI only for Real and the emergency reserve", () => {
    expect(defaultPositionYield("cash")).toEqual({ yieldType: "cdi", yieldRate: 1 });
    expect(defaultPositionYield("reserve")).toEqual({ yieldType: "cdi", yieldRate: 1 });
    expect(defaultPositionYield("dollar")).toEqual({ yieldType: "none", yieldRate: 0 });
    expect(defaultPositionYield("fixed_income")).toEqual({ yieldType: "none", yieldRate: 0 });
    expect(defaultPositionYield("custom_imoveis")).toEqual({ yieldType: "none", yieldRate: 0 });
  });
});

describe("position name", () => {
  const base = { category: "cash", currentValue: 100, currency: "BRL" };

  it("is required and trimmed", () => {
    expect(manualPositionSchema.parse({ ...base, name: "  Conta " })).toMatchObject({ name: "Conta" });
    expect(() => manualPositionSchema.parse(base)).toThrow();
    expect(() => manualPositionSchema.parse({ ...base, name: " " })).toThrow("Informe o nome da posição");
  });
});

describe("customCategoryKey", () => {
  it("builds an accent-free key from the typed name", () => {
    expect(customCategoryKey(" Imóveis ")).toBe("custom_imoveis");
    expect(customCategoryKey("Previdência Privada (PGBL)")).toBe("custom_previdencia_privada_pgbl");
    expect(customCategoryKey("Ações & Fundos")).toBe("custom_acoes_fundos");
    expect(customCategoryKey("!!!")).toBeNull();
  });
});

describe("manualPositionSchema", () => {
  const position = { name: "Conta", currentValue: 100, currency: "BRL" };

  it("accepts the built-in categories and custom_ keys", () => {
    expect(manualPositionSchema.parse({ ...position, category: "cash" }).category).toBe("cash");
    expect(manualPositionSchema.parse({ ...position, category: "custom_imoveis" }).category).toBe("custom_imoveis");
  });

  it("rejects unknown categories", () => {
    expect(() => manualPositionSchema.parse({ ...position, category: "imoveis" })).toThrow();
    expect(() => manualPositionSchema.parse({ ...position, category: "custom_" })).toThrow();
    expect(() => manualPositionSchema.parse({ ...position, category: "custom_Imóveis" })).toThrow();
  });
});
