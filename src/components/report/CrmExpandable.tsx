"use client";

import { useMemo, useState } from "react";
import { int, money, pct } from "@/lib/format";
import { delta, ratio } from "@/lib/metrics";
import type { SellbotData, SellbotEntry, SellbotPipelineData } from "@/lib/types";
import { KpiGrid, type Kpi } from "./Kpi";
import UtmTree from "./UtmTree";

const OPEN_COLOR = "#00A86B";
const WON_COLOR = "var(--series-3)";
const LOST_COLOR = "var(--bad)";

/** Algo pago no relatório (campanha, palavra-chave ou anúncio) para cruzar com a origem do lead. */
export interface SpendRef {
  id?: string;
  name: string;
  /** Ex.: "Meta Ads", "Google Ads". */
  platform?: string;
  spend: number;
}

interface Props {
  data: SellbotData;
  currency: string;
  /** Investimento em anúncios (Meta + Google) no período e no anterior; null sem mídia paga. */
  adSpend: number | null;
  adSpendPrev: number | null;
  campaigns: SpendRef[];
  keywords: SpendRef[];
  ads: SpendRef[];
}

type Tab = "campaigns" | "utms" | "keywords" | "ads";

const TABS: { key: Tab; label: string }[] = [
  { key: "campaigns", label: "Campanhas" },
  { key: "utms", label: "UTMs" },
  { key: "keywords", label: "Palavras-chave" },
  { key: "ads", label: "Anúncios" },
];

const norm = (s: string) => s.trim().toLowerCase();

interface OriginRow {
  key: string;
  label: string;
  sub?: string;
  leads: number;
  won: number;
  value: number;
  /** Investimento quando a origem bate com uma campanha/palavra-chave/anúncio do relatório. */
  spend: number | null;
}

/** Índice por nome e, para itens da Meta, também pelo ID (IDs de plataformas diferentes podem coincidir). */
function indexRefs(refs: SpendRef[]): Map<string, SpendRef> {
  const m = new Map<string, SpendRef>();
  for (const r of refs) {
    if (r.id && r.platform === "Meta Ads") m.set(`meta-id:${norm(r.id)}`, r);
    if (!m.has(norm(r.name))) m.set(norm(r.name), r);
  }
  return m;
}

/** O que o lead traz sobre a origem: ID da Meta (quando veio pelo Lead Ads) e nomes (UTM, campanha). */
interface OriginOf {
  metaId?: string | null;
  names: (string | null)[];
}

/**
 * Agrupa os leads por origem. Quando a origem bate com algo pago do relatório (pelo ID ou nome),
 * os leads se juntam nesse item e ganham investimento e CPL.
 */
function groupOrigin(entries: SellbotEntry[], originOf: (e: SellbotEntry) => OriginOf, refs: SpendRef[]): OriginRow[] {
  const index = indexRefs(refs);
  const rows = new Map<string, OriginRow>();
  for (const e of entries) {
    const o = originOf(e);
    const metaId = o.metaId?.trim() || null;
    const names = o.names.filter((v): v is string => Boolean(v?.trim())).map((v) => v.trim());
    if (!metaId && !names.length) continue;
    const ref = (metaId ? index.get(`meta-id:${norm(metaId)}`) : undefined) ?? names.map((v) => index.get(norm(v))).find(Boolean) ?? null;
    const fallback = names.length ? names[names.length - 1] : `Campanha da Meta ${metaId}`;
    const key = ref ? `ref:${ref.platform ?? ""}:${ref.id ?? norm(ref.name)}` : norm(fallback);
    const row = rows.get(key) ?? {
      key,
      label: ref ? ref.name : fallback,
      sub: ref?.platform,
      leads: 0,
      won: 0,
      value: 0,
      spend: ref ? ref.spend : null,
    };
    row.leads++;
    if (e.status === "won") {
      row.won++;
      row.value += e.value;
    }
    rows.set(key, row);
  }
  return [...rows.values()].sort((a, b) => b.leads - a.leads || b.value - a.value);
}

function OriginTable({ rows, head, currency, missing, missingText }: {
  rows: OriginRow[];
  head: string;
  currency: string;
  /** Leads sem esta informação. */
  missing: number;
  missingText: string;
}) {
  const withSpend = rows.some((r) => r.spend !== null);
  return (
    <div className="stack" style={{ gap: 8 }}>
      {rows.length === 0 ? <p className="muted" style={{ margin: 0 }}>Nenhum lead com {missingText} no período.</p> : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{head}</th>
                <th className="num">Leads</th>
                <th className="num">Vendas</th>
                <th className="num">Conv.</th>
                <th className="num">Faturamento</th>
                {withSpend && <th className="num">Investimento</th>}
                {withSpend && <th className="num">CPL</th>}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key}>
                  <td className="name">
                    {r.label}
                    {r.sub && <span className="tree-count">{r.sub}</span>}
                  </td>
                  <td className="num">{int(r.leads)}</td>
                  <td className="num">{int(r.won)}</td>
                  <td className="num">{pct(ratio(r.won, r.leads), 1)}</td>
                  <td className="num">{money(r.value, currency)}</td>
                  {withSpend && <td className="num">{r.spend === null ? "—" : money(r.spend, currency)}</td>}
                  {withSpend && <td className="num">{r.spend === null ? "—" : money(ratio(r.spend, r.leads), currency)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {missing > 0 && (
        <p className="muted small" style={{ margin: 0 }}>ⓘ {int(missing)} lead{missing > 1 ? "s" : ""} sem {missingText}.</p>
      )}
    </div>
  );
}

function StageTable({ pipeline, currency }: { pipeline: SellbotPipelineData; currency: string }) {
  const total = (s: { count: number; won?: number; lost?: number }) => s.count + (s.won ?? 0) + (s.lost ?? 0);
  const max = Math.max(1, ...pipeline.stages.map(total));
  const sum = pipeline.stages.reduce(
    (a, s) => ({ open: a.open + s.count, won: a.won + (s.won ?? 0), lost: a.lost + (s.lost ?? 0) }),
    { open: 0, won: 0, lost: 0 },
  );
  if (!pipeline.stages.length) return <p className="muted" style={{ margin: 0 }}>Etapas indisponíveis neste funil.</p>;
  const seg = (n: number) => `${(n / max) * 100}%`;
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Etapa</th>
            <th className="st-bar-col" aria-label="Distribuição" />
            <th className="num">Abertos</th>
            <th className="num">Fechados (ganhos)</th>
            <th className="num">Perdidos</th>
            <th className="num">Total</th>
          </tr>
        </thead>
        <tbody>
          {pipeline.stages.map((s) => (
            <tr key={s.id} title={`${s.name}: ${int(s.count)} em aberto (${money(s.value, currency)})`}>
              <td className="name">{s.name}</td>
              <td>
                <span className="funnel-bar funnel-stack" style={{ height: 12 }} aria-hidden>
                  {s.count > 0 && <span style={{ width: seg(s.count), background: OPEN_COLOR }} />}
                  {(s.won ?? 0) > 0 && <span style={{ width: seg(s.won ?? 0), background: WON_COLOR }} />}
                  {(s.lost ?? 0) > 0 && <span style={{ width: seg(s.lost ?? 0), background: LOST_COLOR }} />}
                </span>
              </td>
              <td className="num">{int(s.count)}</td>
              <td className="num">{int(s.won ?? 0)}</td>
              <td className="num">{int(s.lost ?? 0)}</td>
              <td className="num"><strong>{int(total(s))}</strong></td>
            </tr>
          ))}
          <tr className="funnel-total">
            <td className="name"><strong>Total</strong></td>
            <td />
            <td className="num"><strong>{int(sum.open)}</strong></td>
            <td className="num"><strong>{int(sum.won)}</strong></td>
            <td className="num"><strong>{int(sum.lost)}</strong></td>
            <td className="num"><strong>{int(sum.open + sum.won + sum.lost)}</strong></td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

/** Corpo da seção CRM do resumo por canal: indicadores, origem dos leads e etapas do funil. */
export default function CrmExpandable({ data, currency, adSpend, adSpendPrev, campaigns, keywords, ads }: Props) {
  const global = useMemo(() => data.pipelines.filter((p) => p.inGlobal), [data.pipelines]);
  const [sel, setSel] = useState<string>("global");
  const [tab, setTab] = useState<Tab>("campaigns");
  const pipeline = data.pipelines.find((p) => p.id === sel) ?? null;
  const picked = useMemo(() => (pipeline ? [pipeline] : global), [pipeline, global]);

  const v = useMemo(() => {
    const entries = picked.flatMap((p) => p.entries);
    const won = entries.filter((e) => e.status === "won");
    const prev = picked.reduce((a, p) => ({ created: a.created + p.prev.created, won: a.won + p.prev.won, value: a.value + p.prev.wonValue }),
      { created: 0, won: 0, value: 0 });
    return { entries, leads: entries.length, won: won.length, value: won.reduce((a, e) => a + e.value, 0), prev };
  }, [picked]);

  const origin = useMemo(() => {
    const e = v.entries;
    return {
      campaigns: groupOrigin(e, (x) => ({ metaId: x.metaCampaignId, names: [x.utm.campaign, x.campaign] }), campaigns),
      noCampaign: e.filter((x) => !x.metaCampaignId && !x.utm.campaign?.trim() && !x.campaign?.trim()).length,
      keywords: groupOrigin(e, (x) => ({ names: [x.utm.term] }), keywords),
      noKeyword: e.filter((x) => !x.utm.term?.trim()).length,
      ads: groupOrigin(e, (x) => ({ names: [x.utm.content] }), ads),
      noAd: e.filter((x) => !x.utm.content?.trim()).length,
    };
  }, [v.entries, campaigns, keywords, ads]);

  const ticket = ratio(v.value, v.won);
  const cpl = adSpend === null ? null : ratio(adSpend, v.leads);
  const cplPrev = adSpendPrev === null ? null : ratio(adSpendPrev, v.prev.created);
  const items: Kpi[] = [
    ...(adSpend !== null
      ? [{ label: "Valor investido", help: "spendTotal" as const, value: money(adSpend, currency), change: delta(adSpend, adSpendPrev) }]
      : []),
    { label: "Leads", help: "crmLeads", value: int(v.leads), change: delta(v.leads, v.prev.created) },
    ...(adSpend !== null
      ? [{ label: "CPL", help: "crmCpl" as const, value: money(cpl, currency), change: delta(cpl, cplPrev), lowerIsBetter: true }]
      : []),
    { label: "Faturamento", help: "salesRevenue", value: money(v.value, currency), change: delta(v.value, v.prev.value) },
    { label: "Ticket médio", help: "ticket", value: money(ticket, currency), change: delta(ticket, ratio(v.prev.value, v.prev.won)) },
  ];

  const funnels = pipeline ? [pipeline] : global;

  return (
    <>
      <div className="row between">
        <p className="muted small" style={{ margin: 0 }}>
          Leads criados no período (data de criação).{adSpend !== null ? " Investimento = Meta Ads + Google Ads." : ""}
        </p>
        {data.pipelines.length > 1 && (
          <div className="seg" role="group" aria-label="Funil">
            <button type="button" className="btn" aria-pressed={sel === "global"} onClick={() => setSel("global")}>
              Global{global.length !== data.pipelines.length ? ` (${global.length} funis)` : ""}
            </button>
            {data.pipelines.map((p) => (
              <button key={p.id} type="button" className="btn" aria-pressed={sel === p.id} onClick={() => setSel(p.id)}>{p.name}</button>
            ))}
          </div>
        )}
      </div>

      <KpiGrid items={items} />

      <div className="stack" style={{ gap: 10 }}>
        <div className="row between">
          <h3 className="chart-title" style={{ margin: 0 }}>Origem dos leads</h3>
          <div className="seg small-seg no-print" role="group" aria-label="Origem dos leads">
            {TABS.map((t) => (
              <button key={t.key} type="button" className="btn" aria-pressed={tab === t.key} onClick={() => setTab(t.key)}>{t.label}</button>
            ))}
          </div>
        </div>
        {tab === "campaigns" && (
          <OriginTable rows={origin.campaigns} head="Campanha" currency={currency} missing={origin.noCampaign} missingText="campanha identificada" />
        )}
        {tab === "utms" && (v.entries.length ? <UtmTree entries={v.entries} currency={currency} /> : <p className="muted" style={{ margin: 0 }}>Nenhum lead no período.</p>)}
        {tab === "keywords" && (
          <OriginTable rows={origin.keywords} head="Palavra-chave (utm_term)" currency={currency} missing={origin.noKeyword} missingText="palavra-chave (utm_term)" />
        )}
        {tab === "ads" && (
          <OriginTable rows={origin.ads} head="Anúncio (utm_content)" currency={currency} missing={origin.noAd} missingText="anúncio identificado (utm_content)" />
        )}
        <p className="muted small" style={{ margin: 0 }}>
          Investimento e CPL aparecem quando a origem do lead bate (pelo ID ou nome) com uma campanha, palavra-chave ou anúncio deste relatório.
        </p>
      </div>

      <div className="stack" style={{ gap: 10 }}>
        <h3 className="chart-title" style={{ margin: 0 }}>Leads em cada etapa do funil</h3>
        <p className="muted small funnel-legend" style={{ margin: 0 }}>
          <span><i className="funnel-dot" style={{ background: OPEN_COLOR }} aria-hidden />abertos: parados na etapa</span>{" "}
          <span><i className="funnel-dot" style={{ background: WON_COLOR }} aria-hidden />fechados: ganhos nesta etapa</span>{" "}
          <span><i className="funnel-dot" style={{ background: LOST_COLOR }} aria-hidden />perdidos nesta etapa</span>
        </p>
        {funnels.length === 0 && <p className="muted" style={{ margin: 0 }}>Nenhum funil no CRM.</p>}
        {funnels.map((p) => (
          <div key={p.id} className="stack" style={{ gap: 6 }}>
            {funnels.length > 1 && <strong>{p.name}</strong>}
            <StageTable pipeline={p} currency={currency} />
          </div>
        ))}
      </div>
      {data.notes.map((n) => <p key={n} className="muted small" style={{ margin: 0 }}>ⓘ {n}</p>)}
    </>
  );
}
