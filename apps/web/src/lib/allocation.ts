import { categoryLabel } from "./format.js";
import type { AllocationTarget, Dashboard } from "./types.js";

// Nomes das metas da Alocação que diferem das categorias das posições.
const aliasToCategory: Record<string, string> = {
  dolar: "dollar",
  caixa_br: "cash",
  bolsa_brasil: "b3",
  renda_fixa: "fixed_income",
  acoes_globais: "global"
};

/** categoria da carteira (a do donut) que uma meta da Alocação representa */
export const targetKey = (category: string) => aliasToCategory[category] ?? category;

// Nomes das classes padrão na Alocação; as customizadas trazem o próprio nome.
const defaultLabels: Record<string, string> = {
  bitcoin: "Bitcoin",
  shitcoins: "Altcoins",
  acoes_globais: "Ações Globais",
  bolsa_brasil: "Ações Brasileiras",
  caixa_br: "Caixa (BRL)",
  dolar: "Caixa (USD)",
  renda_fixa: "Renda Fixa"
};

export const targetLabel = (target: AllocationTarget) =>
  target.label ?? defaultLabels[target.category] ?? categoryLabel(target.category);

/** valor atual (BRL) de uma classe: bitcoin e altcoins saem da carteira cripto */
export function classValue(key: string, dashboard: Dashboard) {
  if (key === "bitcoin") {
    return dashboard.portfolios.crypto.find((asset) => asset.asset === "BTC")?.marketValueBrl ?? 0;
  }
  if (key === "shitcoins") {
    return dashboard.portfolios.crypto
      .filter((asset) => asset.asset !== "BTC")
      .reduce((sum, asset) => sum + asset.marketValueBrl, 0);
  }
  return dashboard.categories[key] ?? 0;
}

/** peso em % com uma casa: "32,5%" */
export const oneDecimal = (weight: number) => `${(weight * 100).toFixed(1).replace(".", ",")}%`;

/** desvio aceito, para mais ou para menos, antes de a classe contar como fora da meta */
export const DRIFT_TOLERANCE = 0.02;

export type DriftRow = {
  key: string;
  label: string;
  /** peso atual na carteira sem reserva */
  actual: number;
  /** meta; null quando a classe não tem meta na Alocação */
  target: number | null;
  /** atual − meta; null sem meta */
  drift: number | null;
};

/**
 * Junta a distribuição atual (classes com saldo, na ordem do donut) com as metas: as metas sem
 * saldo entram no fim, com 0% atual. Sem nenhuma meta definida, `target` fica null em todas.
 */
export function compareWithTargets(
  distribution: { key: string; label: string; value: number }[],
  targets: AllocationTarget[]
): DriftRow[] {
  const investable = distribution.reduce((sum, item) => sum + item.value, 0);
  const hasTargets = targets.some((target) => target.weight > 0);
  const byKey = new Map(targets.map((target) => [targetKey(target.category), target]));
  const row = (key: string, label: string, value: number): DriftRow => {
    const actual = investable > 0 ? value / investable : 0;
    const target = hasTargets ? (byKey.get(key)?.weight ?? 0) : null;
    return { key, label, actual, target, drift: target === null ? null : actual - target };
  };
  const shown = new Set(distribution.map((item) => item.key));
  return [
    ...distribution.map((item) => row(item.key, item.label, item.value)),
    ...(hasTargets
      ? targets
          .filter((target) => target.weight > 0 && !shown.has(targetKey(target.category)))
          .sort((a, b) => b.weight - a.weight)
          .map((target) => row(targetKey(target.category), targetLabel(target), 0))
      : [])
  ];
}

export const isOffTarget = (row: DriftRow) => row.drift !== null && Math.abs(row.drift) > DRIFT_TOLERANCE + 1e-9;
