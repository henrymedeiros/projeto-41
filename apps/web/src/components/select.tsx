import { Check, ChevronDown } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent } from "react";

export type SelectOption = {
  value: string;
  label: string;
  /** opções seguidas com o mesmo grupo aparecem sob um mesmo título */
  group?: string;
};

/**
 * Select no visual da app (o nativo abre a lista do sistema, fora do tema).
 * Teclado: setas, Home/End, Enter/Espaço para escolher, Esc para fechar e
 * letras para pular até a opção que começa com elas.
 */
export function Select({
  value,
  onChange,
  options,
  placeholder = "Escolha…",
  disabled = false
}: {
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  /** texto do botão enquanto o valor não é uma das opções */
  placeholder?: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const selectedIndex = options.findIndex((option) => option.value === value);
  const selected = options[selectedIndex];

  useEffect(() => {
    if (!open) return;
    function onPointer(event: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onPointer);
    return () => document.removeEventListener("mousedown", onPointer);
  }, [open]);

  // mantém a opção ativa visível ao navegar pelo teclado
  useEffect(() => {
    if (!open || active < 0) return;
    listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [open, active]);

  function show() {
    setActive(selectedIndex >= 0 ? selectedIndex : 0);
    setOpen(true);
  }

  function pick(index: number) {
    const option = options[index];
    if (option) onChange(option.value);
    setOpen(false);
  }

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (!options.length) return;
    const last = options.length - 1;
    const move = (index: number) => {
      event.preventDefault();
      if (open) setActive(Math.min(last, Math.max(0, index)));
      else show();
    };
    switch (event.key) {
      case "ArrowDown":
        return move(active + 1);
      case "ArrowUp":
        return move(active - 1);
      case "Home":
        return move(0);
      case "End":
        return move(last);
      case "Enter":
      case " ":
        event.preventDefault();
        if (open) pick(active);
        else show();
        return;
      case "Escape":
        if (open) {
          // não deixa o Esc fechar também o painel/modal em volta
          event.preventDefault();
          event.stopPropagation();
          setOpen(false);
        }
        return;
      case "Tab":
        setOpen(false);
        return;
    }
    if (event.key.length === 1 && /\S/.test(event.key)) {
      const letter = event.key.toLocaleLowerCase("pt-BR");
      const from = open ? active : selectedIndex;
      const order = [...options.keys()].map((offset) => (from + 1 + offset) % options.length);
      const hit = order.find((index) => options[index]!.label.toLocaleLowerCase("pt-BR").startsWith(letter));
      if (hit === undefined) return;
      if (open) setActive(hit);
      else onChange(options[hit]!.value);
    }
  }

  return (
    <div className="select" ref={rootRef}>
      <button
        type="button"
        className={`select-trigger ${open ? "open" : ""}`}
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
        disabled={disabled}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={onKeyDown}
      >
        <span className={selected ? "" : "select-placeholder"}>{selected?.label ?? placeholder}</span>
        <ChevronDown size={16} />
      </button>
      {open && (
        <div className="select-pop" role="listbox" id={listId} ref={listRef}>
          {options.map((option, index) => (
            <div key={option.value} role="presentation">
              {option.group && option.group !== options[index - 1]?.group && (
                <div className="select-group">{option.group}</div>
              )}
              {/* botão, não div: um clique dentro do <label> do Field não reabre a lista */}
              <button
                type="button"
                id={`${listId}-${index}`}
                data-index={index}
                role="option"
                tabIndex={-1}
                aria-selected={index === selectedIndex}
                className={`select-option ${index === active ? "active" : ""} ${option.group ? "grouped" : ""}`}
                onMouseEnter={() => setActive(index)}
                onClick={() => pick(index)}
              >
                <span>{option.label}</span>
                {index === selectedIndex && <Check size={15} />}
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
