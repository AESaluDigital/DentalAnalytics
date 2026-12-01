"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

/** Dados das plataformas se atualizam a cada 15 min (agendador + atualização ao abrir). */
const EVERY_MS = 15 * 60_000;
const hhmm = (ms: number) => new Date(ms).toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" });

/**
 * Linha "Dados de HH:MM · atualizam sozinhos a cada 15 min". A tela se atualiza sozinha:
 * enquanto busca dados novos em segundo plano (a cada 12 s, até 5 vezes) e quando a versão atual vence.
 */
export default function DataFreshness({ fetchedAt, refreshing, source = "Meta e Google" }: {
  fetchedAt: number;
  refreshing: boolean;
  source?: string;
}) {
  const router = useRouter();
  const tries = useRef(0);
  const [, tick] = useState(0);

  useEffect(() => {
    if (!refreshing) tries.current = 0;
    const wait = refreshing ? (tries.current < 5 ? 12_000 : null) : Math.max(fetchedAt + EVERY_MS + 30_000 - Date.now(), 30_000);
    if (wait === null) return;
    const t = setTimeout(() => {
      if (document.visibilityState === "hidden") {
        // Aba em segundo plano: atualiza quando voltar a ser vista.
        const onShow = () => { document.removeEventListener("visibilitychange", onShow); router.refresh(); };
        document.addEventListener("visibilitychange", onShow);
        return;
      }
      if (refreshing) tries.current++;
      router.refresh();
      tick((n) => n + 1);
    }, wait);
    return () => clearTimeout(t);
  }, [fetchedAt, refreshing, router]);

  const next = fetchedAt + EVERY_MS;
  return (
    <span className="data-freshness muted small" role="status">
      <span className={`fresh-dot${refreshing ? " busy" : ""}`} aria-hidden />
      Dados da {source} de <strong>{hhmm(fetchedAt)}</strong>
      {refreshing
        ? " · buscando dados novos, a tela atualiza sozinha…"
        : ` · atualizam sozinhos a cada 15 min (próxima por volta de ${hhmm(next > Date.now() ? next : Date.now() + 60_000)})`}
    </span>
  );
}
