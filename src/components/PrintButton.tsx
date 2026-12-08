"use client";

import { useState } from "react";
import { EXPAND_EVENT } from "./report/Collapsible";

/** Abre as seções expansíveis, espera os gráficos desenharem e chama a impressão (Salvar como PDF). */
export function printReport(): Promise<void> {
  const hasClosed = document.querySelector(".collapsible:not(.is-open)") !== null;
  window.dispatchEvent(new Event(EXPAND_EVENT));
  return new Promise((resolve) =>
    setTimeout(() => {
      window.print();
      resolve();
    }, hasClosed ? 1200 : 0),
  );
}

export default function PrintButton({ label = "Exportar PDF" }: { label?: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <button type="button" className="btn no-print" disabled={busy}
      onClick={async () => {
        setBusy(true);
        await printReport();
        setBusy(false);
      }}>
      {busy ? "Preparando…" : label}
    </button>
  );
}
