import { Download, History as HistoryIcon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { AreaTrend } from "../components/charts.js";
import { Button, Empty, MiniStat, Pagination, Panel, SectionHeading } from "../components/ui.js";
import { longDate, money, percent } from "../lib/format.js";
import { filterHistory } from "./Dashboard.js";
import type { Snapshot } from "../lib/types.js";

const PAGE_SIZE = 20;

const ranges = [
  { id: "ytd", label: "YTD" },
  { id: "3m", label: "90d" },
  { id: "6m", label: "6m" },
  { id: "1y", label: "1a" },
  { id: "all", label: "Tudo" }
] as const;

function exportHistory() {
  const link = document.createElement("a");
  link.href = "/api/export/history.csv";
  link.download = "historico-patrimonial.csv";
  document.body.appendChild(link);
  link.click();
  link.remove();
}

export function HistoryPage({ history }: { history: Snapshot[] }) {
  const [range, setRange] = useState<(typeof ranges)[number]["id"]>("all");

  const filtered = useMemo(() => filterHistory(history, range), [history, range]);

  const first = filtered[0];
  const last = filtered.at(-1);
  const periodChange = first && last && first.totalBrl > 0 ? last.totalBrl / first.totalBrl - 1 : 0;
  const records = useMemo(() => {
    const reversed = [...history].reverse();
    return reversed.map((item, index) => {
      const previous = reversed[index + 1];
      const change = previous && previous.totalBrl > 0 ? item.totalBrl / previous.totalBrl - 1 : 0;
      return { item, change };
    });
  }, [history]);

  const [page, setPage] = useState(1);
  useEffect(() => setPage(1), [history.length]);
  const pageCount = Math.max(1, Math.ceil(records.length / PAGE_SIZE));
  const currentPage = Math.min(Math.max(page, 1), pageCount);
  const pageRows = records.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  const peak = history.reduce((max, item) => Math.max(max, item.totalBrl), 0);

  return (
    <div className="history">
      <SectionHeading title="Histórico patrimonial" subtitle="Snapshots diários às 23:59">
        <Button
          variant="ghost"
          className="export-btn"
          icon={Download}
          onClick={exportHistory}
          disabled={!history.length}
        >
          Exportar CSV
        </Button>
      </SectionHeading>

      <div className="summary-row">
        <MiniStat label="Patrimônio atual" value={money(last?.totalBrl ?? 0)} />
        <MiniStat
          label="Variação no período"
          value={`${periodChange >= 0 ? "+" : ""}${percent(periodChange)}`}
          tone={periodChange >= 0 ? "positive-text" : "negative-text"}
        />
        <MiniStat label="Pico histórico" value={money(peak)} />
        <MiniStat label="Registros" value={String(history.length)} />
      </div>

      <Panel
        title="Evolução completa"
        subtitle={`${filtered.length} registros`}
        action={
          <div className="range-tabs">
            {ranges.map((item) => (
              <button key={item.id} className={item.id === range ? "active" : ""} onClick={() => setRange(item.id)}>
                {item.label}
              </button>
            ))}
          </div>
        }
      >
        {filtered.length ? (
          <AreaTrend data={filtered} height={360} tone="positive" />
        ) : (
          <Empty icon={HistoryIcon} text="Sem registros no período." />
        )}
      </Panel>

      <Panel title="Registros" subtitle="Mais recentes primeiro">
        {records.length ? (
          <>
            <div className="table-scroll compact">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Data</th>
                    <th className="right">Patrimônio</th>
                    <th className="right">Variação diária</th>
                  </tr>
                </thead>
                <tbody>
                  {pageRows.map(({ item, change }) => (
                    <tr key={item.date}>
                      <td>{longDate(item.date)}</td>
                      <td className="right num">
                        <strong>{money(item.totalBrl)}</strong>
                      </td>
                      <td className={`right num ${change >= 0 ? "positive-text" : "negative-text"}`}>
                        {change >= 0 ? "+" : ""}
                        {percent(change)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination
              page={currentPage}
              pageCount={pageCount}
              total={records.length}
              pageSize={PAGE_SIZE}
              onChange={setPage}
            />
          </>
        ) : (
          <Empty icon={HistoryIcon} text="Sem registros." />
        )}
      </Panel>
    </div>
  );
}
