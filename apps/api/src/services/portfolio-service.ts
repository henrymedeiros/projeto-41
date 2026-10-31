import type { AppDatabase, Movement, PriceRecord } from "@projeto41/db";
import { assetMonthlyIncome, calculatePosition, monthlyIncome as positionMonthlyIncome } from "@projeto41/finance";

export function buildPortfolios(db: AppDatabase) {
  const prices = new Map(db.prices.list().map((price) => [price.symbol, price]));
  const dividends = new Map(db.dividends.list().map((item) => [item.asset, item.amount]));
  const yields = new Map(db.assetYields.list().map(({ portfolio, asset, rate, period }) => [`${portfolio}:${asset}`, { rate, period }]));
  const usdBrl = prices.get("USDBRL")?.price ?? 0;

  const groups = (["crypto", "b3"] as const).map((portfolio) => {
    const operations = db.operations.list(portfolio);
    const assets = [...new Set(operations.map((operation) => operation.asset))];
    return {
      portfolio,
      assets: assets.map((asset) => {
        const price = prices.get(asset);
        const position = calculatePosition(
          operations
            .filter((operation) => operation.asset === asset)
            .map(({ type, quantity, total }) => ({ type, quantity, total })),
          price?.price ?? 0,
          portfolio === "b3" ? dividends.get(asset) ?? 0 : 0
        );
        const brlFactor = portfolio === "crypto" ? usdBrl : 1;
        const marketValueBrl = position.marketValue * brlFactor;
        const assetYield = yields.get(`${portfolio}:${asset}`) ?? null;
        return {
          asset,
          ...position,
          marketValueBrl,
          // staking (cripto) compõe ao mês; dividend yield (B3) é a média mensal dos proventos
          yield: assetYield,
          monthlyIncomeBrl: assetYield
            ? assetMonthlyIncome(marketValueBrl, assetYield, portfolio === "crypto" ? "compound" : "simple")
            : 0,
          investedBrl: position.invested * brlFactor,
          price: price?.price ?? 0,
          priceCurrency: portfolio === "crypto" ? "USD" : "BRL",
          priceStatus: priceStatus(price?.fetchedAt, price?.error),
          priceFetchedAt: price?.fetchedAt ?? null,
          dayChange: dayChange(price)
        };
      })
    };
  });

  return {
    crypto: groups.find((group) => group.portfolio === "crypto")?.assets ?? [],
    b3: groups.find((group) => group.portfolio === "b3")?.assets ?? []
  };
}

export function buildDashboard(db: AppDatabase, now = new Date()) {
  const portfolios = buildPortfolios(db);
  const prices = db.prices.list();
  const usdBrl = db.prices.get("USDBRL")?.price ?? 0;
  const categories: Record<string, number> = {
    crypto: portfolios.crypto.reduce((sum, asset) => sum + asset.marketValueBrl, 0),
    b3: portfolios.b3.reduce((sum, asset) => sum + asset.marketValueBrl, 0),
    dollar: 0,
    cash: 0,
    reserve: 0,
    fixed_income: 0,
    global: 0
  };

  const positions = db.positions.list();
  for (const position of positions) {
    categories[position.category] =
      (categories[position.category] ?? 0) +
      position.currentValue * (position.currency === "USD" ? usdBrl : 1);
  }

  const totalBrl = Object.values(categories).reduce((sum, value) => sum + value, 0);
  const movements = db.contributions.list();
  const yearMovements = movements.filter((item) => Number(item.date.slice(0, 4)) === now.getFullYear());
  const sumOf = (items: Movement[], kind: Movement["kind"]) =>
    items.filter((item) => item.kind === kind).reduce((sum, item) => sum + item.amount, 0);
  const history = db.snapshots.list();
  const base = returnBase(db, now, history);
  // Rentabilidade = o que o patrimônio variou desde a base, tirando o dinheiro que entrou e saiu.
  const sinceBase = base ? movements.filter((item) => countsAfterBase(item, base)) : [];
  const netFlow = sumOf(sinceBase, "contribution") - sumOf(sinceBase, "withdrawal");
  const annualReturn = base && base.totalBrl > 0 ? (totalBrl - netFlow) / base.totalBrl - 1 : 0;

  return {
    totalBrl,
    totalUsd: usdBrl > 0 ? totalBrl / usdBrl : 0,
    usdBrl,
    categories,
    annualContributions: sumOf(yearMovements, "contribution"),
    annualWithdrawals: sumOf(yearMovements, "withdrawal"),
    annualReturn,
    returnBase: base,
    history,
    prices,
    portfolios,
    reserveBrl: categories.reserve ?? 0,
    monthlyIncome: buildMonthlyIncome(positions, portfolios, db.prices.get("CDI"), usdBrl),
    customCategories: db.targets
      .list()
      .filter((target) => target.label && target.category.startsWith("custom_"))
      .map((target) => ({ key: target.category, label: target.label as string })),
    // "Cotações há X min" fala de preços de ativos; o CDI (taxa) não conta
    updatedAt: prices
      .filter((price) => price.symbol !== "CDI")
      .reduce((latest, price) => (price.fetchedAt > latest ? price.fetchedAt : latest), "")
  };
}

export type ReturnBase = {
  /** dia (AAAA-MM-DD) da base */
  date: string;
  /** quando a base manual foi definida (ISO); null na automática */
  at: string | null;
  totalBrl: number;
  /** true = definida pelo usuário; false = primeiro snapshot do ano */
  manual: boolean;
};

const BASE_KEYS = { date: "returnBaseDate", at: "returnBaseAt", total: "returnBaseTotal" } as const;
// soma dos ajustes de valor feitos depois do primeiro snapshot do ano (desloca a base automática)
const offsetKey = (year: string) => `returnBaseOffset:${year}`;

/**
 * Ponto de partida da rentabilidade do ano: a base definida pelo usuário (se for deste ano)
 * ou, sem ela, o primeiro snapshot do ano.
 */
export function returnBase(db: AppDatabase, now = new Date(), history = db.snapshots.list()): ReturnBase | null {
  const year = String(now.getFullYear());
  const manualDate = db.settings.get(BASE_KEYS.date);
  if (manualDate?.startsWith(year)) {
    return {
      date: manualDate,
      at: db.settings.get(BASE_KEYS.at) ?? null,
      totalBrl: Number(db.settings.get(BASE_KEYS.total) ?? 0),
      manual: true
    };
  }
  const first = history.find((snapshot) => snapshot.date.startsWith(year));
  const offset = Number(db.settings.get(offsetKey(year)) ?? 0);
  return first ? { date: first.date, at: null, totalBrl: Math.max(0, first.totalBrl + offset), manual: false } : null;
}

// O snapshot de um dia é o fechamento dele, então as movimentações do próprio dia já estão
// na base automática. Na manual, as do dia contam só se foram registradas depois dela.
function countsAfterBase(movement: Movement, base: ReturnBase) {
  if (movement.date > base.date) return true;
  return movement.date === base.date && base.at !== null && movement.createdAt !== null && movement.createdAt > base.at;
}

/** Usa o patrimônio de agora como base da rentabilidade do ano. */
export function setReturnBase(db: AppDatabase, date: string, now = new Date()) {
  const { totalBrl } = buildDashboard(db, now);
  if (!(totalBrl > 0)) return null;
  db.settings.set(BASE_KEYS.date, date);
  db.settings.set(BASE_KEYS.at, now.toISOString());
  db.settings.set(BASE_KEYS.total, String(totalBrl));
  return returnBase(db, now);
}

export function clearReturnBase(db: AppDatabase) {
  Object.values(BASE_KEYS).forEach((key) => db.settings.remove(key));
}

/**
 * Ajuste de valor: a base acompanha a diferença, que assim não conta na rentabilidade.
 * A manual é corrigida direto; a automática ganha um deslocamento (que vale também se a
 * manual for apagada depois).
 */
export function shiftReturnBase(db: AppDatabase, deltaBrl: number, date: string, now = new Date()) {
  const year = String(now.getFullYear());
  const first = db.snapshots.list().find((snapshot) => snapshot.date.startsWith(year));
  // o snapshot de hoje ainda vai ser regravado já com o valor novo: não precisa deslocar
  if (first && first.date < date) {
    db.settings.set(offsetKey(year), String(Number(db.settings.get(offsetKey(year)) ?? 0) + deltaBrl));
  }
  adjustReturnBase(db, deltaBrl, now);
}

/** Corrige a base manual (uma posição que faltou ou sobrou no cadastro). Sem base manual, nada muda. */
export function adjustReturnBase(db: AppDatabase, deltaBrl: number, now = new Date()) {
  const base = returnBase(db, now);
  if (!base?.manual) return false;
  db.settings.set(BASE_KEYS.total, String(Math.max(0, base.totalBrl + deltaBrl)));
  return true;
}

/**
 * Renda mensal bruta: o rendimento de cada posição e de cada ativo das carteiras (staking,
 * dividend yield) sobre o valor atual.
 * `potentialBrl` simula todas as posições (inclusive as sem rendimento) a 100% do CDI;
 * os ativos ficam fora dela.
 */
function buildMonthlyIncome(
  positions: ReturnType<AppDatabase["positions"]["list"]>,
  portfolios: ReturnType<typeof buildPortfolios>,
  cdi: PriceRecord | undefined,
  usdBrl: number
) {
  // Sem CDI ou com a última busca falhando, o front avisa explicitamente; enquanto houver
  // um valor anterior, ele continua sendo usado (e a data dele vai junto).
  const cdiAnnual = cdi && cdi.price > 0 ? cdi.price : null;
  const toBrl = (position: (typeof positions)[number]) =>
    position.currentValue * (position.currency === "USD" ? usdBrl : 1);
  const positionItems = positions
    .filter((position) => position.yieldType !== "none" && position.currentValue > 0)
    .map((position) => ({
      source: "position" as const,
      id: position.id,
      name: position.name,
      category: position.category,
      monthlyBrl: positionMonthlyIncome(
        toBrl(position),
        { type: position.yieldType, rate: position.yieldRate },
        cdiAnnual
      )
    }));
  const assetItems = (["crypto", "b3"] as const).flatMap((portfolio) =>
    portfolios[portfolio]
      .filter((asset) => asset.monthlyIncomeBrl > 0)
      .map((asset) => ({
        source: "asset" as const,
        portfolio,
        asset: asset.asset,
        name: asset.asset,
        category: portfolio,
        monthlyBrl: asset.monthlyIncomeBrl
      }))
  );
  const items = [...positionItems, ...assetItems];
  return {
    totalBrl: items.reduce((sum, item) => sum + item.monthlyBrl, 0),
    potentialBrl: positions.reduce(
      (sum, position) => sum + positionMonthlyIncome(toBrl(position), { type: "cdi", rate: 1 }, cdiAnnual),
      0
    ),
    cdiAnnual,
    cdiUnavailable: cdiAnnual === null || Boolean(cdi?.error),
    cdiReference: cdi?.marketTime ?? null,
    items
  };
}

/** Dia (AAAA-MM-DD) de `now` no fuso usado pelos snapshots. */
export function snapshotDate(timezone: string, now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(now);
}

// Grava (ou sobrescreve) o registro do dia: a última gravação do dia vira o fechamento.
// Carteira vazia não grava, senão um total zerado viraria a base da rentabilidade do ano.
export function createDailySnapshot(db: AppDatabase, date: string) {
  const dashboard = buildDashboard(db);
  if (dashboard.totalBrl <= 0) return null;
  const priceTimes = Object.fromEntries(
    dashboard.prices.map((price) => [price.symbol, price.fetchedAt])
  );
  db.snapshots.upsert({
    date,
    totalBrl: dashboard.totalBrl,
    payload: dashboard.categories,
    priceTimes
  });
  return dashboard.totalBrl;
}

// Variação do dia por ativo, como razão (0.012 = +1,2%) ou null quando indisponível.
// Calculada sempre aqui: preço atual vs. o "fechamento" do dia anterior gravado no
// baseline (prevPrice/prevDay). Não usamos percentual de provedor externo.
function dayChange(price?: PriceRecord): number | null {
  if (!price || price.error) return null;
  const today = price.fetchedAt.slice(0, 10);
  if (price.prevPrice && price.prevPrice > 0 && price.prevDay && price.prevDay < today) {
    return price.price / price.prevPrice - 1;
  }
  return null;
}

function priceStatus(fetchedAt?: string, error?: string | null) {
  if (!fetchedAt) return "unavailable";
  if (error) return "stale";
  const age = Date.now() - new Date(fetchedAt).getTime();
  return age > 60 * 60 * 1000 ? "stale" : "current";
}
