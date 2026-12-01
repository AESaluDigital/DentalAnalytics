import "server-only";
import { after } from "next/server";
import { ensureSchema, query, queryOne } from "./db";

/**
 * Dados da Meta/Google guardados no banco e compartilhados por todos os acessos (e todas as instâncias do servidor).
 *
 * - Abrir a página devolve na hora a última versão salva.
 * - A cada 15 min um agendador (/api/cron/refresh) atualiza as telas usadas nas últimas 24 h, mesmo sem ninguém no site.
 * - Se mesmo assim abrir algo vencido, a atualização roda EM SEGUNDO PLANO depois da resposta (ninguém espera);
 *   uma trava no banco garante uma atualização por vez para a mesma chave.
 * - Sem versão salva (primeira vez) ou com "Atualizar", consulta na hora.
 * - Resultado com falha de alguma plataforma tenta de novo em 3 min.
 */

export const SNAPSHOT_TTL_MS = 15 * 60_000;
/** Com falha (ex.: cota do Google esgotada) tenta de novo em 3 min, sem gastar a cota da Meta a todo minuto. */
const PARTIAL_TTL_MS = 3 * 60_000;
/** Trava de atualização expira sozinha (se a instância morrer no meio). */
const LOCK = "4 minutes";

/** Como refazer uma busca pelo agendador (tipo + parâmetros). */
export type SnapshotSpec = { kind: string; [k: string]: unknown };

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

async function buildAndSave<T>(
  key: string, build: () => Promise<T>, isPartial: (d: T) => boolean, spec: SnapshotSpec | null,
): Promise<{ data: T; fetchedAt: number }> {
  const running = inflight.get(key);
  if (running) return running as Promise<{ data: T; fetchedAt: number }>;
  const p = (async () => {
    try {
      const t0 = Date.now();
      const data = await build();
      const json = JSON.stringify(data);
      const row = await queryOne<{ fetched_at: Date }>(
        `INSERT INTO data_snapshots (key, data, partial, fetched_at, refreshing_at, build_ms, spec, read_at)
         VALUES ($1, $2, $3, now(), NULL, $4, $5, now())
         ON CONFLICT (key) DO UPDATE SET data = EXCLUDED.data, partial = EXCLUDED.partial, fetched_at = now(), refreshing_at = NULL,
           build_ms = EXCLUDED.build_ms, spec = COALESCE(EXCLUDED.spec, data_snapshots.spec)
         RETURNING fetched_at`,
        [key, json, isPartial(data), Date.now() - t0, spec ? JSON.stringify(spec) : null],
      ).catch((err) =>
        // Colunas novas ainda não criadas (ajuste do banco em andamento): salva no formato básico, sem parar o cache.
        queryOne<{ fetched_at: Date }>(
          `INSERT INTO data_snapshots (key, data, partial, fetched_at, refreshing_at) VALUES ($1, $2, $3, now(), NULL)
           ON CONFLICT (key) DO UPDATE SET data = EXCLUDED.data, partial = EXCLUDED.partial, fetched_at = now(), refreshing_at = NULL
           RETURNING fetched_at`,
          [key, json, isPartial(data)],
        ).catch(() => {
          console.error("[snapshots] não foi possível salvar", key, err);
          return null;
        }),
      );
      return { data, fetchedAt: row ? new Date(row.fetched_at).getTime() : Date.now() };
    } catch (err) {
      // Falhou: solta a trava para a próxima tentativa.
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

/** Pega a trava de atualização da chave (false = outra instância já está atualizando). */
export async function claimRefresh(key: string): Promise<boolean> {
  const rows = await query(
    `UPDATE data_snapshots SET refreshing_at = now()
     WHERE key = $1 AND (refreshing_at IS NULL OR refreshing_at < now() - interval '${LOCK}') RETURNING key`,
    [key],
  ).catch(() => []);
  return rows.length > 0;
}

export async function getSnapshot<T>(
  key: string,
  build: () => Promise<T>,
  opts: { force?: boolean; isPartial?: (d: T) => boolean; ttlMs?: number; spec?: SnapshotSpec } = {},
): Promise<Snapshot<T>> {
  const isPartial = opts.isPartial ?? (() => false);
  const ttl = opts.ttlMs ?? SNAPSHOT_TTL_MS;
  const spec = opts.spec ?? null;
  await ensureSchema();
  cleanupOnce();

  if (!opts.force) {
    // to_jsonb(s)->>'read_at': funciona mesmo antes de a coluna nova existir.
    const row = await queryOne<{ data: T; partial: boolean; fetched_at: Date; read_at: string | null }>(
      "SELECT data, partial, fetched_at, to_jsonb(s)->>'read_at' AS read_at FROM data_snapshots s WHERE key = $1",
      [key],
    ).catch(() => null);
    if (row) {
      // Marca que a tela foi usada (o agendador mantém atualizadas as usadas nas últimas 24 h). No máximo 1x a cada 5 min.
      if (spec && (!row.read_at || Date.now() - new Date(row.read_at).getTime() > 5 * 60_000)) {
        void query("UPDATE data_snapshots SET read_at = now(), spec = COALESCE(spec, $2) WHERE key = $1", [key, JSON.stringify(spec)])
          .catch(() => undefined);
      }
      const fetchedAt = new Date(row.fetched_at).getTime();
      const fresh = Date.now() - fetchedAt < (row.partial ? PARTIAL_TTL_MS : ttl);
      if (fresh) return { data: row.data, fetchedAt, refreshing: false };
      // Vencido: entrega o salvo agora e atualiza em segundo plano (só quem pegar a trava).
      if (await claimRefresh(key)) background(() => buildAndSave(key, build, isPartial, spec));
      return { data: row.data, fetchedAt, refreshing: true };
    }
  }
  const out = await buildAndSave(key, build, isPartial, spec);
  return { ...out, refreshing: false };
}

/** Telas usadas nas últimas 24 h cujos dados venceram (para o agendador). Mais usadas primeiro. */
export async function dueSnapshots(limit = 60): Promise<{ key: string; spec: SnapshotSpec }[]> {
  await ensureSchema();
  return query<{ key: string; spec: SnapshotSpec }>(
    `SELECT key, spec FROM data_snapshots
     WHERE spec IS NOT NULL AND read_at > now() - interval '24 hours'
       AND fetched_at < now() - (CASE WHEN partial THEN interval '3 minutes' ELSE interval '14 minutes' END)
       AND (refreshing_at IS NULL OR refreshing_at < now() - interval '${LOCK}')
     ORDER BY read_at DESC LIMIT $1`,
    [limit],
  );
}

/** Apaga as versões salvas que começam com o prefixo (ex.: depois de mudar as contas de um cliente). */
export async function dropSnapshots(prefix: string): Promise<void> {
  await query("DELETE FROM data_snapshots WHERE key LIKE $1", [`${prefix.replace(/[%_]/g, "\\$&")}%`]).catch(() => undefined);
}
