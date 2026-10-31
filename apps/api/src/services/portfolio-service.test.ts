import { afterEach, describe, expect, it } from "vitest";
import { createDatabase, type AppDatabase } from "@projeto41/db";
import {
  adjustReturnBase,
  buildDashboard,
  clearReturnBase,
  createDailySnapshot,
  returnBase,
  setReturnBase,
  shiftReturnBase,
  snapshotDate
} from "./portfolio-service.js";

let db: AppDatabase | undefined;
afterEach(() => db?.close());

describe("buildDashboard", () => {
  it("consolidates crypto, B3 and manual positions in BRL", () => {
    db = createDatabase(":memory:");
    db.operations.create({
      portfolio: "crypto",
      type: "buy",
      asset: "BTC",
      date: "2026-01-01",
      quantity: 1,
      total: 50_000,
      currency: "USD"
    });
    db.prices.upsert({
      symbol: "BTC",
      price: 60_000,
      currency: "USD",
      provider: "test",
      marketTime: null,
      fetchedAt: "2026-06-09T00:00:00Z",
      error: null
    });
    db.prices.upsert({
      symbol: "USDBRL",
      price: 5,
      currency: "BRL",
      provider: "test",
      marketTime: null,
      fetchedAt: "2026-06-09T00:00:00Z",
      error: null
    });
    db.positions.upsert({
      category: "cash",
      name: "Conta",
      invested: 1000,
      currentValue: 1000,
      currency: "BRL"
    });

    const dashboard = buildDashboard(db);
    expect(dashboard.totalBrl).toBe(301_000);
    expect(dashboard.categories.crypto).toBe(300_000);
    expect(dashboard.categories.cash).toBe(1000);
  });

  it("calculates annual return from the first snapshot of the year", () => {
    db = createDatabase(":memory:");
    db.positions.upsert({
      category: "cash",
      name: "Conta",
      invested: 110,
      currentValue: 110,
      currency: "BRL"
    });
    db.snapshots.upsert({
      date: "2026-01-01",
      totalBrl: 100,
      payload: { cash: 100 }
    });
    db.snapshots.upsert({
      date: "2026-03-01",
      totalBrl: 108,
      payload: { cash: 108 }
    });
    db.contributions.create({
      date: "2026-02-01",
      amount: 20
    });

    const dashboard = buildDashboard(db, new Date("2026-06-14T12:00:00-03:00"));

    expect(dashboard.annualReturn).toBeCloseTo(-0.1);
  });
});

describe("return base and movements", () => {
  const now = new Date("2026-06-14T12:00:00-03:00");

  it("discounts withdrawals as well as contributions", () => {
    db = createDatabase(":memory:");
    db.snapshots.upsert({ date: "2026-01-10", totalBrl: 100_000, payload: {} });
    db.positions.upsert({ category: "reserve", name: "Reserva", currentValue: 88_700, currency: "BRL" });
    db.contributions.create({ date: "2026-02-05", kind: "contribution", amount: 5000 });
    db.contributions.create({ date: "2026-03-15", kind: "withdrawal", amount: 17_500 });

    const dashboard = buildDashboard(db, now);

    expect(dashboard.annualReturn).toBeCloseTo(0.012);
    expect(dashboard.annualContributions).toBe(5000);
    expect(dashboard.annualWithdrawals).toBe(17_500);
  });

  it("moves the automatic base along with a value adjustment", () => {
    db = createDatabase(":memory:");
    db.snapshots.upsert({ date: "2026-01-10", totalBrl: 100, payload: {} });
    db.positions.upsert({ category: "cash", name: "Conta", currentValue: 160, currency: "BRL" });

    // a conta tinha 110 (10% de rendimento); os 50 a mais são ajuste
    shiftReturnBase(db, 50, "2026-06-14", now);

    expect(returnBase(db, now)).toMatchObject({ totalBrl: 150, manual: false });
    expect(buildDashboard(db, now).annualReturn).toBeCloseTo(160 / 150 - 1);
  });

  it("does not shift the automatic base when its snapshot is today's (it will be rewritten)", () => {
    db = createDatabase(":memory:");
    db.snapshots.upsert({ date: "2026-06-14", totalBrl: 100, payload: {} });

    shiftReturnBase(db, 50, "2026-06-14", now);

    expect(returnBase(db, now)).toMatchObject({ totalBrl: 100 });
  });

  it("ignores movements already inside the automatic base (same day or earlier)", () => {
    db = createDatabase(":memory:");
    db.snapshots.upsert({ date: "2026-01-10", totalBrl: 100, payload: {} });
    db.positions.upsert({ category: "cash", name: "Conta", currentValue: 110, currency: "BRL" });
    db.contributions.create({ date: "2026-01-05", amount: 50 });
    db.contributions.create({ date: "2026-01-10", amount: 50 });

    expect(buildDashboard(db, now).annualReturn).toBeCloseTo(0.1);
  });

  it("uses the manual base and only the movements registered after it", () => {
    db = createDatabase(":memory:");
    db.snapshots.upsert({ date: "2026-01-01", totalBrl: 10, payload: {} });
    const conta = db.positions.upsert({ category: "cash", name: "Conta", currentValue: 1000, currency: "BRL" });
    db.contributions.create({ date: "2026-06-14", amount: 400, createdAt: "2026-06-14T10:00:00.000Z" });

    const base = setReturnBase(db, "2026-06-14", new Date("2026-06-14T12:00:00.000Z"));
    expect(base).toEqual({ date: "2026-06-14", at: "2026-06-14T12:00:00.000Z", totalBrl: 1000, manual: true });

    db.positions.upsert({ id: conta, category: "cash", name: "Conta", currentValue: 1300, currency: "BRL" });
    db.contributions.create({ date: "2026-06-14", amount: 200, createdAt: "2026-06-14T13:00:00.000Z" });

    // 1300 - 200 (só o aporte depois da base) = 1100 sobre 1000
    expect(buildDashboard(db, now).annualReturn).toBeCloseTo(0.1);
    expect(buildDashboard(db, now).returnBase).toMatchObject({ manual: true, totalBrl: 1000 });
  });

  it("falls back to the first snapshot when the manual base is from another year or cleared", () => {
    db = createDatabase(":memory:");
    db.snapshots.upsert({ date: "2026-01-02", totalBrl: 100, payload: {} });
    db.positions.upsert({ category: "cash", name: "Conta", currentValue: 100, currency: "BRL" });
    setReturnBase(db, "2025-12-20", new Date("2025-12-20T12:00:00.000Z"));
    expect(returnBase(db, now)).toMatchObject({ date: "2026-01-02", manual: false });

    setReturnBase(db, "2026-06-14", now);
    expect(returnBase(db, now)?.manual).toBe(true);
    clearReturnBase(db);
    expect(returnBase(db, now)?.manual).toBe(false);
  });

  it("refuses a base for an empty portfolio and corrects only a manual base", () => {
    db = createDatabase(":memory:");
    expect(setReturnBase(db, "2026-06-14", now)).toBeNull();
    expect(adjustReturnBase(db, 50, now)).toBe(false);

    db.positions.upsert({ category: "cash", name: "Conta", currentValue: 100, currency: "BRL" });
    setReturnBase(db, "2026-06-14", now);
    expect(adjustReturnBase(db, 50, now)).toBe(true);
    expect(returnBase(db, now)?.totalBrl).toBe(150);
  });
});

describe("custom categories", () => {
  it("counts positions in a custom category and lists its label for the dashboard", () => {
    db = createDatabase(":memory:");
    db.targets.create("custom_imoveis", "Imóveis");
    db.positions.upsert({ category: "cash", name: "Conta", invested: 0, currentValue: 1000, currency: "BRL" });
    db.positions.upsert({ category: "custom_imoveis", name: "Apto", invested: 0, currentValue: 9000, currency: "BRL" });

    const dashboard = buildDashboard(db);

    expect(dashboard.totalBrl).toBe(10_000);
    expect(dashboard.categories.custom_imoveis).toBe(9000);
    expect(dashboard.customCategories).toEqual([{ key: "custom_imoveis", label: "Imóveis" }]);
  });
});

describe("monthly income", () => {
  it("adds up the gross monthly income of positions, converting USD and using the stored CDI", () => {
    db = createDatabase(":memory:");
    db.prices.upsert({ symbol: "CDI", currency: "BRL", price: 0.1365, provider: "bcb", marketTime: null, fetchedAt: "2026-10-04T00:00:00Z", error: null });
    db.prices.upsert({ symbol: "USDBRL", currency: "BRL", price: 5, provider: "bcb", marketTime: null, fetchedAt: "2026-10-04T00:00:00Z", error: null });
    const conta = db.positions.upsert({ category: "cash", name: "Conta", invested: 0, currentValue: 10_000, currency: "BRL", yieldType: "cdi", yieldRate: 1 });
    db.positions.upsert({ category: "fixed_income", name: "CDB", invested: 0, currentValue: 1000, currency: "USD", yieldType: "fixed", yieldRate: 0.12 });
    db.positions.upsert({ category: "dollar", name: "Wise", invested: 0, currentValue: 500, currency: "USD", yieldType: "none", yieldRate: 0 });

    const { monthlyIncome } = buildDashboard(db);

    const cdb = 5000 * (1.12 ** (1 / 12) - 1);
    expect(monthlyIncome.cdiAnnual).toBe(0.1365);
    expect(monthlyIncome.totalBrl).toBeCloseTo(107.198 + cdb, 2);
    expect(
      monthlyIncome.items.find((item) => item.source === "position" && item.id === conta)?.monthlyBrl
    ).toBeCloseTo(107.198, 2);
    expect(monthlyIncome.items).toHaveLength(2);
    expect(monthlyIncome.cdiUnavailable).toBe(false);
  });

  it("adds staking (compounded, from USD) and dividend yield (monthly average) of held assets", () => {
    db = createDatabase(":memory:");
    db.prices.upsert({ symbol: "CDI", currency: "BRL", price: 0.1365, provider: "bcb", marketTime: null, fetchedAt: "2026-10-04T00:00:00Z", error: null });
    db.prices.upsert({ symbol: "USDBRL", currency: "BRL", price: 5, provider: "bcb", marketTime: null, fetchedAt: "2026-10-04T00:00:00Z", error: null });
    db.prices.upsert({ symbol: "SOL", currency: "USD", price: 200, provider: "test", marketTime: null, fetchedAt: "2026-10-04T00:00:00Z", error: null });
    db.prices.upsert({ symbol: "ITSA4", currency: "BRL", price: 12, provider: "test", marketTime: null, fetchedAt: "2026-10-04T00:00:00Z", error: null });
    db.operations.create({ portfolio: "crypto", type: "buy", asset: "SOL", date: "2026-01-01", quantity: 10, total: 1500, currency: "USD" });
    db.operations.create({ portfolio: "b3", type: "buy", asset: "ITSA4", date: "2026-01-01", quantity: 1000, total: 10_000, currency: "BRL" });
    db.operations.create({ portfolio: "b3", type: "buy", asset: "PETR4", date: "2026-01-01", quantity: 10, total: 400, currency: "BRL" });
    db.positions.upsert({ category: "cash", name: "Conta", invested: 0, currentValue: 10_000, currency: "BRL", yieldType: "cdi", yieldRate: 1 });
    db.assetYields.set("crypto", "SOL", { rate: 0.07, period: "year" });
    db.assetYields.set("b3", "ITSA4", { rate: 0.08, period: "year" });

    const { monthlyIncome, portfolios } = buildDashboard(db);

    // SOL: 10 × 200 USD × 5 = 10.000 BRL a 7% a.a. composto; ITSA4: 12.000 BRL × 8% ÷ 12 = 80
    const sol = 10_000 * (1.07 ** (1 / 12) - 1);
    expect(portfolios.crypto[0]).toMatchObject({ yield: { rate: 0.07, period: "year" } });
    expect(portfolios.crypto[0]?.monthlyIncomeBrl).toBeCloseTo(sol, 6);
    expect(portfolios.b3.find((asset) => asset.asset === "ITSA4")?.monthlyIncomeBrl).toBeCloseTo(80, 6);
    expect(portfolios.b3.find((asset) => asset.asset === "PETR4")).toMatchObject({ yield: null, monthlyIncomeBrl: 0 });
    expect(monthlyIncome.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ source: "asset", portfolio: "crypto", asset: "SOL", name: "SOL" }),
        expect.objectContaining({ source: "asset", portfolio: "b3", asset: "ITSA4", category: "b3" }),
        expect.objectContaining({ source: "position", name: "Conta" })
      ])
    );
    expect(monthlyIncome.items).toHaveLength(3);
    expect(monthlyIncome.totalBrl).toBeCloseTo(107.198 + sol + 80, 2);
    // a renda potencial (100% do CDI) continua só nas posições
    expect(monthlyIncome.potentialBrl).toBeCloseTo(107.198, 2);
  });

  it("ignores the yield of an asset that was sold off", () => {
    db = createDatabase(":memory:");
    db.prices.upsert({ symbol: "ITSA4", currency: "BRL", price: 12, provider: "test", marketTime: null, fetchedAt: "2026-10-04T00:00:00Z", error: null });
    db.operations.create({ portfolio: "b3", type: "buy", asset: "ITSA4", date: "2026-01-01", quantity: 100, total: 1000, currency: "BRL" });
    db.operations.create({ portfolio: "b3", type: "sell", asset: "ITSA4", date: "2026-02-01", quantity: 100, total: 1100, currency: "BRL" });
    db.assetYields.set("b3", "ITSA4", { rate: 0.08, period: "year" });

    expect(buildDashboard(db).monthlyIncome).toMatchObject({ totalBrl: 0, items: [] });
  });

  it("simulates every position (even the ones without yield) earning 100% of the CDI", () => {
    db = createDatabase(":memory:");
    db.prices.upsert({ symbol: "CDI", currency: "BRL", price: 0.1365, provider: "bcb", marketTime: null, fetchedAt: "2026-10-04T00:00:00Z", error: null });
    db.prices.upsert({ symbol: "USDBRL", currency: "BRL", price: 5, provider: "bcb", marketTime: null, fetchedAt: "2026-10-04T00:00:00Z", error: null });
    db.positions.upsert({ category: "cash", name: "Conta", invested: 0, currentValue: 10_000, currency: "BRL", yieldType: "cdi", yieldRate: 1.1 });
    db.positions.upsert({ category: "fixed_income", name: "CDB", invested: 0, currentValue: 1000, currency: "USD", yieldType: "fixed", yieldRate: 0.12 });
    db.positions.upsert({ category: "dollar", name: "Wise", invested: 0, currentValue: 500, currency: "USD", yieldType: "none", yieldRate: 0 });

    // 10.000 + 5.000 + 2.500 a 100% do CDI; 10.000 a 100% do CDI rende 107,198 no mês
    expect(buildDashboard(db).monthlyIncome.potentialBrl).toBeCloseTo(107.198 * 1.75, 2);
  });

  it("has no potential income without the CDI", () => {
    db = createDatabase(":memory:");
    db.positions.upsert({ category: "cash", name: "Conta", invested: 0, currentValue: 10_000, currency: "BRL", yieldType: "none", yieldRate: 0 });

    expect(buildDashboard(db).monthlyIncome.potentialBrl).toBe(0);
  });

  it("keeps using the last CDI but flags it when the latest fetch failed", () => {
    db = createDatabase(":memory:");
    db.prices.upsert({ symbol: "CDI", currency: "BRL", price: 0.1365, provider: "bcb", marketTime: "2026-09-17T03:00:00Z", fetchedAt: "2026-10-04T00:00:00Z", error: null });
    db.prices.markError("CDI", "BCB returned 503 for the Selic history", "2026-10-05T00:00:00Z");
    db.positions.upsert({ category: "cash", name: "Conta", invested: 0, currentValue: 10_000, currency: "BRL", yieldType: "cdi", yieldRate: 1 });

    const { monthlyIncome } = buildDashboard(db);

    expect(monthlyIncome).toMatchObject({ cdiAnnual: 0.1365, cdiUnavailable: true, cdiReference: "2026-09-17T03:00:00Z" });
    expect(monthlyIncome.totalBrl).toBeGreaterThan(0);
  });

  it("flags CDI positions that can't be priced without the CDI rate", () => {
    db = createDatabase(":memory:");
    db.positions.upsert({ category: "cash", name: "Conta", invested: 0, currentValue: 10_000, currency: "BRL", yieldType: "cdi", yieldRate: 1 });

    const { monthlyIncome } = buildDashboard(db);

    expect(monthlyIncome).toMatchObject({ totalBrl: 0, cdiAnnual: null, cdiUnavailable: true });
  });
});

describe("createDailySnapshot", () => {
  it("records the day and overwrites it on later runs", () => {
    db = createDatabase(":memory:");
    db.positions.upsert({ category: "cash", name: "Conta", invested: 100, currentValue: 100, currency: "BRL" });
    expect(createDailySnapshot(db, "2026-10-02")).toBe(100);

    db.positions.upsert({ category: "cash", name: "Corretora", invested: 50, currentValue: 50, currency: "BRL" });
    createDailySnapshot(db, "2026-10-02");

    expect(db.snapshots.list()).toMatchObject([{ date: "2026-10-02", totalBrl: 150, payload: { cash: 150 } }]);
  });

  it("skips an empty portfolio so a zero total never becomes the year's baseline", () => {
    db = createDatabase(":memory:");
    expect(createDailySnapshot(db, "2026-10-02")).toBeNull();
    expect(db.snapshots.list()).toEqual([]);
  });
});

describe("snapshotDate", () => {
  it("uses the calendar day of the configured timezone", () => {
    const lateNightInFortaleza = new Date("2026-10-03T01:30:00Z");
    expect(snapshotDate("America/Fortaleza", lateNightInFortaleza)).toBe("2026-10-02");
    expect(snapshotDate("UTC", lateNightInFortaleza)).toBe("2026-10-03");
  });
});
