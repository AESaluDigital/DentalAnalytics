import "server-only";
import { after } from "next/server";
import { ensureSchema, query, queryOne } from "./db";

/**
 * Dados da Meta/Google guardados no banco e compartilhados por todos os acessos (e todas as instâncias do servidor).
 *
 * - Abrir a página devolve na hora a última versão salva.
 * - Se ela passou do prazo (10 min), a atualização roda EM SEGUNDO PLANO depois da resposta (ninguém espera);
 *   uma trava no banco garante uma atualização por vez para a mesma chave.
 * - Sem versão salva (primeira vez) ou com "Atualizar", consulta na hora.
 * - Resultado com falha de alguma plataforma vale só 1 minuto (tenta de novo logo).
 */

export const SNAPSHOT_TTL_MS = 10 * 60_000;
/** Com falha (ex.: cota do Google esgotada) tenta de novo em 3 min, sem gastar a cota da Meta a todo minuto. */
const PARTIAL_TTL_MS = 3 * 60_000;
/** Trava de atualização expira sozinha (se a instância morrer no meio). */
const LOCK = "3 minutes";

export interface Snapshot<T> {
  data: T;
  fetchedAt: number;
  /** Versão antiga devolvida enquanto a nova é buscada em segundo plano. */
  refreshing: boolean;
}

/** Mesma chave sendo montada nesta instância: reaproveita a consulta em andamento. */
const inflight = new Map<string, Promise<{ data: unknown; fetchedAt: number }>>();

let cleaned = false;
function cleanupOnce(): void {
  if (cleaned) return;
  cleaned = true;
  query("DELETE FROM data_snapshots WHERE fetched_at < now() - interval '14 days'").catch(() => {
    cleaned = false;
  });
}

async function buildAndSave<T>(key: string, build: () => Promise<T>, isPartial: (d: T) => boolean): Promise<{ data: T; fetchedAt: number }> {
  const running = inflight.get(key);
  if (running) return running as Promise<{ data: T; fetchedAt: number }>;
  const p = (async () => {
    try {
      const t0 = Date.now();
      const data = await build();
      const row = await queryOne<{ fetched_at: Date }>(
        `INSERT INTO data_snapshots (key, data, partial, fetched_at, refreshing_at, build_ms) VALUES ($1, $2, $3, now(), NULL, $4)
         ON CONFLICT (key) DO UPDATE SET data = EXCLUDED.data, partial = EXCLUDED.partial, fetched_at = now(), refreshing_at = NULL,
           build_ms = EXCLUDED.build_ms
         RETURNING fetched_at`,
        [key, JSON.stringify(data), isPartial(data), Date.now() - t0],
      ).catch((err) => {
        console.error("[snapshots] não foi possível salvar", key, err);
        return null;
      });
      return { data, fetchedAt: row ? new Date(row.fetched_at).getTime() : Date.now() };
    } catch (err) {
      // Falhou: solta a trava para a próxima abertura tentar de novo.
      await query("UPDATE data_snapshots SET refreshing_at = NULL WHERE key = $1", [key]).catch(() => undefined);
      throw err;
    } finally {
      inflight.delete(key);
    }
  })();
  inflight.set(key, p);
  return p;
}

/** Agenda a atualização para depois da resposta; fora de uma requisição (scripts), roda solta. */
function background(task: () => Promise<unknown>): void {
  const run = () => task().catch((err) => console.error("[snapshots] falha na atualização em segundo plano", err));
  try {
    after(run);
  } catch {
    void run();
  }
}

export async function getSnapshot<T>(
  key: string,
  build: () => Promise<T>,
  opts: { force?: boolean; isPartial?: (d: T) => boolean; ttlMs?: number } = {},
): Promise<Snapshot<T>> {
  const isPartial = opts.isPartial ?? (() => false);
  const ttl = opts.ttlMs ?? SNAPSHOT_TTL_MS;
  await ensureSchema();
  cleanupOnce();

  if (!opts.force) {
    const row = await queryOne<{ data: T; partial: boolean; fetched_at: Date }>(
      "SELECT data, partial, fetched_at FROM data_snapshots WHERE key = $1",
      [key],
    ).catch(() => null);
    if (row) {
      const fetchedAt = new Date(row.fetched_at).getTime();
      const fresh = Date.now() - fetchedAt < (row.partial ? PARTIAL_TTL_MS : ttl);
      if (fresh) return { data: row.data, fetchedAt, refreshing: false };
      // Vencido: entrega o salvo agora e atualiza em segundo plano (só quem pegar a trava).
      const claimed = await query(
        `UPDATE data_snapshots SET refreshing_at = now()
         WHERE key = $1 AND (refreshing_at IS NULL OR refreshing_at < now() - interval '${LOCK}') RETURNING key`,
        [key],
      ).catch(() => []);
      if (claimed.length) background(() => buildAndSave(key, build, isPartial));
      return { data: row.data, fetchedAt, refreshing: true };
    }
  }
  const out = await buildAndSave(key, build, isPartial);
  return { ...out, refreshing: false };
}

/** Apaga as versões salvas que começam com o prefixo (ex.: depois de mudar as contas de um cliente). */
export async function dropSnapshots(prefix: string): Promise<void> {
  await query("DELETE FROM data_snapshots WHERE key LIKE $1", [`${prefix.replace(/[%_]/g, "\\$&")}%`]).catch(() => undefined);
}
