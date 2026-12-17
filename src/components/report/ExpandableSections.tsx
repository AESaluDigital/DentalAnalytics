import { dec, int, money, pct } from "@/lib/format";
import { EMPTY_ADS, adsKpis, ratio, sumAds } from "@/lib/metrics";
import { adCampaignKeys, entryStats, trackedMatcher } from "@/lib/crm-tracking";
import type { MetricKey } from "@/lib/metric-help";
import type { AdsMetrics, AdsPlatformData, AdsTotals, PlatformResult, ReportData } from "@/lib/types";
import Collapsible, { type HeadMetric } from "./Collapsible";
import CrmExpandable, { type SpendRef } from "./CrmExpandable";
import { KpiGrid, type KpiItem as Kpi } from "./Kpi";
import MainChart from "./MainChart";
import { TopCreatives, TopKeywords } from "./TopLists";

/**
 * Resumo por canal em seções expansíveis (começam recolhidas, com as métricas básicas no cabeçalho):
 * geral, Meta Ads, Google Ads e CRM. Mídia paga conta só as campanhas ativas no período (com entrega).
 */

const COLORS = { meta: "var(--series-1)", googleAds: "var(--series-2)", crm: "#00A86B" };

const isActive = (c: Pick<AdsMetrics, "spend" | "impressions">) => c.spend > 0 || c.impressions > 0;

/** Métricas básicas, sem comparação com o período anterior. */
function adsItems(cur: AdsTotals, currency: string, clicks: { label: string; help: MetricKey }): Kpi[] {
  const k = adsKpis(cur);
  return [
    { label: "Valor investido", help: "spend", value: money(cur.spend, currency) },
    { label: "Conversões", help: "conversions", value: dec(cur.conversions) },
    { label: "CPL", help: "cpl", value: money(k.cpa, currency) },
    { label: "% conversão", help: "conversionRate", value: pct(k.conversionRate, 2) },
    { label: clicks.label, help: clicks.help, value: int(cur.clicks) },
    { label: "CTR", help: "ctr", value: pct(k.ctr, 2) },
  ];
}

/** As mesmas métricas básicas, para o cabeçalho recolhido. */
const headOf = (items: Kpi[]): HeadMetric[] => items.map((k) => ({ label: k.label, value: k.value }));

function activeNote(n: number, conversionLabel?: string) {
  return (
    <p className="muted small" style={{ margin: 0 }}>
      {int(n)} campanha{n === 1 ? "" : "s"} ativa{n === 1 ? "" : "s"} no período (com investimento ou impressões).
      {conversionLabel ? ` Conversão: ${conversionLabel}.` : ""}
    </p>
  );
}

function Failed({ title, color, result }: { title: string; color: string; result: PlatformResult<unknown> }) {
  if (result.status !== "error") return null;
  return (
    <Collapsible title={title} color={color} note="⚠ dados indisponíveis">
      <p className="error" role="status" style={{ margin: 0 }}>⚠ Não foi possível obter os dados: {result.message}</p>
    </Collapsible>
  );
}

/* ---------- 1. Geral ---------- */

export function ExpandablePaid({ data }: { data: ReportData }) {
  const paid = [
    data.meta.status === "ok" ? { key: "meta", label: "Meta Ads", p: data.meta.data } : null,
    data.googleAds.status === "ok" ? { key: "googleAds", label: "Google Ads", p: data.googleAds.data } : null,
  ].filter((x): x is { key: string; label: string; p: AdsPlatformData } => x !== null);
  if (!paid.length) return null;
  const currency = paid[0].p.currency;
  if (paid.some((x) => x.p.currency !== currency)) {
    return (
      <Collapsible title="Geral — mídia paga" note="moedas diferentes">
        <p className="muted" style={{ margin: 0 }}>Os canais usam moedas diferentes; o resultado somado não é exibido. Veja cada canal abaixo.</p>
      </Collapsible>
    );
  }
  const cur = paid.reduce((a, x) => sumAds(a, x.p.totals), EMPTY_ADS);
  const active = paid.reduce((a, x) => a + x.p.campaigns.filter(isActive).length, 0);
  const failed = [data.meta, data.googleAds].some((r) => r.status === "error");
  const items = adsItems(cur, currency, { label: "Cliques", help: "clicks" });
  return (
    <Collapsible title={`Geral — ${paid.map((x) => x.label).join(" + ")}`} metrics={headOf(items)}>
      {activeNote(active)}
      {failed && <p className="notice err small" role="status" style={{ margin: 0 }}>⚠ Um dos canais não respondeu; o total mostra só os canais disponíveis.</p>}
      <KpiGrid items={items} />
      <MainChart currency={currency} channels={paid.map((x) => ({ key: x.key, label: x.label, daily: x.p.daily }))} />
    </Collapsible>
  );
}

/* ---------- 2. Meta Ads ---------- */

export function ExpandableMeta({ data }: { data: ReportData }) {
  if (data.meta.status !== "ok") return <Failed title="Meta Ads" color={COLORS.meta} result={data.meta} />;
  const p = data.meta.data;
  const items = adsItems(p.totals, p.currency, { label: "Cliques no link", help: "linkClicks" });
  return (
    <Collapsible title="Meta Ads" color={COLORS.meta} metrics={headOf(items)}>
      {activeNote(p.campaigns.filter(isActive).length, p.conversionLabel)}
      <KpiGrid items={items} />
      <MainChart currency={p.currency} channels={[{ key: "meta", label: "Meta Ads", daily: p.daily }]} />
      <TopCreatives ads={p.metaBreakdown?.ads} currency={p.currency} />
    </Collapsible>
  );
}

/* ---------- 3. Google Ads ---------- */

export function ExpandableGoogle({ data }: { data: ReportData }) {
  if (data.googleAds.status !== "ok") return <Failed title="Google Ads" color={COLORS.googleAds} result={data.googleAds} />;
  const p = data.googleAds.data;
  const items = adsItems(p.totals, p.currency, { label: "Cliques", help: "clicks" });
  return (
    <Collapsible title="Google Ads" color={COLORS.googleAds} metrics={headOf(items)}>
      {activeNote(p.campaigns.filter(isActive).length, p.conversionLabel)}
      <KpiGrid items={items} />
      <MainChart currency={p.currency} channels={[{ key: "googleAds", label: "Google Ads", daily: p.daily }]} />
      <TopKeywords keywords={p.breakdown?.keywords} currency={p.currency}
        campaigns={Object.fromEntries(p.campaigns.map((c) => [c.id, c.name]))}
        groups={Object.fromEntries((p.breakdown?.adGroups ?? []).map((g) => [g.id, g.name]))} />
    </Collapsible>
  );
}

/* ---------- 4. CRM ---------- */

/** Soma o investimento de itens com o mesmo nome (ex.: a mesma palavra-chave em vários grupos). */
function byName(rows: { name: string; spend: number }[], platform: string): SpendRef[] {
  const m = new Map<string, SpendRef>();
  for (const r of rows) {
    const k = r.name.trim().toLowerCase();
    const x = m.get(k);
    if (x) x.spend += r.spend;
    else m.set(k, { name: r.name.trim(), platform, spend: r.spend });
  }
  return [...m.values()];
}

export function ExpandableCrm({ data }: { data: ReportData }) {
  const r = data.sellbot;
  if (!r || r.status === "not_configured") return null;
  if (r.status === "error") return <Failed title="CRM — Sellbot" color={COLORS.crm} result={r} />;
  if (r.data.v !== 2) {
    return (
      <Collapsible title="CRM — Sellbot" color={COLORS.crm} note="formato antigo">
        <p className="muted" style={{ margin: 0 }}>Este relatório usa o formato antigo das vendas. Gere um novo relatório para ver esta seção.</p>
      </Collapsible>
    );
  }

  const paid = [data.meta, data.googleAds].flatMap((x) => (x.status === "ok" ? [x.data] : []));
  const currency = paid[0]?.currency ?? "BRL";
  const same = paid.every((p) => p.currency === currency);
  const adSpend = paid.length && same ? paid.reduce((a, p) => a + p.totals.spend, 0) : null;
  const google = data.googleAds.status === "ok" ? data.googleAds.data : null;
  const keywords = byName((google?.breakdown?.keywords ?? []).map((k) => ({ name: k.text, spend: k.spend })), "Google Ads");

  // Métricas básicas do cabeçalho: visão Global (funis que entram na soma).
  const entries = r.data.pipelines.filter((p) => p.inGlobal).flatMap((p) => p.entries);
  const won = entries.filter((e) => e.status === "won");
  const revenue = won.reduce((a, e) => a + e.value, 0);
  const campaigns = adCampaignKeys(data);
  const tracked = entryStats(entries.filter(trackedMatcher(campaigns)));
  const metrics: HeadMetric[] = [
    ...(adSpend !== null ? [{ label: "Valor investido", value: money(adSpend, currency) }] : []),
    { label: "Leads (total)", value: int(entries.length) },
    { label: "Leads rastreados (campanha)", value: int(tracked.leads) },
    ...(adSpend !== null ? [{ label: "CPL", value: money(ratio(adSpend, entries.length), currency) }] : []),
    { label: "Faturamento (total)", value: money(revenue, currency) },
    { label: "Faturamento rastreado", value: money(tracked.wonValue, currency) },
    { label: "Ticket médio", value: money(ratio(revenue, won.length), currency) },
  ];

  return (
    <Collapsible title="CRM — Sellbot" color={COLORS.crm} metrics={metrics}>
      <CrmExpandable data={r.data} range={data.range} currency={currency} adSpend={adSpend} keywords={keywords} campaigns={campaigns} />
    </Collapsible>
  );
}
