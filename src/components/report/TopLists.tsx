"use client";

import { useMemo, useState } from "react";
import { dec, int, money, pct } from "@/lib/format";
import { MATCH_LABEL } from "@/lib/metric-cols";
import { ratio } from "@/lib/metrics";
import type { AdsMetrics, GadsKeywordRow, MetaAdRow } from "@/lib/types";
import { Preview, Thumb } from "./MetaAdsDrilldown";

/** Rankings do resumo por canal: melhores criativos (Meta) e melhores palavras-chave (Google). */

type SortKey = "conversions" | "cpl" | "spend" | "clicks" | "ctr";

const SORTS: { key: SortKey; label: string }[] = [
  { key: "conversions", label: "Conversões" },
  { key: "cpl", label: "Menor CPL" },
  { key: "spend", label: "Investimento" },
  { key: "clicks", label: "Cliques" },
  { key: "ctr", label: "CTR" },
];

const cplOf = (m: AdsMetrics) => ratio(m.spend, m.conversions);
const ctrOf = (m: AdsMetrics) => ratio(m.clicks, m.impressions);

/** Ordena do melhor para o pior. "Menor CPL" considera só quem converteu. */
function rank<T extends AdsMetrics>(rows: T[], by: SortKey, limit: number): T[] {
  const list = rows.filter((r) => r.spend > 0 || r.impressions > 0);
  const score: Record<SortKey, (m: T) => number> = {
    conversions: (m) => m.conversions,
    spend: (m) => m.spend,
    clicks: (m) => m.clicks,
    ctr: (m) => ctrOf(m) ?? -1,
    cpl: (m) => -(cplOf(m) ?? Infinity),
  };
  const pool = by === "cpl" ? list.filter((r) => r.conversions > 0) : list;
  // Desempate: mais conversões e, depois, menor investimento.
  return [...pool].sort((a, b) => score[by](b) - score[by](a) || b.conversions - a.conversions || a.spend - b.spend).slice(0, limit);
}

function SortPicker({ value, onChange, label }: { value: SortKey; onChange: (k: SortKey) => void; label: string }) {
  return (
    <div className="seg small-seg no-print" role="group" aria-label={label}>
      {SORTS.map((s) => (
        <button key={s.key} type="button" className="btn" aria-pressed={value === s.key} onClick={() => onChange(s.key)}>{s.label}</button>
      ))}
    </div>
  );
}

function Head({ title, sort, setSort, sortLabel }: { title: string; sort: SortKey; setSort: (k: SortKey) => void; sortLabel: string }) {
  return (
    <div className="row between">
      <h3 className="chart-title" style={{ margin: 0 }}>{title}</h3>
      <div className="row" style={{ gap: 8 }}>
        <span className="muted small">Ordenar por</span>
        <SortPicker value={sort} onChange={setSort} label={sortLabel} />
      </div>
    </div>
  );
}

/* ---------- Meta: melhores criativos ---------- */

export function TopCreatives({ ads, currency, limit = 10 }: { ads: MetaAdRow[] | undefined; currency: string; limit?: number }) {
  const [sort, setSort] = useState<SortKey>("conversions");
  const [preview, setPreview] = useState<MetaAdRow | null>(null);
  const top = useMemo(() => rank(ads ?? [], sort, limit), [ads, sort, limit]);

  return (
    <div className="stack" style={{ gap: 12 }}>
      <Head title="Melhores Criativos do período" sort={sort} setSort={setSort} sortLabel="Ordenar criativos" />
      {!ads ? (
        <p className="muted" style={{ margin: 0 }}>Este relatório foi gerado antes do detalhamento por anúncios. Gere um novo para ver.</p>
      ) : top.length === 0 ? (
        <p className="muted" style={{ margin: 0 }}>{sort === "cpl" ? "Nenhum criativo com conversões no período." : "Nenhum criativo com entrega no período."}</p>
      ) : (
        <ol className="top-creatives">
          {top.map((a, i) => (
            <li key={a.id || i} className="top-creative">
              <div className="top-creative-head">
                <span className="top-rank">#{i + 1}</span>
                <Thumb ad={a} onOpen={() => setPreview(a)} />
                <div className="crv-text">
                  <div className="crv-title">{a.name?.trim() || `Anúncio ${a.id || "sem ID"}`}</div>
                  <div className="crv-sub">{[a.campaignName, a.adSetName].filter(Boolean).join(" › ") || "—"}</div>
                  {(a.creative?.thumbnail || a.creative?.image || a.creative?.previewLink) && (
                    <button type="button" className="link-btn small no-print" onClick={() => setPreview(a)}>ver prévia</button>
                  )}
                </div>
              </div>
              <dl className="top-metrics">
                <div><dt>Investido</dt><dd>{money(a.spend, currency)}</dd></div>
                <div><dt>Conversões</dt><dd>{dec(a.conversions)}</dd></div>
                <div><dt>CPL</dt><dd>{money(cplOf(a), currency)}</dd></div>
                <div><dt>Cliques</dt><dd>{int(a.clicks)}</dd></div>
                <div><dt>CTR</dt><dd>{pct(ctrOf(a), 2)}</dd></div>
              </dl>
            </li>
          ))}
        </ol>
      )}
      {preview && <Preview ad={preview} onClose={() => setPreview(null)} />}
    </div>
  );
}

/* ---------- Google: melhores palavras-chave ---------- */

export function TopKeywords({ keywords, campaigns, groups, currency, limit = 15 }: {
  keywords: GadsKeywordRow[] | undefined;
  /** id → nome, para mostrar de onde vem a palavra-chave. */
  campaigns: Record<string, string>;
  groups: Record<string, string>;
  currency: string;
  limit?: number;
}) {
  const [sort, setSort] = useState<SortKey>("conversions");
  const top = useMemo(() => rank(keywords ?? [], sort, limit), [keywords, sort, limit]);

  return (
    <div className="stack" style={{ gap: 12 }}>
      <Head title="Melhores Palavras-chave do período" sort={sort} setSort={setSort} sortLabel="Ordenar palavras-chave" />
      {!keywords ? (
        <p className="muted" style={{ margin: 0 }}>Este relatório foi gerado antes do detalhamento por palavras-chave. Gere um novo para ver.</p>
      ) : top.length === 0 ? (
        <p className="muted" style={{ margin: 0 }}>
          {sort === "cpl" ? "Nenhuma palavra-chave com conversões no período." : "Nenhuma palavra-chave com entrega no período (campanhas Performance Max não detalham por palavra-chave)."}
        </p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th style={{ width: 36 }}>#</th>
                <th>Palavra-chave</th>
                <th className="num">Investido</th>
                <th className="num">Conversões</th>
                <th className="num">CPL</th>
                <th className="num">Cliques</th>
                <th className="num">CTR</th>
              </tr>
            </thead>
            <tbody>
              {top.map((k, i) => (
                <tr key={`${k.adGroupId}:${k.id}`}>
                  <td className="muted">{i + 1}</td>
                  <td className="name">
                    {k.text}{" "}
                    {k.matchType && <span className={`match match-${k.matchType.toLowerCase()}`}>{MATCH_LABEL[k.matchType] ?? k.matchType}</span>}
                    <span className="tree-count">{[campaigns[k.campaignId], groups[k.adGroupId]].filter(Boolean).join(" › ")}</span>
                  </td>
                  <td className="num">{money(k.spend, currency)}</td>
                  <td className="num">{dec(k.conversions)}</td>
                  <td className="num">{money(cplOf(k), currency)}</td>
                  <td className="num">{int(k.clicks)}</td>
                  <td className="num">{pct(ctrOf(k), 2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
