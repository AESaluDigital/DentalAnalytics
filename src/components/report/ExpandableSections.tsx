import { dec, int, money, pct } from "@/lib/format";
import { EMPTY_ADS, adsKpis, delta, sumAds } from "@/lib/metrics";
import type { MetricKey } from "@/lib/metric-help";
import type { AdsMetrics, AdsPlatformData, AdsTotals, PlatformResult, ReportData } from "@/lib/types";
import Collapsible from "./Collapsible";
import CrmExpandable, { type SpendRef } from "./CrmExpandable";
import GoogleAdsDrilldown from "./GoogleAdsDrilldown";
import { KpiGrid, type Kpi } from "./Kpi";
import MainChart from "./MainChart";
import MetaAdsDrilldown from "./MetaAdsDrilldown";

/**
 * Resumo por canal em seções expansíveis (começam recolhidas): geral, Meta Ads, Google Ads e CRM.
 * Mídia paga conta só as campanhas ativas no período (com entrega: investimento ou impressões).
 */

const COLORS = { meta: "var(--series-1)", googleAds: "var(--series-2)", crm: "#00A86B" };

const isActive = (c: Pick<AdsMetrics, "spend" | "impressions">) => c.spend > 0 || c.impressions > 0;

function adsItems(cur: AdsTotals, prev: AdsTotals, currency: string, clicks: { label: string; help: MetricKey }): Kpi[] {
  const k = adsKpis(cur);
  const kp = adsKpis(prev);
  return [
    { label: "Valor investido", help: "spend", value: money(cur.spend, currency), change: delta(cur.spend, prev.spend) },
    { label: "Conversões", help: "conversions", value: dec(cur.conversions), change: delta(cur.conversions, prev.conversions) },
    { label: "CPL", help: "cpl", value: money(k.cpa, currency), change: delta(k.cpa, kp.cpa), lowerIsBetter: true },
    { label: "% conversão", help: "conversionRate", value: pct(k.conversionRate, 2), change: delta(k.conversionRate, kp.conversionRate) },
    { label: clicks.label, help: clicks.help, value: int(cur.clicks), change: delta(cur.clicks, prev.clicks) },
    { label: "CTR", help: "ctr", value: pct(k.ctr, 2), change: delta(k.ctr, kp.ctr) },
  ];
}

/** Números principais no cabeçalho (visíveis com a seção recolhida). */
function headline(t: AdsTotals, currency: string): string {
  return `${money(t.spend, currency)} · ${dec(t.conversions)} conv. · CPL ${money(adsKpis(t).cpa, currency)}`;
}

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
    <Collapsible title={title} color={color} summary="⚠ dados indisponíveis">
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
      <Collapsible title="Geral — mídia paga">
        <p className="muted" style={{ margin: 0 }}>Os canais usam moedas diferentes; o resultado somado não é exibido. Veja cada canal abaixo.</p>
      </Collapsible>
    );
  }
  const cur = paid.reduce((a, x) => sumAds(a, x.p.totals), EMPTY_ADS);
  const prev = paid.reduce((a, x) => sumAds(a, x.p.previousTotals), EMPTY_ADS);
  const active = paid.reduce((a, x) => a + x.p.campaigns.filter(isActive).length, 0);
  const failed = [data.meta, data.googleAds].some((r) => r.status === "error");
  return (
    <Collapsible title={`Geral — ${paid.map((x) => x.label).join(" + ")}`} summary={headline(cur, currency)}>
      {activeNote(active)}
      {failed && <p className="notice err small" role="status" style={{ margin: 0 }}>⚠ Um dos canais não respondeu; o total mostra só os canais disponíveis.</p>}
      <KpiGrid items={adsItems(cur, prev, currency, { label: "Cliques", help: "clicks" })} />
      <MainChart currency={currency} channels={paid.map((x) => ({ key: x.key, label: x.label, daily: x.p.daily }))} />
    </Collapsible>
  );
}

/* ---------- 2. Meta Ads ---------- */

export function ExpandableMeta({ data }: { data: ReportData }) {
  if (data.meta.status !== "ok") return <Failed title="Meta Ads" color={COLORS.meta} result={data.meta} />;
  const p = data.meta.data;
  const active = p.campaigns.filter(isActive);
  return (
    <Collapsible title="Meta Ads" color={COLORS.meta} summary={headline(p.totals, p.currency)}>
      {activeNote(active.length, p.conversionLabel)}
      <KpiGrid items={adsItems(p.totals, p.previousTotals, p.currency, { label: "Cliques no link", help: "linkClicks" })} />
      <MainChart currency={p.currency} channels={[{ key: "meta", label: "Meta Ads", daily: p.daily }]} />
      <h3 className="chart-title" style={{ margin: 0 }}>Campanhas › conjuntos › anúncios</h3>
      <MetaAdsDrilldown campaigns={active} breakdown={p.metaBreakdown} currency={p.currency} totalSpend={p.totals.spend}
        hasValue={false} compact />
    </Collapsible>
  );
}

/* ---------- 3. Google Ads ---------- */

export function ExpandableGoogle({ data }: { data: ReportData }) {
  if (data.googleAds.status !== "ok") return <Failed title="Google Ads" color={COLORS.googleAds} result={data.googleAds} />;
  const p = data.googleAds.data;
  const active = p.campaigns.filter(isActive);
  return (
    <Collapsible title="Google Ads" color={COLORS.googleAds} summary={headline(p.totals, p.currency)}>
      {activeNote(active.length, p.conversionLabel)}
      <KpiGrid items={adsItems(p.totals, p.previousTotals, p.currency, { label: "Cliques", help: "clicks" })} />
      <MainChart currency={p.currency} channels={[{ key: "googleAds", label: "Google Ads", daily: p.daily }]} />
      <h3 className="chart-title" style={{ margin: 0 }}>Campanhas › grupos › palavras-chave</h3>
      <GoogleAdsDrilldown campaigns={active} breakdown={p.breakdown} currency={p.currency} totalSpend={p.totals.spend}
        hasValue={false} compact />
    </Collapsible>
  );
}

/* ---------- 4. CRM ---------- */

/** Soma o investimento de itens com o mesmo nome (ex.: a mesma palavra-chave em vários grupos). */
function byName(rows: { name: string; id?: string; spend: number }[], platform: string): SpendRef[] {
  const m = new Map<string, SpendRef>();
  for (const r of rows) {
    const k = r.name.trim().toLowerCase();
    const x = m.get(k);
    if (x) x.spend += r.spend;
    else m.set(k, { name: r.name.trim(), id: r.id, platform, spend: r.spend });
  }
  return [...m.values()];
}

export function ExpandableCrm({ data }: { data: ReportData }) {
  const r = data.sellbot;
  if (!r || r.status === "not_configured") return null;
  if (r.status === "error") return <Failed title="CRM — Sellbot" color={COLORS.crm} result={r} />;
  if (r.data.v !== 2) {
    return (
      <Collapsible title="CRM — Sellbot" color={COLORS.crm}>
        <p className="muted" style={{ margin: 0 }}>Este relatório usa o formato antigo das vendas. Gere um novo relatório para ver esta seção.</p>
      </Collapsible>
    );
  }

  const paid = [data.meta, data.googleAds].flatMap((x) => (x.status === "ok" ? [x.data] : []));
  const currency = paid[0]?.currency ?? "BRL";
  const same = paid.every((p) => p.currency === currency);
  const adSpend = paid.length && same ? paid.reduce((a, p) => a + p.totals.spend, 0) : null;
  const adSpendPrev = paid.length && same ? paid.reduce((a, p) => a + p.previousTotals.spend, 0) : null;

  const meta = data.meta.status === "ok" ? data.meta.data : null;
  const google = data.googleAds.status === "ok" ? data.googleAds.data : null;
  const campaigns: SpendRef[] = [
    ...(meta?.campaigns.filter(isActive).map((c) => ({ id: c.id, name: c.name, platform: "Meta Ads", spend: c.spend })) ?? []),
    ...(google?.campaigns.filter(isActive).map((c) => ({ id: c.id, name: c.name, platform: "Google Ads", spend: c.spend })) ?? []),
  ];
  const keywords = byName((google?.breakdown?.keywords ?? []).map((k) => ({ name: k.text, spend: k.spend })), "Google Ads");
  const ads = byName((meta?.metaBreakdown?.ads ?? []).map((a) => ({ name: a.name, id: a.id, spend: a.spend })), "Meta Ads");

  const entries = r.data.pipelines.filter((p) => p.inGlobal).flatMap((p) => p.entries);
  const won = entries.filter((e) => e.status === "won");
  const revenue = won.reduce((a, e) => a + e.value, 0);
  const summary = `${int(entries.length)} leads${adSpend !== null ? ` · CPL ${money(entries.length ? adSpend / entries.length : null, currency)}` : ""} · faturamento ${money(revenue, currency)}`;

  return (
    <Collapsible title="CRM — Sellbot" color={COLORS.crm} summary={summary}>
      <CrmExpandable data={r.data} currency={currency} adSpend={adSpend} adSpendPrev={adSpendPrev}
        campaigns={campaigns} keywords={keywords} ads={ads} />
    </Collapsible>
  );
}
