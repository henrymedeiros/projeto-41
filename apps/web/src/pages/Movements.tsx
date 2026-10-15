import { ArrowLeftRight, Flag, Plus, RotateCcw, Save, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { DateField } from "../components/datepicker.js";
import { Drawer, useConfirm } from "../components/dialog.js";
import { Select } from "../components/select.js";
import {
  Button,
  Card,
  Empty,
  Field,
  IconButton,
  MiniStat,
  MoneyInput,
  Panel,
  SectionHeading,
  Segmented,
  Tag
} from "../components/ui.js";
import { api } from "../lib/api.js";
import { compactMoney, currency as fmtCurrency, longDate, money, monthShort } from "../lib/format.js";
import { useToast } from "../lib/toast.js";
import type { ManualPosition, Movement, ReturnBase } from "../lib/types.js";

type Kind = Movement["kind"];

const kindLabel: Record<Kind, string> = { contribution: "Aporte", withdrawal: "Resgate" };
const signed = (item: Movement) => (item.kind === "contribution" ? item.amount : -item.amount);
const positionTitle = (position: ManualPosition) => position.name || "Posição";
/** Hoje no fuso do navegador (toISOString daria o dia seguinte à noite no Brasil). */
const localToday = () => new Date().toLocaleDateString("en-CA");

export function MovementsPage({
  returnBase,
  askReasons,
  totalBrl,
  onChanged
}: {
  returnBase: ReturnBase | null;
  /** false = modo simples: aqui é o caminho normal para registrar aportes e resgates */
  askReasons: boolean;
  totalBrl: number;
  onChanged: () => Promise<void>;
}) {
  const toast = useToast();
  const confirm = useConfirm();
  const [items, setItems] = useState<Movement[]>([]);
  const [positions, setPositions] = useState<ManualPosition[]>([]);
  const [open, setOpen] = useState(false);

  const load = useCallback(
    () =>
      Promise.all([
        api<Movement[]>("/contributions").then(setItems),
        api<ManualPosition[]>("/positions").then(setPositions)
      ]),
    []
  );
  useEffect(() => void load(), [load]);

  const year = new Date().getFullYear();
  const yearItems = items.filter((item) => Number(item.date.slice(0, 4)) === year);
  const contributed = yearItems.filter((item) => item.kind === "contribution").reduce((sum, item) => sum + item.amount, 0);
  const withdrawn = yearItems.filter((item) => item.kind === "withdrawal").reduce((sum, item) => sum + item.amount, 0);
  const positionNames = useMemo(() => new Map(positions.map((position) => [position.id, positionTitle(position)])), [positions]);

  const monthly = useMemo(
    () =>
      Array.from({ length: 12 }, (_, index) => ({
        month: monthShort[index],
        value: yearItems
          .filter((item) => Number(item.date.slice(5, 7)) === index + 1)
          .reduce((sum, item) => sum + signed(item), 0)
      })),
    [yearItems]
  );
  const max = Math.max(...monthly.map((m) => Math.abs(m.value)), 1);

  async function remove(item: Movement) {
    const ok = await confirm({
      title: `Excluir ${kindLabel[item.kind].toLowerCase()}`,
      message: `Remover ${kindLabel[item.kind].toLowerCase()} de ${money(item.amount)} em ${longDate(item.date)}? O saldo das posições não muda; a diferença passa a contar na rentabilidade.`,
      tone: "danger",
      confirmLabel: "Excluir"
    });
    if (!ok) return;
    await api(`/contributions/${item.id}`, { method: "DELETE" });
    await Promise.all([load(), onChanged()]);
    toast.notify("Movimentação excluída");
  }

  async function setCurrentAsBase() {
    const ok = await confirm({
      title: "Usar patrimônio atual como base",
      message: `A rentabilidade do ano passa a partir de ${money(totalBrl)}, o patrimônio de agora. Só as movimentações registradas daqui em diante serão descontadas.`,
      confirmLabel: "Definir base"
    });
    if (!ok) return;
    try {
      await api("/return-base", { method: "POST" });
      await onChanged();
      toast.notify("Base da rentabilidade definida");
    } catch (error) {
      toast.notify(error instanceof Error ? error.message : "Falha ao definir a base", "error");
    }
  }

  async function backToAutomatic() {
    const ok = await confirm({
      title: "Voltar à base automática",
      message: "A rentabilidade volta a partir do primeiro registro diário do ano.",
      confirmLabel: "Voltar ao automático"
    });
    if (!ok) return;
    await api("/return-base", { method: "DELETE" });
    await onChanged();
    toast.notify("Base automática restaurada");
  }

  return (
    <div className="contributions">
      <SectionHeading title="Movimentações" subtitle={`Aportes e resgates de ${year}`}>
        {/* perguntando o motivo, as movimentações nascem ao editar posições e lançar operações:
            registrar aqui vira exceção; no modo simples, é o caminho normal */}
        {askReasons ? (
          <Button
            variant="ghost"
            icon={Plus}
            title="Para uma data passada ou para corrigir uma classificação"
            onClick={() => setOpen(true)}
          >
            Registrar manualmente
          </Button>
        ) : (
          <Button icon={Plus} onClick={() => setOpen(true)}>
            Registrar movimentação
          </Button>
        )}
      </SectionHeading>

      <Card className="base-card">
        <div className="base-card-icon">
          <Flag size={18} />
        </div>
        <div className="base-card-text">
          <span className="kpi-label">Base da rentabilidade</span>
          {returnBase ? (
            <strong>
              {money(returnBase.totalBrl)}
              <small>
                {returnBase.manual
                  ? ` · definida em ${longDate(returnBase.date)}`
                  : ` · automática, primeiro registro do ano (${longDate(returnBase.date)})`}
              </small>
            </strong>
          ) : (
            <strong>
              <small>Ainda sem base: ela nasce no primeiro registro diário do patrimônio.</small>
            </strong>
          )}
          <p>
            A rentabilidade do ano compara o patrimônio de hoje com a base, descontando os aportes e resgates
            registrados depois dela. Terminou de cadastrar as posições? Use o patrimônio atual como base.
          </p>
        </div>
        <div className="base-card-actions">
          {returnBase?.manual && (
            <Button variant="ghost" icon={RotateCcw} onClick={backToAutomatic}>
              Voltar ao automático
            </Button>
          )}
          <Button variant="soft" icon={Flag} onClick={setCurrentAsBase} disabled={!(totalBrl > 0)}>
            Usar patrimônio atual como base
          </Button>
        </div>
      </Card>

      <div className="summary-row">
        <MiniStat label="Aportes no ano" value={money(contributed)} tone="positive-text" />
        <MiniStat label="Resgates no ano" value={money(withdrawn)} tone={withdrawn > 0 ? "negative-text" : ""} />
        <MiniStat label="Aporte líquido" value={money(contributed - withdrawn)} />
        <MiniStat label="Lançamentos" value={String(yearItems.length)} />
      </div>

      <Panel title="Movimentações por mês" subtitle={`Aportes menos resgates · ${year}`}>
        <div className="month-bars">
          {monthly.map((month) => (
            <div key={month.month} className="month-bar">
              <strong className={month.value < 0 ? "negative-text" : ""}>{month.value ? compactMoney(month.value) : ""}</strong>
              <i
                style={{ height: `${month.value ? Math.max(6, (Math.abs(month.value) / max) * 150) : 2}px` }}
                className={month.value === 0 ? "empty-bar" : month.value < 0 ? "negative-bar" : ""}
              />
              <span>{month.month}</span>
            </div>
          ))}
        </div>
      </Panel>

      <Panel
        title="Lançamentos"
        subtitle={askReasons ? "Gerados ao editar posições e lançar operações · mais recentes primeiro" : "Mais recentes primeiro"}
      >
        <div className="table-scroll compact">
          <table className="data-table">
            <thead>
              <tr>
                <th>Data</th>
                <th>Tipo</th>
                <th>Posição</th>
                <th className="right">Valor</th>
                <th>Observação</th>
                <th className="right">Ações</th>
              </tr>
            </thead>
            <tbody>
              {[...items].reverse().map((item) => (
                <tr key={item.id}>
                  <td>{longDate(item.date)}</td>
                  <td>
                    <Tag tone={item.kind === "contribution" ? "buy" : "sell"}>{kindLabel[item.kind]}</Tag>
                  </td>
                  <td>{(item.positionId && positionNames.get(item.positionId)) || "—"}</td>
                  <td className={`right num ${item.kind === "contribution" ? "positive-text" : "negative-text"}`}>
                    <strong>
                      {item.kind === "contribution" ? "+" : "−"}
                      {money(item.amount)}
                    </strong>
                  </td>
                  <td className="muted">{item.notes || "—"}</td>
                  <td className="right">
                    <IconButton icon={Trash2} label="Excluir" tone="danger" onClick={() => remove(item)} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!items.length && (
            <Empty
              icon={ArrowLeftRight}
              text={
                askReasons
                  ? "Nenhuma movimentação ainda. Elas aparecem quando você edita uma posição ou lança uma operação e diz que foi aporte ou resgate."
                  : "Nenhuma movimentação registrada."
              }
            />
          )}
        </div>
      </Panel>

      {open && (
        <MovementDrawer
          positions={positions}
          manualOnly={askReasons}
          onClose={() => setOpen(false)}
          onSaved={async (kind) => {
            setOpen(false);
            await Promise.all([load(), onChanged()]);
            toast.notify(`${kindLabel[kind]} registrado`);
          }}
        />
      )}
    </div>
  );
}

function MovementDrawer({
  positions,
  manualOnly,
  onClose,
  onSaved
}: {
  positions: ManualPosition[];
  /** o app já registra pelas perguntas: este formulário é só para exceções */
  manualOnly: boolean;
  onClose: () => void;
  onSaved: (kind: Kind) => void;
}) {
  const toast = useToast();
  const [kind, setKind] = useState<Kind>("contribution");
  const [positionId, setPositionId] = useState("");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(localToday);
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);

  const position = positions.find((item) => String(item.id) === positionId);
  const code = position?.currency ?? "BRL";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!(Number(amount) > 0)) {
      toast.notify("Informe o valor", "error");
      return;
    }
    setSaving(true);
    try {
      await api("/contributions", {
        method: "POST",
        body: JSON.stringify({
          date,
          kind,
          amount: Number(amount),
          currency: code,
          positionId: position?.id,
          notes: notes.trim()
        })
      });
      onSaved(kind);
    } catch (error) {
      toast.notify(error instanceof Error ? error.message : "Falha ao registrar", "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Drawer
      title={manualOnly ? "Registrar manualmente" : "Registrar movimentação"}
      subtitle={
        manualOnly
          ? "Para uma data passada ou para corrigir uma classificação"
          : "Dinheiro que entrou ou saiu da carteira: não conta na rentabilidade"
      }
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button icon={Save} type="submit" form="movement-form" disabled={saving}>
            {saving ? "Salvando…" : "Salvar"}
          </Button>
        </>
      }
    >
      <form id="movement-form" className="stack" onSubmit={submit}>
        {manualOnly && (
          <p className="form-note">
            No dia a dia, não precisa: ao editar uma posição ou lançar uma operação, o app pergunta se foi aporte ou
            resgate e registra sozinho. Se já fez isso, registrar aqui também conta o valor duas vezes.
          </p>
        )}
        <Field label="Tipo">
          <Segmented
            value={kind}
            onChange={setKind}
            options={[
              { value: "contribution", label: "Aporte", tone: "buy" },
              { value: "withdrawal", label: "Resgate", tone: "sell" }
            ]}
          />
        </Field>
        <Field
          label="Posição"
          hint={
            position
              ? `O saldo de ${positionTitle(position)} (${fmtCurrency(position.currentValue, position.currency)}) é ajustado junto.`
              : "Sem posição, só registra o valor: atualize a posição você mesmo."
          }
        >
          <Select
            value={positionId}
            onChange={setPositionId}
            options={[
              { value: "", label: "Nenhuma (só registrar)" },
              ...positions.map((item) => ({
                value: String(item.id),
                label: `${positionTitle(item)} · ${fmtCurrency(item.currentValue, item.currency)}`
              }))
            ]}
          />
        </Field>
        <Field label={`Valor (${code})`}>
          <div className="input-suffix money-input">
            <span>{code === "USD" ? "US$" : "R$"}</span>
            <MoneyInput value={amount} onValueChange={setAmount} required autoFocus placeholder="0,00" />
          </div>
        </Field>
        <Field label="Data">
          <DateField value={date} onChange={setDate} />
        </Field>
        <Field label="Observação">
          <input value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Opcional" />
        </Field>
      </form>
    </Drawer>
  );
}
