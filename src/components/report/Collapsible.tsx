"use client";

import { createContext, useContext, useEffect, useId, useState } from "react";
import { flushSync } from "react-dom";

/** Evento disparado pelo botão de PDF antes de imprimir: abre as seções a tempo de os gráficos desenharem. */
export const EXPAND_EVENT = "report:expand";

const ExpandAll = createContext(false);

/** Abre todas as seções expansíveis de dentro (ex.: página que junta vários relatórios para PDF). */
export function ExpandAllProvider({ children }: { children: React.ReactNode }) {
  return <ExpandAll.Provider value={true}>{children}</ExpandAll.Provider>;
}

export interface HeadMetric {
  label: string;
  value: string;
}

/**
 * Seção do relatório que começa recolhida (ou aberta, com defaultOpen). O conteúdo (gráficos e tabelas)
 * só é montado aberto; ao imprimir/exportar PDF, abre sozinha para o conteúdo sair no arquivo.
 */
export default function Collapsible({ title, metrics, note, color, defaultOpen, children }: {
  title: string;
  /** Métricas básicas, visíveis com a seção recolhida (aberta, os indicadores completos ficam no corpo). */
  metrics?: HeadMetric[];
  /** Aviso curto ao lado do título (ex.: dados indisponíveis). */
  note?: string;
  color?: string;
  /** Começa aberta, podendo ser recolhida (ex.: seções do dashboard). */
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  const expandAll = useContext(ExpandAll);
  const [open, setOpen] = useState(expandAll || !!defaultOpen);
  const id = useId();

  useEffect(() => {
    const expand = () => setOpen(true);
    // Ctrl+P direto: abre na hora (gráficos podem não ter tempo de desenhar; o botão "Exportar PDF" espera).
    const onPrint = () => flushSync(() => setOpen(true));
    window.addEventListener(EXPAND_EVENT, expand);
    window.addEventListener("beforeprint", onPrint);
    return () => {
      window.removeEventListener(EXPAND_EVENT, expand);
      window.removeEventListener("beforeprint", onPrint);
    };
  }, []);

  return (
    <section className={`card report-section collapsible${open ? " is-open" : ""}`}>
      <h2 className="collapsible-head">
        <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)}>
          <span className="collapsible-chevron" aria-hidden>▸</span>
          {color && <span className="swatch" style={{ background: color }} aria-hidden />}
          <span className="collapsible-title">{title}</span>
          {note && <span className="collapsible-note">{note}</span>}
        </button>
      </h2>
      {!open && metrics && metrics.length > 0 && (
        <dl className="collapsible-metrics" onClick={() => setOpen(true)}>
          {metrics.map((m) => (
            <div key={m.label}><dt>{m.label}</dt><dd>{m.value}</dd></div>
          ))}
        </dl>
      )}
      {open && <div id={id} className="collapsible-body">{children}</div>}
    </section>
  );
}
