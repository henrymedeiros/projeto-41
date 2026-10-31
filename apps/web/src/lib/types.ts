export type Price = {
  symbol: string;
  price: number;
  currency: string;
  provider: string;
  fetchedAt: string;
  error: string | null;
};

export type Asset = {
  asset: string;
  quantity: number;
  invested: number;
  averagePrice: number;
  soldValue: number;
  marketValue: number;
  marketValueBrl: number;
  currentReturn: number;
  totalReturn: number;
  dividends: number;
  price: number;
  priceCurrency: string;
  priceStatus: string;
  priceFetchedAt: string | null;
  dayChange: number | null;
  /** APY de staking (cripto) ou dividend yield (B3), como digitado; null = não rende */
  yield: AssetYield | null;
  /** renda bruta estimada por mês em BRL (na B3, a média mensal dos proventos) */
  monthlyIncomeBrl: number;
};

/** Taxa como fração (0.08 = 8%) ao ano ou ao mês. */
export type AssetYield = { rate: number; period: "year" | "month" };

export type Snapshot = {
  date: string;
  totalBrl: number;
  payload: Record<string, number>;
};

export type Dashboard = {
  totalBrl: number;
  totalUsd: number;
  usdBrl: number;
  categories: Record<string, number>;
  annualContributions: number;
  annualWithdrawals?: number;
  annualReturn: number;
  returnBase?: ReturnBase | null;
  history: Snapshot[];
  prices: Price[];
  portfolios: { crypto: Asset[]; b3: Asset[] };
  reserveBrl: number;
  customCategories?: { key: string; label: string }[];
  monthlyIncome?: MonthlyIncome;
  updatedAt: string;
};

export type MonthlyIncome = {
  totalBrl: number;
  /** quanto todas as posições renderiam por mês a 100% do CDI */
  potentialBrl?: number;
  cdiAnnual: number | null;
  /** a última busca do CDI falhou (ou nunca houve CDI): o front avisa */
  cdiUnavailable: boolean;
  /** início da meta Selic usada no CDI (ISO), ex.: "2026-09-17T03:00:00Z" */
  cdiReference: string | null;
  /** posições e ativos das carteiras que rendem */
  items: MonthlyIncomeItem[];
};

export type MonthlyIncomeItem =
  | { source: "position"; id: number; name: string; category: string; monthlyBrl: number }
  | { source: "asset"; portfolio: "crypto" | "b3"; asset: string; name: string; category: string; monthlyBrl: number };

export type Operation = {
  id: number;
  portfolio: "crypto" | "b3";
  type: "buy" | "sell";
  asset: string;
  date: string;
  quantity: number;
  total: number;
  currency: "BRL" | "USD";
  notes?: string;
};

export type ManualPosition = {
  id: number;
  category: string;
  name: string;
  invested: number;
  currentValue: number;
  currency: "BRL" | "USD";
  notes?: string;
  yieldType: "cdi" | "fixed" | "none";
  yieldRate: number;
};

/** Ponto de partida da rentabilidade do ano. */
export type ReturnBase = {
  date: string;
  at: string | null;
  totalBrl: number;
  /** true = definida pelo usuário; false = primeiro registro do ano */
  manual: boolean;
};

/** Movimentação: aporte (entrou dinheiro) ou resgate (saiu). Valor em BRL. */
export type Movement = {
  id: number;
  date: string;
  kind: "contribution" | "withdrawal";
  amount: number;
  positionId: number | null;
  notes: string | null;
  createdAt: string | null;
};

/** O que a mudança no valor de uma posição representa (veja positionChangeSchema na API). */
export type PositionChange = "return" | "flow" | "transfer" | "base" | "adjust";

export type CryptoSearchResult = {
  id: string;
  symbol: string;
  name: string;
  rank: number | null;
};

export type B3SearchResult = {
  symbol: string;
  name: string;
  price: number;
  currency: string;
};

export type AllocationTarget = { category: string; weight: number; label: string | null; custom: boolean };

export type PlanningForm = {
  initialCapital: number;
  monthlyContribution: number;
  monthlyReturnPercent: number;
  months: number;
  annualInflationPercent: number;
  initialYear: number;
};

export type Preferences = {
  /** perguntar o motivo de cada mudança no patrimônio; false = modo simples */
  askReasons: boolean;
};
