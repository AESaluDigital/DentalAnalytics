import Link from "next/link";
import { can, requirePermission } from "@/lib/auth";
import { ensureSchema, query } from "@/lib/db";
import { formatDateBr, isIsoDate, todayIso } from "@/lib/dates";
import BulkReports from "@/components/BulkReports";
import ReportsTable from "@/components/ReportsTable";
import { env } from "@/lib/env";
import { listTemplates } from "@/lib/templates";

export const dynamic = "force-dynamic";
export const metadata = { title: "Relatórios" };
/** A geração (uma chamada por cliente) consulta as plataformas e a IA. */
export const maxDuration = 300;

interface Row {
  id: string;
  client_id: number;
  client: string;
  period_start: string;
  period_end: string;
  created_at: Date;
  author: string | null;
  has_analysis: boolean;
  share_token: string;
  share_expires_at: Date | null;
  share_revoked: boolean;
}

export default async function ReportsPage({ searchParams }: { searchParams: Promise<{ client?: string; start?: string; end?: string; template?: string }> }) {
  const user = await requirePermission("view_reports");
  const sp = await searchParams;
  const clientId = Number(sp.client);
  const filter = Number.isInteger(clientId) && clientId > 0 ? clientId : null;

  await ensureSchema();
  const [clients, reports, templates] = await Promise.all([
    query<{ id: number; name: string; active: boolean; has_accounts: boolean }>(
      `SELECT id, name, active,
              (meta_ad_account_id IS NOT NULL OR google_ads_customer_id IS NOT NULL OR ga4_property_id IS NOT NULL
               OR EXISTS (SELECT 1 FROM sellbot_connections s WHERE s.client_id = clients.id)) AS has_accounts
       FROM clients ORDER BY lower(name)`,
    ),
    query<Row>(
      `SELECT r.id, r.client_id, c.name AS client, r.period_start, r.period_end, r.created_at,
              u.name AS author, (r.analysis IS NOT NULL) AS has_analysis,
              r.share_token, r.share_expires_at, r.share_revoked
       FROM reports r JOIN clients c ON c.id = r.client_id LEFT JOIN users u ON u.id = r.created_by
       WHERE ($1::int IS NULL OR r.client_id = $1)
       ORDER BY r.created_at DESC LIMIT 200`,
      [filter],
    ),
    can(user, "export_reports") ? listTemplates() : Promise.resolve([]),
  ]);
  const tplParam = Number(sp.template);
  const canExport = can(user, "export_reports");
  const now = new Date();
  const rows = reports.map((r) => {
    const state = r.share_revoked ? "revogado" as const : r.share_expires_at && r.share_expires_at < now ? "expirado" as const : "ativo" as const;
    return {
      id: r.id,
      clientId: r.client_id,
      client: r.client,
      period: `${formatDateBr(r.period_start)} – ${formatDateBr(r.period_end)}`,
      createdAt: r.created_at.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" }),
      author: r.author,
      hasAnalysis: r.has_analysis,
      // Links só para quem pode compartilhar.
      shareUrl: canExport && state === "ativo" ? new URL(`/r/${r.share_token}`, env().APP_URL).toString() : null,
      shareState: state,
    };
  });

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <span className="eyebrow">Histórico</span>
          <h1>Relatórios</h1>
        </div>
        {can(user, "export_reports") && <Link className="btn" href="/reports/templates">Modelos de relatório</Link>}
      </div>

      {can(user, "export_reports") && (
        <BulkReports
          clients={clients.filter((c) => c.active).map((c) => ({ id: c.id, name: c.name, hasAccounts: c.has_accounts }))}
          today={todayIso()}
          initial={{
            clientId: filter,
            start: sp.start && isIsoDate(sp.start) ? sp.start : null,
            end: sp.end && isIsoDate(sp.end) ? sp.end : null,
            template: Number.isInteger(tplParam) && tplParam > 0 ? tplParam : null,
          }}
          templates={templates.map((t) => ({ id: t.id, name: t.name }))}
        />
      )}

      <div className="page-head">
        <h2>Relatórios gerados</h2>
      </div>

      <form className="card row" style={{ padding: 14 }}>
        <label className="sr-only" htmlFor="rep-client">Cliente</label>
        <select id="rep-client" name="client" defaultValue={filter ?? ""} style={{ flex: "1 1 260px" }}>
          <option value="">Todos os clientes</option>
          {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <button className="btn" type="submit">Filtrar</button>
      </form>

      <div className="card">
        <ReportsTable rows={rows} canExport={canExport} />
      </div>
    </div>
  );
}
