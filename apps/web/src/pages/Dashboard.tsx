import { ArrowDownRight, ArrowRight, ArrowUpRight, CircleDollarSign, HandCoins, PiggyBank, Wallet } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { AreaTrend, Donut } from "../components/charts.js";
import { AnimatedNumber, Card, Delta, Kpi, Panel } from "../components/ui.js";
import { classValue, compareWithTargets, DRIFT_TOLERANCE, isOffTarget, oneDecimal, type DriftRow } from "../lib/allocation.js";
import { api } from "../lib/api.js";
import { dayMonth, fx, money, percent, signedPercent, usd } from "../lib/format.js";
import { useTheme } from "../lib/theme.js";
import type { AllocationTarget, Dashboard, Snapshot } from "../lib/types.js";

// Variação do saldo atual (ao vivo) em relação ao snapshot mais próximo de `days` atrás.
function changeSince(history: Snapshot[], current: number, days: number) {
  if (!history.length) return 0;
  const cutoff = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
  const past = [...history].reverse().find((item) => item.date <= cutoff) ?? history[0]!;
  return past.totalBrl > 0 ? current / past.totalBrl - 1 : 0;
}

const ranges = [
  { id: "ytd", label: "YTD" },
  { id: "3m", label: "90d", days: 90 },
  { id: "6m", label: "6m", days: 182 },
  { id: "1y", label: "1a", days: 365 },
  { id: "all", label: "Tudo" }
] as const;

type RangeId = (typeof ranges)[number]["id"];

export function filterHistory<T extends { date: string }>(history: T[], range: RangeId | string) {
  if (range === "all") return history;
  const now = new Date();
  const selectedRange = ranges.find((item) => item.id === range);
  const days = selectedRange && "days" in selectedRange ? selectedRange.days : 0;
  const cutoff =
    range === "ytd"
      ? new Date(now.getFullYear(), 0, 1)
      : new Date(now.getTime() - days * 86400000);
  const iso = cutoff.toISOString().slice(0, 10);
  return history.filter((item) => item.date >= iso);
}

// Renda mensal bruta das posições e dos ativos; o CDI usado (ou a falha ao buscá-lo) vai na
// legenda. Com dividendos, avisa que é média: os proventos caem em datas irregulares.
function incomeDetail(data: Dashboard) {
  const income = data.monthlyIncome;
  if (income?.cdiUnavailable) {
    return <span className="negative-text">Não foi possível recuperar os dados do CDI</span>;
  }
  if (!income || income.items.length === 0) return "bruta · defina o rendimento em Posições ou nas carteiras";
  const parts = ["bruta"];
  if (income.items.some((item) => item.source === "asset" && item.portfolio === "b3")) parts.push("média estimada");
  if (income.cdiAnnual !== null && income.items.some((item) => item.source === "position")) parts.push(`meta Selic ${percent(income.cdiAnnual)} a.a.`);
  return parts.join(" · ");
}

export function DashboardPage({ data, onOpenAllocation }: { data: Dashboard; onOpenAllocation: () => void }) {
  const [range, setRange] = useState<RangeId>("ytd");
  const [targets, setTargets] = useState<AllocationTarget[]>([]);

  useEffect(() => {
    // sem as metas, a legenda mostra só a alocação atual
    void api<AllocationTarget[]>("/allocation")
      .then((loaded) => setTargets(Array.isArray(loaded) ? loaded : []))
      .catch(() => setTargets([]));
  }, []);

  const history = useMemo(() => filterHistory(data.history, range), [data.history, range]);

  const distribution = useMemo(() => {
    return [
      { key: "bitcoin", label: "Bitcoin", value: classValue("bitcoin", data) },
      { key: "shitcoins", label: "Altcoins", value: classValue("shitcoins", data) },
      { key: "b3", label: "Bolsa B3", value: data.categories.b3 ?? 0 },
      { key: "dollar", label: "Dólar", value: data.categories.dollar ?? 0 },
      { key: "cash", label: "Caixa BR", value: data.categories.cash ?? 0 },
      { key: "fixed_income", label: "Renda fixa", value: data.categories.fixed_income ?? 0 },
      { key: "global", label: "Ações globais", value: data.categories.global ?? 0 },
      ...(data.customCategories ?? []).map(({ key, label }) => ({ key, label, value: data.categories[key] ?? 0 }))
    ]
      .filter((item) => item.value > 0)
      .sort((a, b) => b.value - a.value);
  }, [data]);

  const drift = useMemo(() => compareWithTargets(distribution, targets), [distribution, targets]);

  // "Hoje" = saldo atual vs. o último fechamento registrado em um dia anterior a hoje.
  const today = new Date().toISOString().slice(0, 10);
  const yesterday = [...data.history].reverse().find((item) => item.date < today);
  const dayChange = yesterday && yesterday.totalBrl > 0 ? data.totalBrl / yesterday.totalBrl - 1 : 0;
  const monthChange = changeSince(data.history, data.totalBrl, 30);
  const yearChange = changeSince(data.history, data.totalBrl, 365);
  const peak = data.history.reduce((max, item) => Math.max(max, item.totalBrl), data.totalBrl);

  return (
    <div className="dashboard stagger">
      <section className="hero-grid">
        <Card glow className="hero-card">
          <div className="hero-top">
            <span className="card-label">
              <Wallet size={16} /> Patrimônio total
            </span>
            <Delta value={dayChange} suffix="hoje" />
          </div>
          <strong className="hero-value">
            <AnimatedNumber value={data.totalBrl} format={money} />
          </strong>
          <div className="hero-meta">
            <span>{usd(data.totalUsd)}</span>
            <span className="dot-sep" />
            <span>USD/BRL {fx(data.usdBrl, 4)}</span>
          </div>
          <div className="hero-stats">
            <div className="hero-stat">
              <span>30 dias</span>
              <strong className={monthChange >= 0 ? "positive-text" : "negative-text"}>
                <AnimatedNumber value={monthChange} format={signedPercent} countUp={false} />
              </strong>
            </div>
            <div className="hero-stat">
              <span>12 meses</span>
              <strong className={yearChange >= 0 ? "positive-text" : "negative-text"}>
                <AnimatedNumber value={yearChange} format={signedPercent} countUp={false} />
              </strong>
            </div>
            <div className="hero-stat">
              <span>Pico histórico</span>
              <strong>
                <AnimatedNumber value={peak} format={money} />
              </strong>
            </div>
          </div>
        </Card>
        <div className="kpi-stack stagger">
          <Kpi
            icon={data.annualReturn >= 0 ? ArrowUpRight : ArrowDownRight}
            label="Rentabilidade no ano"
            value={<AnimatedNumber value={data.annualReturn} format={percent} />}
            tone={data.annualReturn >= 0 ? "positive" : "negative"}
            detail={
              data.returnBase
                ? `desde ${dayMonth(data.returnBase.date)} · sem aportes e resgates`
                : "sem aportes e resgates"
            }
          />
          <Kpi
            icon={CircleDollarSign}
            label="Aporte líquido no ano"
            value={<AnimatedNumber value={data.annualContributions - (data.annualWithdrawals ?? 0)} format={money} />}
            detail={
              data.annualWithdrawals
                ? `aportes ${money(data.annualContributions)} · resgates ${money(data.annualWithdrawals)}`
                : `${new Date().getFullYear()}`
            }
          />
          <Kpi
            icon={HandCoins}
            label="Renda mensal"
            value={<AnimatedNumber value={data.monthlyIncome?.totalBrl ?? 0} format={money} />}
            detail={incomeDetail(data)}
            right={
              (data.monthlyIncome?.potentialBrl ?? 0) > 0 && (
                <div
                  className="kpi-potential"
                  title="Quanto todas as posições renderiam por mês se estivessem a 100% do CDI"
                >
                  <span>Renda mensal potencial</span>
                  <strong>
                    <AnimatedNumber value={data.monthlyIncome?.potentialBrl ?? 0} format={money} />
                  </strong>
                  <small>a 100% do CDI</small>
                </div>
              )
            }
          />
          <Kpi
            icon={PiggyBank}
            label="Reserva de emergência"
            value={<AnimatedNumber value={data.reserveBrl} format={money} />}
            detail={`${percent(data.totalBrl ? data.reserveBrl / data.totalBrl : 0)} do patrimônio`}
          />
        </div>
      </section>

      <section className="dashboard-grid">
        <Panel
          className="chart-panel"
          title="Evolução patrimonial"
          subtitle={`${history.length} registros`}
          action={
            <div className="range-tabs">
              {ranges.map((item) => (
                <button
                  key={item.id}
                  className={item.id === range ? "active" : ""}
                  onClick={() => setRange(item.id)}
                >
                  {item.label}
                </button>
              ))}
            </div>
          }
        >
          {history.length ? (
            <div className="chart-fill">
              <AreaTrend data={history} height="100%" />
            </div>
          ) : (
            <p className="muted-note">Sem registros no período selecionado.</p>
          )}
        </Panel>

        <Panel
          className="distribution-panel"
          title="Distribuição"
          subtitle="Carteira por classe · sem reserva"
          action={
            <button type="button" className="drift-link" onClick={onOpenAllocation}>
              {drift.some((row) => row.target !== null) ? "Ver alocação" : "Definir alvo"} <ArrowRight size={14} />
            </button>
          }
        >
          <div className="distribution-body">
            <Donut data={distribution} labels={false} height={180} />
            <DriftLegend rows={drift} />
          </div>
        </Panel>
      </section>
    </div>
  );
}

// Pontos percentuais com uma casa: "+7,0 pp", "−0,5 pp".
const points = (value: number) => {
  const text = `${Math.abs(value * 100).toFixed(1).replace(".", ",")} pp`;
  if (Math.abs(value) < 0.0005) return text;
  return `${value > 0 ? "+" : "−"}${text}`;
};

// Legenda do donut: atual x alvo de cada classe e o maior desvio, para ver na home se precisa rebalancear.
function DriftLegend({ rows }: { rows: DriftRow[] }) {
  const { colors } = useTheme();
  if (!rows.length) return null;
  const hasTargets = rows.some((row) => row.target !== null);
  const off = rows.filter(isOffTarget);
  const worst = off.reduce<DriftRow | null>(
    (max, row) => (max === null || Math.abs(row.drift!) > Math.abs(max.drift!) ? row : max),
    null
  );

  return (
    <div className="drift">
      <div className={`drift-table${hasTargets ? "" : " no-target"}`} role="table" aria-label="Alocação atual x alvo">
        <div className="drift-row drift-head" role="row">
          <span role="columnheader">Classe</span>
          <span role="columnheader">Atual</span>
          {hasTargets && <span role="columnheader">Alvo</span>}
          {hasTargets && <span role="columnheader">Desvio</span>}
        </div>
        {rows.map((row, index) => (
          <div className="drift-row" role="row" key={row.key}>
            <span className="drift-name" role="cell">
              <i
                className={row.actual > 0 ? "" : "hollow"}
                style={row.actual > 0 ? { background: colors.series[index % colors.series.length] } : undefined}
              />
              {row.label}
            </span>
            <span role="cell">{oneDecimal(row.actual)}</span>
            {hasTargets && <span role="cell">{oneDecimal(row.target ?? 0)}</span>}
            {hasTargets && (
              <span role="cell" className={`drift-delta ${isOffTarget(row) ? (row.drift! > 0 ? "over" : "under") : "ok"}`}>
                {points(row.drift ?? 0)}
              </span>
            )}
          </div>
        ))}
      </div>
      <p className="drift-foot">
        {!hasTargets
            ? "Defina a alocação alvo para comparar"
            : worst
              ? (
                  <>
                    Maior desvio: <b>{worst.label} {points(worst.drift!)}</b> · {off.length} fora da meta
                  </>
                )
              : `Tudo dentro da meta (±${points(DRIFT_TOLERANCE).replace("+", "")})`}
      </p>
    </div>
  );
}
