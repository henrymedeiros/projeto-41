import {
  ArrowDownRight,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Search
} from "lucide-react";
import { useEffect, useLayoutEffect, useReducer, useRef, useState } from "react";
import type { ComponentType, InputHTMLAttributes, ReactNode } from "react";
import { signedPercent } from "../lib/format.js";
import { applyMoneyEdit, formatMoneyValue, maskMoneyText } from "../lib/money-mask.js";

type IconType = ComponentType<{ size?: number | string; className?: string }>;

function prefersReducedMotion() {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/**
 * Número com contagem animada (count-up) e "flash" verde/vermelho quando o valor
 * muda. Recebe o próprio formatador para animar sobre valores intermediários.
 * Respeita prefers-reduced-motion e o modo privacidade (quando o formatador
 * devolve sempre o mesmo texto mascarado, não anima nem pisca).
 */
export function AnimatedNumber({
  value,
  format,
  className = "",
  duration = 650,
  countUp = true
}: {
  value: number;
  format: (value: number) => string;
  className?: string;
  duration?: number;
  countUp?: boolean;
}) {
  const constant = format(value) === format(value === 0 ? 1 : value * 0.5);
  const animate = !constant && !prefersReducedMotion();

  const [display, setDisplay] = useState(() => (animate && countUp ? 0 : value));
  const displayRef = useRef(display);
  const frameRef = useRef<number | undefined>(undefined);
  const mounted = useRef(false);
  const [flash, setFlash] = useState("");

  useEffect(() => {
    if (!animate) {
      displayRef.current = value;
      setDisplay(value);
      mounted.current = true;
      return;
    }
    const from = displayRef.current;
    const to = value;
    if (from === to) {
      mounted.current = true;
      return;
    }
    if (mounted.current) setFlash(to > from ? "flash-up" : "flash-down");
    const start = performance.now();
    const step = (now: number) => {
      // o horário do rAF é o do início do quadro e pode vir antes de `start`: sem o
      // Math.max, o primeiro quadro sai negativo (ex.: "-R$ 0,00" ao subir a partir de 0)
      const progress = Math.max(0, Math.min(1, (now - start) / duration));
      const eased = 1 - Math.pow(1 - progress, 3);
      const next = progress < 1 ? from + (to - from) * eased : to;
      displayRef.current = next;
      setDisplay(next);
      if (progress < 1) frameRef.current = requestAnimationFrame(step);
    };
    frameRef.current = requestAnimationFrame(step);
    mounted.current = true;
    return () => {
      if (frameRef.current) cancelAnimationFrame(frameRef.current);
    };
  }, [value, animate, duration]);

  useEffect(() => {
    if (!flash) return;
    const id = setTimeout(() => setFlash(""), 900);
    return () => clearTimeout(id);
  }, [flash]);

  return <span className={`tnum ${flash} ${className}`.trim()}>{format(display)}</span>;
}

export function Card({
  children,
  className = "",
  glow = false
}: {
  children: ReactNode;
  className?: string;
  glow?: boolean;
}) {
  return (
    <section className={`card ${glow ? "card-glow" : ""} ${className}`}>{children}</section>
  );
}

export function Panel({
  title,
  subtitle,
  action,
  className = "",
  bodyClass = "",
  children
}: {
  title?: ReactNode;
  subtitle?: ReactNode;
  action?: ReactNode;
  className?: string;
  bodyClass?: string;
  children: ReactNode;
}) {
  return (
    <Card className={`panel ${className}`}>
      {(title || action) && (
        <div className="panel-head">
          <div>
            {title && <h3>{title}</h3>}
            {subtitle && <p>{subtitle}</p>}
          </div>
          {action}
        </div>
      )}
      <div className={`panel-body ${bodyClass}`}>{children}</div>
    </Card>
  );
}

export function SectionHeading({
  title,
  subtitle,
  children
}: {
  title: string;
  subtitle?: string;
  children?: ReactNode;
}) {
  return (
    <div className="section-heading">
      <div>
        <h2>{title}</h2>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {children && <div className="section-actions">{children}</div>}
    </div>
  );
}

export function Button({
  children,
  variant = "primary",
  icon: Icon,
  className = "",
  ...rest
}: {
  children: ReactNode;
  variant?: "primary" | "ghost" | "soft" | "danger";
  icon?: IconType;
} & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button className={`btn btn-${variant} ${className}`} {...rest}>
      {Icon && <Icon size={17} />}
      {children}
    </button>
  );
}

export function IconButton({
  icon: Icon,
  label,
  tone = "",
  className = "",
  ...rest
}: {
  icon: IconType;
  label: string;
  tone?: "" | "danger";
} & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button className={`icon-btn ${tone} ${className}`} aria-label={label} title={label} {...rest}>
      <Icon size={16} />
    </button>
  );
}

export function Pagination({
  page,
  pageCount,
  total,
  pageSize,
  onChange,
  noun = "registros"
}: {
  page: number;
  pageCount: number;
  total: number;
  pageSize: number;
  onChange: (page: number) => void;
  noun?: string;
}) {
  if (pageCount <= 1) return null;
  const start = (page - 1) * pageSize + 1;
  const end = Math.min(page * pageSize, total);
  const atFirst = page <= 1;
  const atLast = page >= pageCount;
  return (
    <nav className="pagination" aria-label="Paginação">
      <span className="pagination-range">
        {start}–{end} de {total} {noun}
      </span>
      <div className="pagination-controls">
        <IconButton icon={ChevronsLeft} label="Primeira página" disabled={atFirst} onClick={() => onChange(1)} />
        <IconButton icon={ChevronLeft} label="Página anterior" disabled={atFirst} onClick={() => onChange(page - 1)} />
        <span className="pagination-label" aria-live="polite">
          Página {page} de {pageCount}
        </span>
        <IconButton icon={ChevronRight} label="Próxima página" disabled={atLast} onClick={() => onChange(page + 1)} />
        <IconButton icon={ChevronsRight} label="Última página" disabled={atLast} onClick={() => onChange(pageCount)} />
      </div>
    </nav>
  );
}

export function Stat({
  icon: Icon,
  label,
  value,
  detail,
  tone = ""
}: {
  icon: IconType;
  label: string;
  value: ReactNode;
  detail?: ReactNode;
  tone?: "" | "positive" | "negative";
}) {
  return (
    <Card className={`stat ${tone}`}>
      <div className="stat-icon">
        <Icon size={19} />
      </div>
      <span className="stat-label">{label}</span>
      <strong className="stat-value">{value}</strong>
      {detail && <small className="stat-detail">{detail}</small>}
    </Card>
  );
}

export function Kpi({
  icon: Icon,
  label,
  value,
  detail,
  tone = "",
  right
}: {
  icon: IconType;
  label: string;
  value: ReactNode;
  detail?: ReactNode;
  tone?: "" | "positive" | "negative";
  right?: ReactNode;
}) {
  return (
    <Card className={`kpi ${tone}`}>
      <div className="kpi-icon">
        <Icon size={17} />
      </div>
      <div className="kpi-text">
        <span className="kpi-label">{label}</span>
        <strong className="kpi-value">{value}</strong>
        {detail && <small className="kpi-detail">{detail}</small>}
      </div>
      {right && <div className="kpi-right">{right}</div>}
    </Card>
  );
}

export function MiniStat({ label, value, tone = "" }: { label: string; value: ReactNode; tone?: string }) {
  return (
    <Card className="mini-stat">
      <span>{label}</span>
      <strong className={tone}>{value}</strong>
    </Card>
  );
}

export function Delta({ value, suffix }: { value: number; suffix?: string }) {
  const positive = value >= 0;
  const Icon = positive ? ArrowUpRight : ArrowDownRight;
  return (
    <span className={`delta ${positive ? "delta-up" : "delta-down"}`}>
      <Icon size={14} />
      {signedPercent(value)}
      {suffix && <em>{suffix}</em>}
    </span>
  );
}

export function Tag({ tone, children }: { tone: string; children: ReactNode }) {
  return <span className={`tag tag-${tone}`}>{children}</span>;
}

export function Avatar({ symbol }: { symbol: string }) {
  return <span className="avatar">{symbol.slice(0, 2)}</span>;
}

export function AssetIcon({ src, label }: { src?: string; label: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  if (!src || failed) return <Avatar symbol={label} />;
  return (
    <img
      className="avatar avatar-img"
      src={src}
      alt=""
      loading="lazy"
      onError={() => setFailed(true)}
    />
  );
}

export function StatusDot({ status }: { status: string }) {
  return <span className={`status-dot status-${status}`} />;
}

export function Field({
  label,
  hint,
  children,
  full = false
}: {
  label: ReactNode;
  hint?: ReactNode;
  children: ReactNode;
  full?: boolean;
}) {
  return (
    <label className={`field ${full ? "field-full" : ""}`}>
      <span className="field-label">{label}</span>
      {children}
      {hint && <small className="field-hint">{hint}</small>}
    </label>
  );
}

export function Segmented<T extends string>({
  value,
  onChange,
  options
}: {
  value: T;
  onChange: (value: T) => void;
  options: { value: T; label: string; tone?: string }[];
}) {
  return (
    <div className="segmented" role="tablist">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="tab"
          aria-selected={value === option.value}
          className={`${value === option.value ? "active" : ""} ${option.tone ?? ""}`}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function Switch({
  checked,
  onChange,
  label,
  disabled = false
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className={`switch ${checked ? "on" : ""}`}
      onClick={() => onChange(!checked)}
    >
      <span />
    </button>
  );
}

export function SearchInput({
  value,
  onChange,
  placeholder = "Buscar"
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  return (
    <div className="search-input">
      <Search size={15} />
      <input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
      />
    </div>
  );
}

export function NumberInput(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input type="number" step="any" inputMode="decimal" {...props} />;
}

/**
 * Campo de dinheiro com máscara pt-BR ("10.000,50"). Recebe e devolve o valor canônico
 * ("10000.5"); com `name`, um input oculto leva esse valor no FormData.
 */
export function MoneyInput({
  value,
  onValueChange,
  decimals = 2,
  name,
  onBlur,
  ...rest
}: Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "type" | "defaultValue"> & {
  value?: string | number;
  onValueChange?: (value: string) => void;
  decimals?: number;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const caret = useRef<number | null>(null);
  const [text, setText] = useState(() => formatMoneyValue(value, decimals));
  // força o re-render (e o reposicionamento do cursor) mesmo quando a máscara rejeita a tecla
  const [edits, bumpEdits] = useReducer((count: number) => count + 1, 0);
  const current = maskMoneyText(text, decimals).value;

  // Valor alterado por fora (cálculo automático, troca de moeda): reformata. Enquanto o
  // texto equivaler ao valor recebido, ele fica como digitado (ex.: "10," no meio da digitação).
  useEffect(() => {
    if (value === undefined) return;
    if (Number(current || 0) !== Number(value || 0)) setText(formatMoneyValue(value, decimals));
  }, [value, decimals]);

  useLayoutEffect(() => {
    const input = ref.current;
    if (caret.current === null || !input || document.activeElement !== input) return;
    input.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  }, [text, edits]);

  return (
    <>
      <input
        {...rest}
        ref={ref}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        value={text}
        onChange={(event) => {
          const input = event.target;
          const inputType = (event.nativeEvent as InputEvent).inputType ?? "";
          const result = applyMoneyEdit(text, input.value, input.selectionStart ?? input.value.length, inputType, decimals);
          caret.current = result.caret;
          setText(result.text);
          bumpEdits();
          if (result.value !== current) onValueChange?.(result.value);
        }}
        onBlur={(event) => {
          setText(formatMoneyValue(current, decimals));
          onBlur?.(event);
        }}
      />
      {name && <input type="hidden" name={name} value={current} />}
    </>
  );
}

export function Empty({ icon: Icon, text }: { icon: IconType; text: string }) {
  return (
    <div className="empty">
      <Icon size={26} />
      <span>{text}</span>
    </div>
  );
}

export function Skeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="skeleton">
      {Array.from({ length: rows }).map((_, index) => (
        <span key={index} style={{ width: `${60 + ((index * 13) % 35)}%` }} />
      ))}
    </div>
  );
}

export function Loading() {
  return (
    <div className="loading">
      <span />
      <span />
      <span />
    </div>
  );
}
