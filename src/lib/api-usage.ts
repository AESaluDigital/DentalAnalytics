import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { after } from "next/server";
import { ensureSchema, query } from "./db";

/**
 * Registro do uso das APIs externas (página "Uso das APIs", só contas master).
 *
 * - Cada chamada soma em memória (por hora, API e origem) e vai para o banco em lote depois da resposta,
 *   sem atrasar a tela nem abrir uma conexão por chamada.
 * - Origem: "agendador" (rota /api/cron/refresh) ou "site" (alguém usando as telas).
 * - Último estado de cada API (uso informado pela Meta, último erro, pausa por limite) fica em api_status.
 */

export type UsageSource = "site" | "agendador";
const sourceStore = new AsyncLocalStorage<UsageSource>();

/** Marca as chamadas feitas dentro de fn como vindas do agendador. */
export function withUsageSource<T>(source: UsageSource, fn: () => Promise<T>): Promise<T> {
  return sourceStore.run(source, fn);
}

/** Nome da API pelo endereço chamado (o token do Google conta à parte, não gasta cota do Google Ads). */
export function apiOf(url: string, platform: string): string {
  let host = "";
  try {
    host = new URL(url).host;
  } catch {
    return platform;
  }
  if (host.startsWith("googleads.")) return "Google Ads";
  if (host.startsWith("analyticsdata.") || host.startsWith("analyticsadmin.")) return "GA4";
  if (host.startsWith("oauth2.") || host === "www.googleapis.com") return "Google (login)";
  if (host.endsWith("facebook.com")) return "Meta";
  if (host.endsWith("sellbot.tech")) return "Sellbot";
  if (host.endsWith("anthropic.com")) return "Claude";
  return platform;
}

export interface UsageEvent {
  api: string;
  ok: boolean;
  /** Limite de uso atingido (429, cota esgotada, Meta pediu para parar). */
  throttled?: boolean;
  /** Nem chegou a chamar: API em pausa por limite. */
  blocked?: boolean;
  ms?: number;
  inputTokens?: number;
  outputTokens?: number;
}

interface Bucket {
  hour: string; api: string; source: UsageSource;
  calls: number; errors: number; throttled: number; blocked: number; ms: number; inTok: number; outTok: number;
}
interface Status {
  meta?: unknown;
  lastError?: { message: string; at: string };
  blockedUntil?: string;
  lastOkAt?: string;
}

let buckets = new Map<string, Bucket>();
let statuses = new Map<string, Status>();
let scheduled = false;

const hourOf = (d: Date) => {
  const h = new Date(d);
  h.setUTCMinutes(0, 0, 0);
  return h.toISOString();
};

export function recordUsage(e: UsageEvent): void {
  const source = sourceStore.getStore() ?? "site";
  const hour = hourOf(new Date());
  const k = `${hour}|${e.api}|${source}`;
  let b = buckets.get(k);
  if (!b) buckets.set(k, (b = { hour, api: e.api, source, calls: 0, errors: 0, throttled: 0, blocked: 0, ms: 0, inTok: 0, outTok: 0 }));
  if (e.blocked) b.blocked++;
  else {
    b.calls++;
    if (!e.ok) b.errors++;
    if (e.throttled) b.throttled++;
    b.ms += Math.round(e.ms ?? 0);
  }
  b.inTok += e.inputTokens ?? 0;
  b.outTok += e.outputTokens ?? 0;
  if (e.ok && !e.blocked) patchStatus(e.api, { lastOkAt: new Date().toISOString() });
  schedule();
}

/** Guarda o último estado conhecido da API (uso informado nos cabeçalhos, erro, pausa). */
export function recordStatus(api: string, s: { meta?: unknown; error?: string; blockedUntil?: number }): void {
  const patch: Status = {};
  if (s.meta !== undefined) patch.meta = s.meta;
  if (s.error) patch.lastError = { message: s.error.slice(0, 500), at: new Date().toISOString() };
  if (s.blockedUntil) patch.blockedUntil = new Date(s.blockedUntil).toISOString();
  patchStatus(api, patch);
  schedule();
}

function patchStatus(api: string, patch: Status): void {
  statuses.set(api, { ...statuses.get(api), ...patch });
}

function schedule(): void {
  if (scheduled) return;
  scheduled = true;
  const run = () => flush().catch((err) => console.error("[api-usage] falha ao gravar o uso das APIs", err));
  try {
    after(run);
  } catch {
    // Fora de uma requisição (scripts): grava logo em seguida.
    setTimeout(run, 1000);
  }
}

let cleaned = false;

async function flush(): Promise<void> {
  scheduled = false;
  const rows = [...buckets.values()];
  const sts = [...statuses.entries()];
  buckets = new Map();
  statuses = new Map();
  if (!rows.length && !sts.length) return;
  await ensureSchema();

  if (rows.length) {
    const params: unknown[] = [];
    const values = rows.map((r) => {
      params.push(r.hour, r.api, r.source, r.calls, r.errors, r.throttled, r.blocked, r.ms, r.inTok, r.outTok);
      const i = params.length - 10;
      return `($${i + 1}::timestamptz, $${i + 2}, $${i + 3}, $${i + 4}::int, $${i + 5}::int, $${i + 6}::int, $${i + 7}::int, $${i + 8}::bigint, $${i + 9}::bigint, $${i + 10}::bigint)`;
    });
    await query(
      `INSERT INTO api_usage (hour, api, source, calls, errors, throttled, blocked, total_ms, input_tokens, output_tokens)
       VALUES ${values.join(", ")}
       ON CONFLICT (hour, api, source) DO UPDATE SET
         calls = api_usage.calls + EXCLUDED.calls, errors = api_usage.errors + EXCLUDED.errors,
         throttled = api_usage.throttled + EXCLUDED.throttled, blocked = api_usage.blocked + EXCLUDED.blocked,
         total_ms = api_usage.total_ms + EXCLUDED.total_ms,
         input_tokens = api_usage.input_tokens + EXCLUDED.input_tokens, output_tokens = api_usage.output_tokens + EXCLUDED.output_tokens`,
      params,
    );
  }

  for (const [api, s] of sts) {
    await query(
      `INSERT INTO api_status (api, info, updated_at) VALUES ($1, $2, now())
       ON CONFLICT (api) DO UPDATE SET info = api_status.info || EXCLUDED.info, updated_at = now()`,
      [api, JSON.stringify(s)],
    );
  }

  if (!cleaned) {
    cleaned = true;
    await query("DELETE FROM api_usage WHERE hour < now() - interval '90 days'").catch(() => undefined);
  }
}

/* ------------------------------ leitura (página) ------------------------------ */

export interface UsageRow {
  hour: Date; api: string; source: UsageSource;
  calls: number; errors: number; throttled: number; blocked: number; total_ms: number; input_tokens: number; output_tokens: number;
}

export async function usageSince(hours: number): Promise<UsageRow[]> {
  await ensureSchema();
  return query<UsageRow>(
    `SELECT hour, api, source, calls, errors, throttled, blocked, total_ms::float8 AS total_ms,
            input_tokens::float8 AS input_tokens, output_tokens::float8 AS output_tokens
     FROM api_usage WHERE hour >= date_trunc('hour', now()) - make_interval(hours => $1::int)
     ORDER BY hour`,
    [hours - 1],
  );
}

export async function apiStatuses(): Promise<{ api: string; info: Status; updated_at: Date }[]> {
  await ensureSchema();
  return query("SELECT api, info, updated_at FROM api_status ORDER BY api");
}
