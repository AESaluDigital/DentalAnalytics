"use client";

import { useMemo, useState } from "react";
import { eachDay } from "@/lib/dates";
import { int, money, pct } from "@/lib/format";
import { ratio } from "@/lib/metrics";
import { entryStats, trackedMatcher, type CampaignKey } from "@/lib/crm-tracking";
import type { DateRange, SellbotData, SellbotEntry, SellbotPipelineData } from "@/lib/types";
import { DailyLineChart } from "./Charts";
import { KpiGrid, type KpiItem as Kpi } from "./Kpi";
import ServiceSection from "./ServiceSection";

const OPEN_COLOR = "#00A86B";
const WON_COLOR = "var(--series-3)";
const LOST_COLOR = "var(--bad)";

/** Algo pago no relatório (ex.: palavra-chave do Google) para cruzar com a origem do lead. */
export interface SpendRef {
  name: string;
  /** Ex.: "Google Ads". */
  platform?: string;
  spend: number;
}

interface Props {
  data: SellbotData;
  range: DateRange;
  currency: string;
  /** Investimento em anúncios (Meta + Google) no período; null sem mídia paga. */
  adSpend: number | null;
  keywords: SpendRef[];
  /** Campanhas de anúncio do relatório (Meta + Google), para separar os leads rastreados. */
  campaigns: CampaignKey[];
}

const norm = (s: string) => s.trim().toLowerCase();

interface KeywordRow {
  key: string;
  label: string;
  leads: number;
  won: number;
  value: number;
  /** Investimento quando a palavra-chave do lead bate com uma do Google Ads deste relatório. */
  spend: number | null;
}

/** Leads por palavra-chave (utm_term), com o investimento da palavra-chave do Google quando o texto bate. */
function byKeyword(entries: SellbotEntry[], refs: SpendRef[]): KeywordRow[] {
  const index = new Map(refs.map((r) => [norm(r.name), r]));
  const rows = new Map<string, KeywordRow>();
  for (const e of entries) {
    const term = e.utm.term?.trim();
    if (!term) continue;
    const key = norm(term);
    const ref = index.get(key);
    const row = rows.get(key) ?? { key, label: ref?.name ?? term, leads: 0, won: 0, value: 0, spend: ref ? ref.spend : null };
    row.leads++;
    if (e.status === "won") {
      row.won++;
      row.value += e.value;
    }
    rows.set(key, row);
  }
  return [...rows.values()].sort((a, b) => b.leads - a.leads || b.value - a.value);
}

function KeywordTable({ rows, currency, missing }: { rows: KeywordRow[]; currency: string; missing: number }) {
  const withSpend = rows.some((r) => r.spend !== null);
  return (
    <div className="stack" style={{ gap: 8 }}>
      {rows.length === 0 ? <p className="muted" style={{ margin: 0 }}>Nenhum lead com palavra-chave (utm_term) no período.</p> : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Palavra-chave (utm_term)</th>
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
                  <td className="name">{r.label}</td>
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
        <p className="muted small" style={{ margin: 0 }}>
          ⓘ {int(missing)} lead{missing > 1 ? "s" : ""} sem palavra-chave (utm_term).
          {withSpend ? " Investimento e CPL aparecem quando a palavra-chave bate com uma do Google Ads deste relatório." : ""}
        </p>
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

/** Corpo da seção CRM do resumo por canal: indicadores, entrada de leads por dia, palavras-chave e etapas do funil. */
export default function CrmExpandable({ data, range, currency, adSpend, keywords, campaigns }: Props) {
  const global = useMemo(() => data.pipelines.filter((p) => p.inGlobal), [data.pipelines]);
  const [sel, setSel] = useState<string>("global");
  const pipeline = data.pipelines.find((p) => p.id === sel) ?? null;
  const picked = useMemo(() => (pipeline ? [pipeline] : global), [pipeline, global]);

  const v = useMemo(() => {
    const entries = picked.flatMap((p) => p.entries);
    const won = entries.filter((e) => e.status === "won");
    return { entries, leads: entries.length, won: won.length, value: won.reduce((a, e) => a + e.value, 0) };
  }, [picked]);

  const daily = useMemo(() => {
    const count = new Map<string, number>();
    for (const e of v.entries) count.set(e.date, (count.get(e.date) ?? 0) + 1);
    return eachDay(range).map((date) => ({ date, leads: count.get(date) ?? 0 }));
  }, [v.entries, range]);

  const kw = useMemo(
    () => ({ rows: byKeyword(v.entries, keywords), missing: v.entries.filter((e) => !e.utm.term?.trim()).length }),
    [v.entries, keywords],
  );

  const isTracked = useMemo(() => trackedMatcher(campaigns), [campaigns]);
  const t = useMemo(() => entryStats(v.entries.filter(isTracked)), [v.entries, isTracked]);

  const ticket = ratio(v.value, v.won);
  const cpl = adSpend === null ? null : ratio(adSpend, v.leads);
  const items: Kpi[] = [
    ...(adSpend !== null
      ? [{ label: "Valor investido", help: "spendTotal" as const, value: money(adSpend, currency) }]
      : []),
    { label: "Leads", help: "crmLeads", value: int(v.leads), tracked: `${int(t.leads)} (${pct(ratio(t.leads, v.leads), 0)})` },
    ...(adSpend !== null
      ? [{ label: "CPL", help: "crmCpl" as const, value: money(cpl, currency), tracked: money(ratio(adSpend, t.leads), currency) }]
      : []),
    { label: "Faturamento", help: "salesRevenue", value: money(v.value, currency), tracked: money(t.wonValue, currency) },
    { label: "Ticket médio", help: "ticket", value: money(ticket, currency), tracked: money(ratio(t.wonValue, t.won), currency) },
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

      <div>
        <h3 className="chart-title">Entrada de leads por dia</h3>
        <DailyLineChart data={daily} format="int" series={[{ key: "leads", label: "Leads", color: OPEN_COLOR }]} />
      </div>

      <ServiceSection data={data} picked={picked} currency={currency} adSpend={adSpend} />

      <div className="stack" style={{ gap: 10 }}>
        <h3 className="chart-title" style={{ margin: 0 }}>Palavras-chave que geraram leads</h3>
        <KeywordTable rows={kw.rows} currency={currency} missing={kw.missing} />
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
