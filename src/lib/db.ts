import "server-only";
import { Pool, types, type QueryResultRow } from "pg";
import { env } from "./env";

// Colunas DATE voltam como "YYYY-MM-DD" (evita deslocamento de fuso).
types.setTypeParser(1082, (v: string) => v);

declare global {
  // eslint-disable-next-line no-var
  var __pgPool: Pool | undefined;
}

/**
 * Na Vercel, o pooler do Supabase em modo SESSÃO (porta 5432) aceita só 15 conexões ao mesmo tempo, e cada instância
 * serverless (inclusive as congeladas) segura as suas: o limite estoura e o site para ("max clients reached in
 * session mode"). No modo TRANSAÇÃO (porta 6543, mesmo endereço) as conexões são compartilhadas — é o indicado
 * para serverless. Então, rodando na Vercel com o pooler do Supabase, usa a porta 6543.
 */
function connectionString(url: string): string {
  if (!process.env.VERCEL || process.env.DATABASE_POOL_MODE === "session") return url;
  try {
    const u = new URL(url);
    if (u.hostname.endsWith(".pooler.supabase.com") && (u.port === "5432" || u.port === "")) {
      u.port = "6543";
      return u.toString();
    }
  } catch {
    /* URL fora do padrão: usa como está */
  }
  return url;
}

function pool(): Pool {
  if (!globalThis.__pgPool) {
    const e = env();
    globalThis.__pgPool = new Pool({
      connectionString: connectionString(e.DATABASE_URL),
      ssl: e.DATABASE_SSL === "false" ? undefined : { rejectUnauthorized: e.DATABASE_SSL === "true" },
      max: process.env.VERCEL ? 2 : 10,
      // Na Vercel, solta logo as conexões paradas (instâncias congeladas não devem segurar vagas do banco).
      idleTimeoutMillis: process.env.VERCEL ? 5_000 : 10_000,
    });
  }
  return globalThis.__pgPool;
}

export async function query<T = QueryResultRow>(text: string, params: unknown[] = []): Promise<T[]> {
  const res = await pool().query(text, params);
  return res.rows as T[];
}

/**
 * Garante as mudanças de banco das versões recentes (mesmo SQL idempotente do db/schema.sql).
 * Roda uma vez por processo: o site funciona mesmo que o schema ainda não tenha sido aplicado no Supabase.
 */
let schemaReady: Promise<void> | undefined;
/** Última falha ao ajustar o schema (diagnóstico em /api/health). */
export let lastSchemaError: string | null = null;
const errMsg = (err: unknown) => String((err as Error)?.message ?? err).slice(0, 300);
const ATTENTION_TABLES = ["attention_comments", "attention_replies", "notifications"];
const ATTENTION_SQL = [
  `CREATE TABLE IF NOT EXISTS attention_comments (
    id SERIAL PRIMARY KEY,
    client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    author_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'dismissed')),
    closed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    closed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now())`,
  "CREATE INDEX IF NOT EXISTS attention_comments_client_idx ON attention_comments (client_id, status)",
  `CREATE TABLE IF NOT EXISTS attention_replies (
    id SERIAL PRIMARY KEY,
    comment_id INTEGER NOT NULL REFERENCES attention_comments(id) ON DELETE CASCADE,
    author_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now())`,
  "CREATE INDEX IF NOT EXISTS attention_replies_comment_idx ON attention_replies (comment_id, created_at)",
  `CREATE TABLE IF NOT EXISTS notifications (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    comment_id INTEGER REFERENCES attention_comments(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('reply', 'resolved', 'dismissed', 'reopened')),
    actor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    read_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now())`,
  "CREATE INDEX IF NOT EXISTS notifications_user_idx ON notifications (user_id, read_at, created_at DESC)",
];
export function ensureSchema(): Promise<void> {
  schemaReady ??= (async () => {
    // Só mexe no banco se algo estiver faltando: "ALTER TABLE ... IF NOT EXISTS" pede bloqueio EXCLUSIVO
    // da tabela mesmo quando a coluna já existe, e vários servidores ligando juntos travavam o login.
    let missing: { cols: string[]; tables: string[] };
    try {
      const rows = await query<{ kind: string; name: string }>(
        `SELECT 'col' AS kind, column_name AS name FROM information_schema.columns
           WHERE table_schema = current_schema() AND ((table_name = 'users' AND column_name IN ('permissions', 'pending'))
             OR (table_name = 'clients' AND column_name = 'report_template_id') OR (table_name = 'reports' AND column_name = 'template')
             OR (table_name = 'data_snapshots' AND column_name IN ('build_ms', 'spec', 'read_at')))
         UNION ALL
         SELECT 'table', table_name FROM information_schema.tables
           WHERE table_schema = current_schema() AND table_name IN ('sellbot_connections', 'client_budgets', 'attention_comments', 'attention_replies', 'notifications', 'report_templates', 'data_snapshots', 'api_usage', 'api_status', 'app_flags', 'portal_accounts', 'portal_access')`,
      );
      const have = new Set(rows.map((r) => `${r.kind}:${r.name}`));
      missing = {
        cols: ["permissions", "pending", "report_template_id", "template", "build_ms", "spec", "read_at"].filter((c) => !have.has(`col:${c}`)),
        tables: ["sellbot_connections", "client_budgets", "attention_comments", "attention_replies", "notifications", "report_templates", "data_snapshots", "api_usage", "api_status", "app_flags", "portal_accounts", "portal_access"].filter((t) => !have.has(`table:${t}`)),
      };
    } catch (err) {
      console.error("[db] não foi possível verificar o schema", err);
      lastSchemaError = `verificar: ${errMsg(err)}`;
      return;
    }
    if (!missing.cols.length && !missing.tables.length) return;

    let client: import("pg").PoolClient;
    try {
      client = await pool().connect();
    } catch (err) {
      console.error("[db] sem conexão para ajustar o schema", err);
      lastSchemaError = `conectar: ${errMsg(err)}`;
      schemaReady = undefined;
      return;
    }
    try {
      // Nunca segurar o site esperando bloqueio: se demorar, tenta de novo num próximo acesso.
      // Tudo numa transação (SET LOCAL): funciona também no pooler em modo transação do Supabase.
      await client.query("BEGIN");
      await client.query("SET LOCAL lock_timeout = '3s'");
      if (missing.cols.includes("permissions")) await client.query("ALTER TABLE users ADD COLUMN IF NOT EXISTS permissions TEXT[]");
      if (missing.cols.includes("pending")) await client.query("ALTER TABLE users ADD COLUMN IF NOT EXISTS pending BOOLEAN NOT NULL DEFAULT FALSE");
      if (missing.tables.includes("sellbot_connections")) await client.query(`CREATE TABLE IF NOT EXISTS sellbot_connections (
        client_id INTEGER PRIMARY KEY REFERENCES clients(id) ON DELETE CASCADE,
        token_encrypted TEXT NOT NULL,
        global_pipelines TEXT[],
        connected_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        connected_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
      if (missing.tables.includes("client_budgets")) await client.query(`CREATE TABLE IF NOT EXISTS client_budgets (
        client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
        month DATE NOT NULL,
        platform TEXT NOT NULL CHECK (platform IN ('meta', 'google', 'total')),
        amount NUMERIC(14, 2) NOT NULL CHECK (amount >= 0),
        updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        PRIMARY KEY (client_id, month, platform))`);
      // Pontos de atenção (comentários, respostas e notificações): mesmo SQL do db/schema.sql.
      if (missing.tables.some((t) => ATTENTION_TABLES.includes(t))) {
        for (const sql of ATTENTION_SQL) await client.query(sql);
      }
      // Modelos de relatório: mesmo SQL do db/schema.sql.
      if (missing.tables.includes("report_templates")) await client.query(`CREATE TABLE IF NOT EXISTS report_templates (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
        layout JSONB NOT NULL,
        created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
      if (missing.cols.includes("report_template_id")) {
        await client.query("ALTER TABLE clients ADD COLUMN IF NOT EXISTS report_template_id INTEGER REFERENCES report_templates(id) ON DELETE SET NULL");
      }
      if (missing.cols.includes("template")) await client.query("ALTER TABLE reports ADD COLUMN IF NOT EXISTS template JSONB");
      if (missing.tables.includes("data_snapshots")) await client.query(`CREATE TABLE IF NOT EXISTS data_snapshots (
        key TEXT PRIMARY KEY,
        data JSONB NOT NULL,
        partial BOOLEAN NOT NULL DEFAULT FALSE,
        fetched_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        refreshing_at TIMESTAMPTZ)`);
      if (missing.cols.includes("build_ms")) await client.query("ALTER TABLE data_snapshots ADD COLUMN IF NOT EXISTS build_ms INTEGER");
      if (missing.cols.includes("spec")) await client.query("ALTER TABLE data_snapshots ADD COLUMN IF NOT EXISTS spec JSONB");
      if (missing.cols.includes("read_at")) await client.query("ALTER TABLE data_snapshots ADD COLUMN IF NOT EXISTS read_at TIMESTAMPTZ");
      if (missing.tables.includes("api_usage")) await client.query(`CREATE TABLE IF NOT EXISTS api_usage (
        hour TIMESTAMPTZ NOT NULL,
        api TEXT NOT NULL,
        source TEXT NOT NULL,
        calls INTEGER NOT NULL DEFAULT 0,
        errors INTEGER NOT NULL DEFAULT 0,
        throttled INTEGER NOT NULL DEFAULT 0,
        blocked INTEGER NOT NULL DEFAULT 0,
        total_ms BIGINT NOT NULL DEFAULT 0,
        input_tokens BIGINT NOT NULL DEFAULT 0,
        output_tokens BIGINT NOT NULL DEFAULT 0,
        PRIMARY KEY (hour, api, source))`);
      if (missing.tables.includes("api_status")) await client.query(`CREATE TABLE IF NOT EXISTS api_status (
        api TEXT PRIMARY KEY,
        info JSONB NOT NULL DEFAULT '{}',
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
      if (missing.tables.includes("app_flags")) await client.query(`CREATE TABLE IF NOT EXISTS app_flags (
        key TEXT PRIMARY KEY,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
      // Portal do cliente: mesmo SQL do db/schema.sql.
      if (missing.tables.includes("portal_accounts")) await client.query(`CREATE TABLE IF NOT EXISTS portal_accounts (
        id SERIAL PRIMARY KEY,
        login TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        company TEXT,
        password_hash TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'inactive')),
        approved_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        approved_at TIMESTAMPTZ,
        last_login_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
      if (missing.tables.includes("portal_access")) await client.query(`CREATE TABLE IF NOT EXISTS portal_access (
        account_id INTEGER NOT NULL REFERENCES portal_accounts(id) ON DELETE CASCADE,
        client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
        sections TEXT[] NOT NULL,
        PRIMARY KEY (account_id, client_id))`);
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK").catch(() => undefined);
      console.error("[db] não foi possível garantir o schema", err);
      lastSchemaError = `ajustar (${[...missing.tables, ...missing.cols].join(", ")}): ${errMsg(err)}`;
      schemaReady = undefined; // tenta de novo no próximo acesso
    } finally {
      client.release();
    }
  })();
  return schemaReady;
}

/** Nome antigo, mantido por compatibilidade. */
export const ensureUserColumns = ensureSchema;

export async function queryOne<T = QueryResultRow>(text: string, params: unknown[] = []): Promise<T | null> {
  const rows = await query<T>(text, params);
  return rows[0] ?? null;
}
