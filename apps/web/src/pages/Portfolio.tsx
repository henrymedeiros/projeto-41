import { ArrowDown, ArrowUp, ChevronDown, ChevronUp, Coins, Download, Pencil, Plus, Save, Sparkles, Trash2, Upload } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import { B3AssetSearch } from "../components/B3AssetSearch.js";
import { CryptoAssetSearch } from "../components/CryptoAssetSearch.js";
import { DateField } from "../components/datepicker.js";
import { Drawer, useConfirm } from "../components/dialog.js";
import { Select } from "../components/select.js";
import {
  AssetIcon,
  Button,
  Empty,
  Field,
  IconButton,
  MiniStat,
  MoneyInput,
  NumberInput,
  Panel,
  SearchInput,
  SectionHeading,
  Segmented,
  Tag
} from "../components/ui.js";
import { api } from "../lib/api.js";
import { currency as fmtCurrency, currencyRaw, decimal, longDate, money, percent } from "../lib/format.js";
import { portfolioIconUrl } from "../lib/icons.js";
import { useToast } from "../lib/toast.js";
import type { Asset, AssetYield, CryptoSearchResult, ManualPosition, Operation, ReturnBase } from "../lib/types.js";

type SortKey = "asset" | "quantity" | "averagePrice" | "price" | "marketValueBrl" | "monthlyIncomeBrl" | "totalReturn";

const rateNumber = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 });

export function PortfolioPage({
  title,
  subtitle,
  portfolio,
  assets,
  investableTotal,
  usdBrl = 0,
  returnBase = null,
  askReasons = true,
  onChanged
}: {
  title: string;
  subtitle: string;
  portfolio: "crypto" | "b3";
  assets: Asset[];
  investableTotal: number;
  usdBrl?: number;
  returnBase?: ReturnBase | null;
  /** false = modo simples: a operação não pergunta de onde veio o dinheiro */
  askReasons?: boolean;
  onChanged: () => Promise<void>;
}) {
  const toast = useToast();
  const confirm = useConfirm();
  const isCrypto = portfolio === "crypto";
  const code = isCrypto ? "USD" : "BRL";

  const [operations, setOperations] = useState<Operation[]>([]);
  const [drawer, setDrawer] = useState(false);
  const [editing, setEditing] = useState<Operation | null>(null);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "marketValueBrl", dir: -1 });
  const importInput = useRef<HTMLInputElement>(null);

  const load = useCallback(
    () => api<Operation[]>(`/operations?portfolio=${portfolio}`).then(setOperations),
    [portfolio]
  );
  useEffect(() => void load(), [load]);

  const held = assets.filter((asset) => asset.quantity > 1e-9);
  const totalBalance = held.reduce((sum, asset) => sum + asset.marketValueBrl, 0);
  const totalInvested = held.reduce((sum, asset) => sum + asset.invested * (isCrypto ? 0 : 1), 0);
  const totalSold = assets.reduce((sum, asset) => sum + asset.soldValue, 0);
  const totalDividends = assets.reduce((sum, asset) => sum + asset.dividends, 0);
  const totalIncome = held.reduce((sum, asset) => sum + asset.monthlyIncomeBrl, 0);

  const visible = useMemo(() => {
    const term = search.trim().toUpperCase();
    const filtered = held.filter((asset) => !term || asset.asset.includes(term));
    return [...filtered].sort((a, b) => {
      const av = a[sort.key];
      const bv = b[sort.key];
      if (typeof av === "string" && typeof bv === "string") return av.localeCompare(bv) * sort.dir;
      return ((av as number) - (bv as number)) * sort.dir;
    });
  }, [held, search, sort]);

  function toggleSort(key: SortKey) {
    setSort((current) =>
      current.key === key ? { key, dir: (current.dir * -1) as 1 | -1 } : { key, dir: key === "asset" ? 1 : -1 }
    );
  }

  async function removeOperation(operation: Operation) {
    const ok = await confirm({
      title: "Excluir operação",
      message: `Remover ${operation.type === "buy" ? "compra" : "venda"} de ${operation.asset}? As posições serão recalculadas.`,
      tone: "danger",
      confirmLabel: "Excluir"
    });
    if (!ok) return;
    await api(`/operations/${operation.id}`, { method: "DELETE" });
    await Promise.all([load(), onChanged()]);
    toast.notify("Operação excluída");
  }

  function exportOperations() {
    const link = document.createElement("a");
    link.href = "/api/export/operations.csv";
    link.download = "operacoes-cripto.csv";
    document.body.appendChild(link);
    link.click();
    link.remove();
  }

  async function importOperations(event: FormEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    const loadingId = toast.notify("Importando CSV…", "loading");
    try {
      const text = await file.text();
      const { imported } = await api<{ imported: number }>("/import/operations.csv", {
        method: "POST",
        headers: { "Content-Type": "text/csv" },
        body: text
      });
      await Promise.all([load(), onChanged()]);
      toast.dismiss(loadingId);
      toast.notify(`${imported} ${imported === 1 ? "operação importada" : "operações importadas"}`);
    } catch (error) {
      toast.dismiss(loadingId);
      toast.notify(error instanceof Error ? error.message : "Falha ao importar CSV", "error");
    }
  }

  async function clearOperations() {
    const ok = await confirm({
      title: "Remover todas as operações",
      message: `Isto apaga TODAS as ${operations.length} operações desta carteira. As posições serão zeradas. Não pode ser desfeito.`,
      tone: "danger",
      confirmLabel: "Remover tudo"
    });
    if (!ok) return;
    const { removed } = await api<{ removed: number }>(`/operations?portfolio=${portfolio}`, {
      method: "DELETE"
    });
    await Promise.all([load(), onChanged()]);
    toast.notify(`${removed} ${removed === 1 ? "operação removida" : "operações removidas"}`);
  }

  async function saveDividend(asset: string, amount: number) {
    await api(`/dividends/${asset}`, { method: "PUT", body: JSON.stringify({ amount }) });
    await onChanged();
    toast.notify("Dividendos atualizados");
  }

  async function saveYield(asset: string, assetYield: AssetYield) {
    try {
      await api(`/asset-yields/${portfolio}/${asset}`, { method: "PUT", body: JSON.stringify(assetYield) });
      await onChanged();
      toast.notify(assetYield.rate > 0 ? "Rendimento atualizado" : "Rendimento removido");
    } catch (error) {
      toast.notify(error instanceof Error ? error.message : "Falha ao salvar o rendimento", "error");
    }
  }

  return (
    <div className="portfolio">
      <SectionHeading title={title} subtitle={subtitle}>
        {isCrypto && (
          <>
            <input
              ref={importInput}
              type="file"
              accept=".csv,text/csv"
              hidden
              onInput={importOperations}
            />
            <Button
              variant="ghost"
              className="export-btn"
              icon={Upload}
              onClick={() => importInput.current?.click()}
            >
              Importar CSV
            </Button>
            <Button variant="ghost" className="export-btn" icon={Download} onClick={exportOperations}>
              Exportar CSV
            </Button>
          </>
        )}
        <Button
          variant="danger"
          icon={Trash2}
          disabled={operations.length === 0}
          onClick={clearOperations}
        >
          Limpar tudo
        </Button>
        <Button icon={Plus} onClick={() => { setEditing(null); setDrawer(true); }}>
          Nova operação
        </Button>
      </SectionHeading>

      <div className="summary-row stagger">
        <MiniStat label="Saldo atual" value={money(totalBalance)} />
        <MiniStat label="Ativos" value={String(held.length)} />
        {isCrypto ? (
          <MiniStat label="Valor vendido" value={fmtCurrency(totalSold, code)} />
        ) : (
          <MiniStat label="Investido" value={money(totalInvested)} />
        )}
        <MiniStat
          label={isCrypto ? "Operações" : "Dividendos"}
          value={isCrypto ? String(operations.length) : money(totalDividends)}
        />
        <MiniStat
          label={isCrypto ? "Renda mensal (staking)" : "Renda mensal (média)"}
          value={money(totalIncome)}
          tone={totalIncome > 0 ? "positive-text" : ""}
        />
      </div>

      <Panel
        title="Posições"
        subtitle="Calculadas automaticamente pelas operações"
        action={<SearchInput value={search} onChange={setSearch} placeholder="Filtrar ativo" />}
      >
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <SortableTh label="Ativo" k="asset" sort={sort} onSort={toggleSort} />
                <SortableTh label="Quantidade" k="quantity" sort={sort} onSort={toggleSort} align="right" />
                <SortableTh label="Preço médio" k="averagePrice" sort={sort} onSort={toggleSort} align="right" />
                <SortableTh label="Preço atual" k="price" sort={sort} onSort={toggleSort} align="right" />
                <SortableTh label="Saldo" k="marketValueBrl" sort={sort} onSort={toggleSort} align="right" />
                {!isCrypto && <th className="right">Dividendos</th>}
                <SortableTh
                  label={isCrypto ? "Staking" : "Dividend yield"}
                  k="monthlyIncomeBrl"
                  sort={sort}
                  onSort={toggleSort}
                  align="right"
                />
                <SortableTh label="Retorno" k="totalReturn" sort={sort} onSort={toggleSort} align="right" />
                <th className="right">% carteira</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((asset) => (
                <tr key={asset.asset}>
                  <td>
                    <div className="asset-name">
                      <AssetIcon src={portfolioIconUrl(portfolio, asset.asset)} label={asset.asset} />
                      <strong>{asset.asset}</strong>
                    </div>
                  </td>
                  <td className="right num">{decimal(asset.quantity, 8)}</td>
                  <td className="right num">{currencyRaw(asset.averagePrice, code)}</td>
                  <td className="right num">{currencyRaw(asset.price, asset.priceCurrency)}</td>
                  <td className="right num">
                    <strong>{money(asset.marketValueBrl)}</strong>
                  </td>
                  {!isCrypto && (
                    <td className="right">
                      <InlineMoney value={asset.dividends} onSave={(value) => saveDividend(asset.asset, value)} />
                    </td>
                  )}
                  <td className="right">
                    <InlineYield
                      value={asset.yield}
                      monthlyBrl={asset.monthlyIncomeBrl}
                      label={`${isCrypto ? "APY do staking" : "Dividend yield"} de ${asset.asset}`}
                      hint={
                        isCrypto
                          ? "APY do staking: renda estimada sobre o saldo atual"
                          : "Dividend yield (proventos de 12 meses ÷ preço). Média mensal: os proventos caem em datas irregulares"
                      }
                      onSave={(value) => saveYield(asset.asset, value)}
                    />
                  </td>
                  <td className="right">
                    <ReturnPill value={asset.totalReturn} />
                  </td>
                  <td className="right num">
                    {percent(investableTotal > 0 ? asset.marketValueBrl / investableTotal : 0)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!visible.length && <Empty icon={Coins} text="Nenhuma posição encontrada." />}
        </div>
      </Panel>

      <Panel title="Operações" subtitle={`${operations.length} registros`}>
        <div className="table-scroll compact">
          <table className="data-table">
            <thead>
              <tr>
                <th>Data</th>
                <th>Tipo</th>
                <th>Ativo</th>
                <th className="right">Quantidade</th>
                <th className="right">Valor</th>
                <th className="right">Ações</th>
              </tr>
            </thead>
            <tbody>
              {operations.map((operation) => (
                <tr key={operation.id}>
                  <td>{longDate(operation.date)}</td>
                  <td>
                    <Tag tone={operation.type}>{operation.type === "buy" ? "Compra" : "Venda"}</Tag>
                  </td>
                  <td>
                    <div className="asset-name">
                      <AssetIcon src={portfolioIconUrl(portfolio, operation.asset)} label={operation.asset} />
                      <strong>{operation.asset}</strong>
                    </div>
                  </td>
                  <td className="right num">{decimal(operation.quantity, 8)}</td>
                  <td className="right num">{fmtCurrency(operation.total, operation.currency)}</td>
                  <td className="right">
                    <div className="row-actions">
                      <IconButton
                        icon={Pencil}
                        label="Editar"
                        onClick={() => { setEditing(operation); setDrawer(true); }}
                      />
                      <IconButton icon={Trash2} label="Excluir" tone="danger" onClick={() => removeOperation(operation)} />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!operations.length && <Empty icon={Coins} text="Nenhuma operação cadastrada ainda." />}
        </div>
      </Panel>

      {drawer && (
        <OperationDrawer
          portfolio={portfolio}
          initial={editing}
          usdBrl={usdBrl}
          returnBase={returnBase}
          askReasons={askReasons}
          onClose={() => { setDrawer(false); setEditing(null); }}
          onSaved={async () => {
            setDrawer(false);
            setEditing(null);
            await Promise.all([load(), onChanged()]);
            toast.notify(editing ? "Operação atualizada" : "Operação registrada");
          }}
        />
      )}
    </div>
  );
}

function OperationDrawer({
  portfolio,
  initial,
  usdBrl,
  returnBase,
  askReasons,
  onClose,
  onSaved
}: {
  portfolio: "crypto" | "b3";
  initial: Operation | null;
  usdBrl: number;
  returnBase: ReturnBase | null;
  askReasons: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const isCrypto = portfolio === "crypto";
  // Cripto é sempre armazenado em USD; entryCurrency é só a moeda de digitação.
  const storedCode = isCrypto ? "USD" : "BRL";
  const initialQty = initial?.quantity ?? 0;
  const initialTotal = initial?.total ?? 0;

  const [type, setType] = useState<"buy" | "sell">(initial?.type ?? "buy");
  const [asset, setAsset] = useState(initial?.asset ?? "");
  const [slug, setSlug] = useState("");
  const [assetName, setAssetName] = useState(initial?.asset ?? "");
  const [date, setDate] = useState(initial && initial.date !== "1900-01-01" ? initial.date : new Date().toISOString().slice(0, 10));
  const [entryCurrency, setEntryCurrency] = useState<"USD" | "BRL">("USD");
  const [useFee, setUseFee] = useState(false);
  const canUseBrl = isCrypto && usdBrl > 0;
  const code = isCrypto ? entryCurrency : "BRL";

  // Quantidade × Preço = Total. O usuário preenche dois campos quaisquer e o
  // terceiro é resolvido sozinho. `recent` guarda a ordem de edição: o último
  // item é o campo atualmente calculado (o "stale").
  const [fields, setFields] = useState<Record<TradeField, string>>(() => ({
    qty: initialQty ? String(initialQty) : "",
    unit: initialQty > 0 ? String(round(initialTotal / initialQty)) : "",
    total: initialTotal ? String(initialTotal) : ""
  }));
  const [recent, setRecent] = useState<TradeField[]>(
    initial || isCrypto ? ["qty", "total", "unit"] : ["qty", "unit", "total"]
  );
  const solved = recent[2] as TradeField;
  const [saving, setSaving] = useState(false);
  const [quoting, setQuoting] = useState(false);
  // De onde veio o dinheiro da compra (ou para onde foi o da venda): "external", "swap" ou
  // "position:<id>". Só numa operação nova a partir da base da rentabilidade: as anteriores
  // já estão no patrimônio da base.
  const [funding, setFunding] = useState("");
  const [positions, setPositions] = useState<ManualPosition[]>([]);
  const asksFunding = askReasons && !initial && returnBase !== null && date >= returnBase.date;
  useEffect(() => {
    if (asksFunding) void api<ManualPosition[]>("/positions").then(setPositions);
  }, [asksFunding]);

  function editField(field: TradeField, raw: string) {
    const next = { ...fields, [field]: raw };
    const order: TradeField[] = [field, ...recent.filter((f) => f !== field)];
    const target = order[2] as TradeField;
    next[target] = solveTrade(target, next);
    setFields(next);
    setRecent(order);
  }

  // Clique no "auto" do preço (cripto): preenche com a cotação de hoje na CoinGecko.
  async function fillTodayPrice() {
    if (!asset) {
      toast.notify("Selecione um ativo na busca", "error");
      return;
    }
    setQuoting(true);
    try {
      const params = new URLSearchParams({ symbol: asset, ...(slug ? { slug } : {}) });
      const { price } = await api<{ price: number }>(`/crypto/quote?${params}`);
      editField("unit", String(round(entryCurrency === "BRL" ? price * usdBrl : price)));
    } catch (error) {
      toast.notify(error instanceof Error ? error.message : "Falha ao buscar a cotação", "error");
    } finally {
      setQuoting(false);
    }
  }

  // Troca a moeda de digitação convertendo preço e total (a quantidade não muda).
  function changeCurrency(next: "USD" | "BRL") {
    if (next === entryCurrency) return;
    if (next === "BRL" && !canUseBrl) return;
    const factor = next === "BRL" ? usdBrl : 1 / usdBrl;
    setFields((f) => ({
      qty: f.qty,
      unit: f.unit !== "" ? String(round(Number(f.unit) * factor)) : "",
      total: f.total !== "" ? String(round(Number(f.total) * factor)) : ""
    }));
    setEntryCurrency(next);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    let quantity = Number(fields.qty);
    let total = Number(fields.total);
    if (!asset.trim()) {
      toast.notify(isCrypto ? "Selecione um ativo na busca" : "Preencha o ativo", "error");
      return;
    }
    if (!(quantity > 0) || !Number.isFinite(total) || total < 0) {
      toast.notify("Preencha ao menos dois dos três valores", "error");
      return;
    }
    if (asksFunding && !funding) {
      toast.notify(type === "buy" ? "Diga de onde veio o dinheiro" : "Diga para onde foi o dinheiro", "error");
      return;
    }
    // Operação digitada em BRL é convertida para USD antes de gravar.
    if (isCrypto && entryCurrency === "BRL") {
      if (!(usdBrl > 0)) {
        toast.notify("Cotação USD/BRL indisponível para converter", "error");
        return;
      }
      total = round(total / usdBrl);
    }
    // Taxa Binance (0,1%): na compra reduz a quantidade recebida; na venda
    // reduz o valor recebido. O que foi pago/vendido permanece igual.
    if (isCrypto && useFee) {
      if (type === "buy") quantity = round(quantity * (1 - BINANCE_FEE));
      else total = round(total * (1 - BINANCE_FEE));
    }
    setSaving(true);
    try {
      const payload = {
        portfolio,
        type,
        asset: asset.trim().toUpperCase(),
        date,
        quantity,
        total,
        currency: storedCode,
        notes: initial?.notes ?? "",
        ...(isCrypto && slug ? { slug, name: assetName } : {}),
        ...(asksFunding ? { funding: fundingPayload(funding) } : {})
      };
      await api(initial ? `/operations/${initial.id}` : "/operations", {
        method: initial ? "PUT" : "POST",
        body: JSON.stringify(payload)
      });
      onSaved();
    } catch (error) {
      toast.notify(error instanceof Error ? error.message : "Falha ao salvar", "error");
    } finally {
      setSaving(false);
    }
  }

  const feeOn = isCrypto && useFee;
  const grossQty = Number(fields.qty) || 0;
  const grossTotal = Number(fields.total) || 0;
  const netQty = feeOn && type === "buy" ? round(grossQty * (1 - BINANCE_FEE)) : grossQty;
  const netTotal = feeOn && type === "sell" ? round(grossTotal * (1 - BINANCE_FEE)) : grossTotal;
  const feeQty = grossQty - netQty;
  const feeTotal = grossTotal - netTotal;

  return (
    <Drawer
      title={initial ? "Editar operação" : "Nova operação"}
      subtitle={isCrypto ? "Carteira cripto · valores em USD" : "Bolsa B3 · valores em BRL"}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button icon={Save} type="submit" form="operation-form" disabled={saving}>
            {saving ? "Salvando…" : "Salvar operação"}
          </Button>
        </>
      }
    >
      <form id="operation-form" className="stack" onSubmit={submit}>
        <Field label="Tipo">
          <Segmented
            value={type}
            onChange={setType}
            options={[
              { value: "buy", label: "Compra", tone: "buy" },
              { value: "sell", label: "Venda", tone: "sell" }
            ]}
          />
        </Field>
        <Field
          label="Ativo"
          hint={isCrypto ? "Busca na CoinGecko por símbolo ou nome." : "Busca na B3 por ticker ou empresa."}
        >
          {isCrypto ? (
            <CryptoAssetSearch
              selected={asset ? { symbol: asset, name: assetName || asset } : null}
              onSelect={(result: CryptoSearchResult) => {
                setAsset(result.symbol);
                setSlug(result.id);
                setAssetName(result.name);
              }}
              onClear={() => {
                setAsset("");
                setSlug("");
                setAssetName("");
              }}
              autoFocus
            />
          ) : (
            <B3AssetSearch
              selected={asset ? { symbol: asset, name: assetName || asset } : null}
              onSelect={(result) => {
                setAsset(result.symbol);
                setAssetName(result.name);
                if (result.price > 0) editField("unit", String(result.price));
              }}
              onClear={() => {
                setAsset("");
                setAssetName("");
              }}
              autoFocus
            />
          )}
        </Field>
        <Field label="Data">
          <DateField value={date} onChange={setDate} />
        </Field>
        {isCrypto && (
          <div className="eq-currency" role="group" aria-label="Moeda da operação">
            <button
              type="button"
              className={entryCurrency === "USD" ? "active" : ""}
              onClick={() => changeCurrency("USD")}
            >
              USD
            </button>
            <button
              type="button"
              className={entryCurrency === "BRL" ? "active" : ""}
              disabled={!canUseBrl}
              title={canUseBrl ? undefined : "Cotação USD/BRL indisponível"}
              onClick={() => changeCurrency("BRL")}
            >
              BRL
            </button>
          </div>
        )}
        <div className="trade-eq" role="group" aria-label="Quantidade, preço e total">
          <EqTerm
            label="Quantidade"
            value={fields.qty}
            solved={solved === "qty"}
            step={isCrypto ? "0.001" : "1"}
            onChange={(value) => editField("qty", value)}
          />
          <span className="trade-op" aria-hidden>×</span>
          <EqTerm
            label="Preço"
            code={code}
            value={fields.unit}
            solved={solved === "unit"}
            step="0.01"
            decimals={isCrypto ? 8 : 2}
            onChange={(value) => editField("unit", value)}
            onAuto={isCrypto ? fillTodayPrice : undefined}
            autoBusy={quoting}
          />
          <span className="trade-op" aria-hidden>=</span>
          <EqTerm
            label="Total"
            code={code}
            value={fields.total}
            solved={solved === "total"}
            step="0.01"
            decimals={2}
            onChange={(value) => editField("total", value)}
          />
        </div>
        {isCrypto && (
          <label className="fee-toggle">
            <input type="checkbox" checked={useFee} onChange={(event) => setUseFee(event.target.checked)} />
            <span>Descontar taxa Binance (0,1%)</span>
          </label>
        )}
        {asksFunding && (
          <Field
            label={type === "buy" ? "De onde veio o dinheiro" : "Para onde foi o dinheiro"}
            hint={fundingHint(type, funding, positions)}
          >
            <Select
              value={funding}
              onChange={setFunding}
              options={[
                { value: "external", label: type === "buy" ? "Dinheiro novo (aporte)" : "Saiu da carteira (resgate)" },
                ...positions.map((position) => ({
                  value: `position:${position.id}`,
                  label: `${position.name} · ${fmtCurrency(position.currentValue, position.currency)}`,
                  group: type === "buy" ? "Saiu de uma posição" : "Foi para uma posição"
                })),
                { value: "swap", label: type === "buy" ? "Venda de outro ativo (troca)" : "Compra de outro ativo (troca)" }
              ]}
            />
          </Field>
        )}
        <div className="op-preview">
          <div>
            <span>{type === "buy" ? "Você recebe" : "Você vende"}</span>
            <strong>{decimal(netQty, 8)} {asset || "—"}</strong>
            {feeOn && type === "buy" && feeQty > 0 && (
              <small className="op-fee">taxa −{decimal(feeQty, 8)} {asset || ""}</small>
            )}
          </div>
          <div className="right">
            <span>{type === "buy" ? "Você paga" : "Você recebe"}</span>
            <strong>{fmtCurrency(netTotal, code)}</strong>
            {feeOn && type === "sell" && feeTotal > 0 && (
              <small className="op-fee">taxa −{fmtCurrency(feeTotal, code)}</small>
            )}
          </div>
        </div>
      </form>
    </Drawer>
  );
}

function fundingPayload(value: string) {
  if (value.startsWith("position:")) return { kind: "position", positionId: Number(value.slice("position:".length)) };
  return { kind: value };
}

function fundingHint(type: "buy" | "sell", value: string, positions: ManualPosition[]) {
  if (value === "external") {
    return type === "buy" ? "Vira um aporte: não conta na rentabilidade." : "Vira um resgate: não conta na rentabilidade.";
  }
  if (value === "swap") return "Nada é registrado: o dinheiro só trocou de ativo.";
  const position = positions.find((item) => `position:${item.id}` === value);
  if (position) {
    const title = position.name;
    return type === "buy" ? `O valor sai do saldo de ${title}.` : `O valor entra no saldo de ${title}.`;
  }
  return "Assim a rentabilidade não conta dinheiro novo como ganho.";
}

type TradeField = "qty" | "unit" | "total";

// Resolve o campo "alvo" a partir dos outros dois (qty × unit = total).
// Retorna "" quando os dois insumos ainda não estão completos.
function solveTrade(target: TradeField, f: Record<TradeField, string>): string {
  const q = Number(f.qty);
  const u = Number(f.unit);
  const t = Number(f.total);
  if (target === "qty") return f.unit !== "" && u > 0 && f.total !== "" ? String(round(t / u)) : "";
  if (target === "unit") return f.qty !== "" && q > 0 && f.total !== "" ? String(round(t / q)) : "";
  return f.qty !== "" && f.unit !== "" && q > 0 ? String(round(q * u)) : "";
}

function EqTerm({
  label,
  code,
  value,
  solved,
  step = "any",
  decimals,
  onChange,
  onAuto,
  autoBusy = false
}: {
  label: string;
  code?: string;
  value: string;
  solved: boolean;
  step?: string;
  /** Casas decimais de um campo em dinheiro (com máscara); sem ele, é um número comum. */
  decimals?: number;
  onChange: (value: string) => void;
  onAuto?: () => void;
  autoBusy?: boolean;
}) {
  // htmlFor explícito: sem ele o label se associaria ao botão "auto" (o primeiro controle
  // dentro dele), e clicar no nome do campo buscaria a cotação.
  const inputId = useId();
  function bump(direction: 1 | -1) {
    const delta = Number(step) || 0;
    const next = Math.max(0, round((Number(value) || 0) + direction * delta));
    onChange(String(next));
  }
  return (
    <label className={`eq-term ${solved ? "solved" : ""}`} htmlFor={inputId}>
      <span className="eq-label">
        <span className="eq-name">{label}</span>
        {solved && onAuto ? (
          <button
            type="button"
            className="eq-auto eq-auto-action"
            title="Preencher com o preço de hoje"
            disabled={autoBusy}
            onClick={(event) => {
              event.preventDefault();
              onAuto();
            }}
          >
            <Sparkles size={11} /> {autoBusy ? "…" : "auto"}
          </button>
        ) : solved ? (
          <span className="eq-auto">
            <Sparkles size={11} /> auto
          </span>
        ) : (
          code && <span className="eq-unit">{code}</span>
        )}
      </span>
      <div className="eq-input">
        {decimals === undefined ? (
          <NumberInput
            id={inputId}
            value={value}
            min="0"
            step={step}
            placeholder="0"
            onChange={(event) => onChange(event.target.value)}
          />
        ) : (
          <MoneyInput id={inputId} value={value} decimals={decimals} placeholder="0" onValueChange={onChange} />
        )}
        <span className="eq-step">
          <button type="button" tabIndex={-1} aria-label="Aumentar" onClick={() => bump(1)}>
            <ChevronUp size={12} />
          </button>
          <button type="button" tabIndex={-1} aria-label="Diminuir" onClick={() => bump(-1)}>
            <ChevronDown size={12} />
          </button>
        </span>
      </div>
    </label>
  );
}

function SortableTh({
  label,
  k,
  sort,
  onSort,
  align = "left"
}: {
  label: string;
  k: SortKey;
  sort: { key: SortKey; dir: 1 | -1 };
  onSort: (key: SortKey) => void;
  align?: "left" | "right";
}) {
  const active = sort.key === k;
  return (
    <th className={align === "right" ? "right" : ""}>
      <button className={`th-sort ${active ? "active" : ""}`} onClick={() => onSort(k)}>
        {label}
        {active && (sort.dir === 1 ? <ArrowUp size={12} /> : <ArrowDown size={12} />)}
      </button>
    </th>
  );
}

function ReturnPill({ value }: { value: number }) {
  return (
    <span className={`return-pill ${value >= 0 ? "up" : "down"}`}>
      {value >= 0 ? "+" : ""}
      {percent(value)}
    </span>
  );
}

function InlineMoney({ value, onSave }: { value: number; onSave: (value: number) => void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  if (editing) {
    return (
      <MoneyInput
        className="inline-input"
        autoFocus
        value={draft}
        onValueChange={setDraft}
        onBlur={() => {
          setEditing(false);
          if (Number(draft) !== value) onSave(Number(draft));
        }}
      />
    );
  }
  return (
    <button className="inline-value" onClick={() => setEditing(true)}>
      {money(value)}
    </button>
  );
}

/** Taxa do ativo editada na linha: % digitado e o período (a.a. / a.m.); vazio ou 0 remove. */
function InlineYield({
  value,
  monthlyBrl,
  label,
  hint,
  onSave
}: {
  value: AssetYield | null;
  monthlyBrl: number;
  label: string;
  hint: string;
  onSave: (value: AssetYield) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [period, setPeriod] = useState<AssetYield["period"]>("year");
  // Enter/Esc fecham o editor e o blur que vem depois não pode salvar de novo
  const closed = useRef(false);

  function open() {
    closed.current = false;
    setDraft(value ? rateNumber.format(value.rate * 100) : "");
    setPeriod(value?.period ?? "year");
    setEditing(true);
  }

  function close(save: boolean) {
    if (closed.current) return;
    closed.current = true;
    setEditing(false);
    if (!save) return;
    // aceita "8,5" (pt-BR) e "8.5"
    const typed = draft.trim();
    const percentValue = typed ? Number(typed.includes(",") ? typed.replace(/\./g, "").replace(",", ".") : typed) : 0;
    if (!Number.isFinite(percentValue) || percentValue < 0) return;
    const rate = round(percentValue / 100);
    const unchanged = rate === (value?.rate ?? 0) && (rate === 0 || period === value?.period);
    if (!unchanged) onSave({ rate, period });
  }

  if (editing) {
    return (
      <div
        className="inline-yield"
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) close(true);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") close(true);
          if (event.key === "Escape") close(false);
        }}
      >
        <input
          className="inline-input"
          autoFocus
          inputMode="decimal"
          placeholder="0"
          aria-label={label}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
        <button
          type="button"
          className="inline-yield-period"
          title="Alternar entre ao ano e ao mês"
          // mantém o foco no campo: clicar aqui não fecha o editor
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => setPeriod((current) => (current === "year" ? "month" : "year"))}
        >
          {period === "year" ? "% a.a." : "% a.m."}
        </button>
      </div>
    );
  }
  return (
    <button className="inline-value inline-yield-value" title={hint} aria-label={label} onClick={open}>
      {value ? (
        <>
          {rateNumber.format(value.rate * 100)}% {value.period === "year" ? "a.a." : "a.m."}
          <small>{money(monthlyBrl)}/mês</small>
        </>
      ) : (
        <span className="inline-yield-empty">definir</span>
      )}
    </button>
  );
}

function round(value: number) {
  return Math.round(value * 1e8) / 1e8;
}

// Taxa padrão de spot da Binance (0,1%).
const BINANCE_FEE = 0.001;
