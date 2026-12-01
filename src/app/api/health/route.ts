import { NextResponse } from "next/server";
import { ensureSchema, lastSchemaError, query } from "@/lib/db";
import { googleDailySpend } from "@/lib/platforms/google-ads";
import { addDays, todayIso } from "@/lib/dates";
import { env } from "@/lib/env";

export const dynamic = "force-dynamic";

/** Diagnóstico mínimo do banco: só status e códigos de erro (sem dados, sem mensagens internas). */
export async function GET() {
  const out: Record<string, unknown> = { at: new Date().toISOString() };
  const code = (err: unknown) => {
    const e = err as { code?: string; errno?: string };
    return e?.code ?? e?.errno ?? (err instanceof Error ? err.name : "desconhecido");
  };
  // Onde roda a função e onde está o banco (só a região, extraída do endereço do pooler).
  out.function_region = process.env.VERCEL_REGION ?? "local";
  out.db_region = /aws-\d+-([a-z0-9-]+)\.pooler\.supabase\.com/.exec(env().DATABASE_URL)?.[1] ?? "outro";
  try {
    const t0 = Date.now();
    await query("SELECT 1");
    out.db_first_ms = Date.now() - t0;
    const t1 = Date.now();
    await query("SELECT 1");
    out.db_roundtrip_ms = Date.now() - t1;
    out.db = "ok";
  } catch (err) {
    out.db = "erro";
    out.code = code(err);
    // Mensagem do Postgres/Supabase (ex.: limite de conexões do pooler); senhas e endereços são removidos.
    out.message = String((err as Error)?.message ?? "").replace(/postgres(ql)?:\/\/\S+/gi, "[url]").replace(/password\S*/gi, "[...]").slice(0, 300);
    return NextResponse.json(out, { status: 503 });
  }
  try {
    const cols = await query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema = current_schema() AND table_name = 'users' AND column_name IN ('permissions', 'pending')`,
    );
    const tables = await query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = current_schema() AND table_name IN ('sellbot_connections', 'client_budgets')`,
    );
    out.users_cols = cols.map((c) => c.column_name).sort();
    out.tables = tables.map((t) => t.table_name).sort();
    await query("SELECT id, email, role, permissions, active, pending FROM users LIMIT 1");
    out.users_query = "ok";
  } catch (err) {
    out.users_query = "erro";
    out.code = code(err);
  }
  // Buscas da Meta/Google salvas: quantas, idade e quanto tempo levou montar (agregado, sem dados).
  try {
    out.snapshots = await query(
      `SELECT split_part(key, '|', 1) AS kind, count(*)::int AS n,
              round(avg(extract(epoch from now() - fetched_at)))::int AS avg_age_s,
              round(avg(build_ms))::int AS avg_build_ms, max(build_ms)::int AS max_build_ms,
              round(avg(length(data::text)) / 1024)::int AS avg_kb, count(*) FILTER (WHERE partial)::int AS partial
       FROM data_snapshots WHERE fetched_at > now() - interval '1 day' GROUP BY 1`,
    );
  } catch (err) {
    out.snapshots = `erro: ${String((err as Error)?.message ?? err).slice(0, 200)}`;
  }
  // Ajuste automático do schema: roda (uma vez por instância) e mostra a última falha, se houver.
  await ensureSchema().catch(() => undefined);
  out.schema_error = lastSchemaError;
  // Google Ads: uma consulta leve (gasto de ontem) num cliente, para ver a mensagem de erro da API.
  try {
    const [c] = await query<{ google_ads_customer_id: string }>(
      "SELECT google_ads_customer_id FROM clients WHERE active AND google_ads_customer_id IS NOT NULL ORDER BY id LIMIT 1",
    );
    if (c) {
      const y = addDays(todayIso(), -1);
      const t0 = Date.now();
      await googleDailySpend(c.google_ads_customer_id, { start: y, end: y });
      out.google_ads = `ok (${Date.now() - t0} ms)`;
    }
  } catch (err) {
    out.google_ads = `erro: ${String((err as Error)?.message ?? err).slice(0, 300)}`;
  }
  return NextResponse.json(out);
}
