import { describe, expect, it } from "vitest";
import { compareWithTargets, isOffTarget } from "./allocation.js";
import type { AllocationTarget } from "./types.js";

const target = (category: string, weight: number, label: string | null = null): AllocationTarget => ({
  category,
  weight,
  label,
  custom: label !== null
});

describe("compareWithTargets", () => {
  const distribution = [
    { key: "bitcoin", label: "Bitcoin", value: 600 },
    { key: "b3", label: "Bolsa B3", value: 300 },
    { key: "global", label: "Ações globais", value: 100 }
  ];

  it("puts each class next to its target, matching the Alocação names to the portfolio categories", () => {
    const rows = compareWithTargets(distribution, [
      target("bitcoin", 0.5),
      target("bolsa_brasil", 0.3),
      target("dolar", 0.2),
      target("acoes_globais", 0)
    ]);

    expect(rows.map((row) => [row.key, row.actual, row.target, row.drift?.toFixed(2)])).toEqual([
      ["bitcoin", 0.6, 0.5, "0.10"],
      ["b3", 0.3, 0.3, "0.00"],
      ["global", 0.1, 0, "0.10"],
      // meta sem saldo entra no fim, com 0% atual
      ["dollar", 0, 0.2, "-0.20"]
    ]);
    expect(rows[3]?.label).toBe("Caixa (USD)");
    expect(rows.filter(isOffTarget).map((row) => row.key)).toEqual(["bitcoin", "global", "dollar"]);
  });

  it("treats a drift within the tolerance as on target", () => {
    const [bitcoin] = compareWithTargets([{ key: "bitcoin", label: "Bitcoin", value: 1 }], [target("bitcoin", 0.98)]);
    expect(bitcoin && isOffTarget(bitcoin)).toBe(false);
  });

  it("shows only the current allocation when no target is set", () => {
    const rows = compareWithTargets(distribution, [target("bitcoin", 0), target("dolar", 0)]);

    expect(rows.map((row) => [row.key, row.target, row.drift])).toEqual([
      ["bitcoin", null, null],
      ["b3", null, null],
      ["global", null, null]
    ]);
    expect(rows.some(isOffTarget)).toBe(false);
  });
});
