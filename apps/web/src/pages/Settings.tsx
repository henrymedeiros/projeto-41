import { Copy, Eraser } from "lucide-react";
import { useEffect, useState } from "react";
import { useConfirm } from "../components/dialog.js";
import { Button, Panel, SectionHeading, Switch } from "../components/ui.js";
import { api } from "../lib/api.js";
import { useToast } from "../lib/toast.js";
import type { Preferences } from "../lib/types.js";

export function SettingsPage({
  preferences,
  onChanged,
  onDataReplaced
}: {
  preferences: Preferences;
  onChanged: (preferences: Preferences) => void;
  /** depois de zerar ou espelhar o banco: recarrega tudo */
  onDataReplaced: () => Promise<void>;
}) {
  const toast = useToast();
  const confirm = useConfirm();
  const [saving, setSaving] = useState(false);
  // só a API de testes tem essas rotas: na produção a busca falha e a seção não aparece
  const [testTools, setTestTools] = useState<{ canMirror: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void api<{ canMirror: boolean }>("/test-tools")
      .then((tools) => setTestTools({ canMirror: Boolean(tools.canMirror) }))
      .catch(() => setTestTools(null));
  }, []);

  async function replaceData(action: "reset" | "mirror") {
    const reset = action === "reset";
    const ok = await confirm({
      title: reset ? "Zerar tudo" : "Espelhar produção",
      message: reset
        ? "Apaga todos os dados do banco de testes: posições, operações, movimentações, histórico e configurações. A produção não é afetada."
        : "Troca todos os dados do banco de testes por uma cópia dos da produção. O que você fez nos testes se perde; a produção não é alterada.",
      tone: reset ? "danger" : "primary",
      confirmLabel: reset ? "Zerar tudo" : "Espelhar"
    });
    if (!ok) return;
    setBusy(true);
    try {
      await api(`/test-tools/${action}`, { method: "POST" });
      await onDataReplaced();
      toast.notify(reset ? "Banco de testes zerado" : "Banco de testes espelhado da produção");
    } catch (error) {
      toast.notify(error instanceof Error ? error.message : "Falha na operação", "error");
    } finally {
      setBusy(false);
    }
  }

  async function setAskReasons(askReasons: boolean) {
    setSaving(true);
    try {
      onChanged(await api<Preferences>("/preferences", { method: "PUT", body: JSON.stringify({ askReasons }) }));
      toast.notify(askReasons ? "O app volta a perguntar o motivo das mudanças" : "Modo simples ligado");
    } catch (error) {
      toast.notify(error instanceof Error ? error.message : "Falha ao salvar a configuração", "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="settings">
      <SectionHeading title="Configurações" subtitle="Preferências do app" />

      <Panel title="Rentabilidade e movimentações">
        <div className="setting-row">
          <div className="setting-text">
            <strong>Perguntar o motivo das mudanças</strong>
            <p>
              Ao editar, criar ou excluir uma posição e ao lançar uma operação, o app pergunta se foi rendimento,
              aporte/resgate ou transferência. Assim a <b>rentabilidade no ano</b> desconta o dinheiro que entrou ou
              saiu da carteira.
            </p>
            <p>
              <b>Desligado (modo simples):</b> nada é perguntado e toda mudança conta como rendimento, como era antes.
              Para descontar um aporte, registre-o em Movimentações.
            </p>
          </div>
          <Switch
            checked={preferences.askReasons}
            disabled={saving}
            label="Perguntar o motivo das mudanças"
            onChange={(checked) => void setAskReasons(checked)}
          />
        </div>
        <p className="setting-foot">As movimentações já registradas continuam valendo nos dois modos.</p>
      </Panel>

      {testTools && (
        <Panel title="Banco de testes" subtitle="Só aparece na instância de testes; a produção não é afetada">
          <div className="setting-row">
            <div className="setting-text">
              <strong>Espelhar produção</strong>
              <p>Copia para cá todos os dados da produção, como estão agora.</p>
            </div>
            <Button
              variant="soft"
              icon={Copy}
              disabled={busy || !testTools.canMirror}
              title={testTools.canMirror ? undefined : "Banco de produção não encontrado"}
              onClick={() => void replaceData("mirror")}
            >
              Espelhar produção
            </Button>
          </div>
          <div className="setting-row setting-row-split">
            <div className="setting-text">
              <strong>Zerar tudo</strong>
              <p>Apaga todos os dados do banco de testes e começa do zero.</p>
            </div>
            <Button variant="danger" icon={Eraser} disabled={busy} onClick={() => void replaceData("reset")}>
              Zerar tudo
            </Button>
          </div>
        </Panel>
      )}
    </div>
  );
}
