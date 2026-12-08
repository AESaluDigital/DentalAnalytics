"use client";

import { useEffect, useId, useState } from "react";
import { flushSync } from "react-dom";

/**
 * Seção do relatório que começa recolhida. O conteúdo (gráficos e tabelas) só é montado ao abrir;
 * ao imprimir/exportar PDF, abre sozinha para o conteúdo sair no arquivo.
 */
export default function Collapsible({ title, summary, color, children }: {
  title: string;
  /** Números principais, visíveis mesmo com a seção recolhida. */
  summary?: React.ReactNode;
  color?: string;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();

  useEffect(() => {
    const onPrint = () => flushSync(() => setOpen(true));
    window.addEventListener("beforeprint", onPrint);
    return () => window.removeEventListener("beforeprint", onPrint);
  }, []);

  return (
    <section className={`card report-section collapsible${open ? " is-open" : ""}`}>
      <h2 className="collapsible-head">
        <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)}>
          <span className="collapsible-chevron" aria-hidden>▸</span>
          {color && <span className="swatch" style={{ background: color }} aria-hidden />}
          <span className="collapsible-title">{title}</span>
          {summary && <span className="collapsible-summary">{summary}</span>}
        </button>
      </h2>
      {open && <div id={id} className="collapsible-body">{children}</div>}
    </section>
  );
}
