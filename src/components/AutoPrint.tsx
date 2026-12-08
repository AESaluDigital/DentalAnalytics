"use client";

import { useEffect, useState } from "react";

/** Imprime sozinho depois que os gráficos desenharem; o botão permite imprimir de novo. */
export default function AutoPrint({ count }: { count: number }) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    // Gráficos medem o espaço e animam depois de montar: espera um pouco mais com muitos relatórios.
    const t = setTimeout(() => {
      setReady(true);
      window.print();
    }, Math.min(1500 + count * 300, 6000));
    return () => clearTimeout(t);
  }, [count]);
  return (
    <button type="button" className="btn primary" disabled={!ready} onClick={() => window.print()}>
      {ready ? "Salvar PDF / imprimir" : "Preparando…"}
    </button>
  );
}
