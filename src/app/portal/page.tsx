import type { Metadata } from "next";
import { queryOne } from "@/lib/db";
import { addDays, daysBetween, isIsoDate, todayIso } from "@/lib/dates";
import { getLiveData } from "@/lib/report/live";
import { portalClients, requirePortalUser } from "@/lib/portal-auth";
import { SECTIONS, type ReportLayout, type SectionKey } from "@/lib/report-template";
import { portalLogoutAction } from "@/lib/actions/portal";
import DashboardToolbar from "@/components/DashboardToolbar";
import DataFreshness from "@/components/DataFreshness";
import ReportView from "@/components/report/ReportView";
import AppearancePicker from "@/components/AppearancePicker";
import Logo from "@/components/Logo";
import type { ClientRow } from "@/lib/types";

export const dynamic = "force-dynamic";
/** Consulta ao vivo das plataformas pode passar do tempo padrão da Vercel (mesmo limite do dashboard interno). */
export const maxDuration = 120;
export const metadata: Metadata = { title: "Portal do cliente", robots: { index: false, follow: false } };

const CLIENT_COLS =
  "id, name, meta_ad_account_id, meta_conversion_action, google_ads_customer_id, ga4_property_id, active";

type Search = Promise<{ client?: string; start?: string; end?: string }>;

function resolveRange(start: string | undefined, end: string | undefined, today: string) {
  const fallback = { start: addDays(today, -29), end: today };
  if (!start || !end || !isIsoDate(start) || !isIsoDate(end)) return fallback;
  if (start > end || end > today || daysBetween({ start, end }) > 366) return fallback;
  return { start, end };
}

/**
 * Portal do cliente: só visualização do dashboard dos clientes liberados para a conta, com as seções permitidas.
 * Pode navegar entre datas; sem comparação com período anterior e sem nenhuma edição.
 */
export default async function PortalPage({ searchParams }: { searchParams: Search }) {
  const user = await requirePortalUser();
  const sp = await searchParams;
  const today = todayIso();
  const { start, end } = resolveRange(sp.start, sp.end, today);
  const clients = await portalClients(user.id);

  const requested = Number(sp.client);
  const current = clients.find((c) => c.id === requested) ?? clients[0];

  let body: React.ReactNode;
  if (!current) {
    body = (
      <div className="card">
        <p className="muted" style={{ margin: 0 }}>
          Nenhum dashboard liberado para a sua conta ainda. Assim que a equipe liberar, ele aparece aqui.
        </p>
      </div>
    );
  } else {
    const client = await queryOne<ClientRow>(`SELECT ${CLIENT_COLS} FROM clients WHERE id = $1`, [current.id]);
    let live: Awaited<ReturnType<typeof getLiveData>> | null = null;
    let failed: string | null = null;
    try {
      // Nunca força a consulta às plataformas: usa o cache compartilhado com o dashboard interno.
      live = client ? await getLiveData(client, { start, end }, false) : null;
    } catch (err) {
      console.error("[portal] falha ao carregar dados", err);
      failed = "Não foi possível carregar os dados agora. Tente de novo em alguns instantes.";
    }
    const allowed = new Set<string>(current.sections);
    const layout: ReportLayout = {
      cards: [],
      sections: Object.fromEntries(SECTIONS.map((s) => [s.key, allowed.has(s.key)])) as Record<SectionKey, boolean>,
    };
    body = (
      <>
        <DashboardToolbar clients={clients.map(({ id, name }) => ({ id, name }))} clientId={current.id}
          start={start} end={end} today={today} refreshable={false} />
        {failed && <p className="notice err" role="alert">{failed}</p>}
        {live && (
          <>
            <div className="row no-print">
              <DataFreshness fetchedAt={live.fetchedAt} refreshing={live.refreshing} source="Meta, Google, GA4 e Sellbot" />
            </div>
            <ReportView data={live.data} analysis={null} template={layout} collapsible compare={false} />
          </>
        )}
      </>
    );
  }

  return (
    <main className="public-shell stack portal">
      <header className="row between portal-bar no-print">
        <Logo height={30} />
        <div className="row">
          <span className="muted small">{user.name}</span>
          <AppearancePicker />
          <form action={portalLogoutAction}>
            <button className="btn" type="submit">Sair</button>
          </form>
        </div>
      </header>
      {body}
    </main>
  );
}
