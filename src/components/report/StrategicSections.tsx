import { ATTENTION_RULES } from "@/lib/attention-rules";
import { dec, int, money, pct, signedPct } from "@/lib/format";
import { delta, ratio } from "@/lib/metrics";
import { analyzed, bottleneck, hoursText, strategicFindings, type Finding } from "@/lib/report/strategic";
import type { AdsPlatformData, CrmInsights, PlatformResult, ReportData } from "@/lib/types";

/** Seções do modelo estratégico: entrada de leads, campanhas, palavras-chave, agendamentos, qualificação e equipe. */

function Tile({ label, value, sub, tone }: { label: string; value: string; sub?: React.ReactNode; tone?: "good" | "bad" }) {
  return (
    <div className="kpi">
      <span className="kpi-label">{label}</span>
      <span className="kpi-value">{value}</span>
      {sub !== undefined && <span className={`kpi-delta${tone === "good" ? " up-good" : tone === "bad" ? " down-bad" : ""}`}>{sub}</span>}
    </div>
  );
}

function Bar({ share }: { share: number | null }) {
  return (
    <span className="st-bar" aria-hidden>
      <span style={{ width: `${Math.min(100, Math.max(0, (share ?? 0) * 100))}%` }} />
    </span>
  );
}

/** Sellbot indisponível / não conectada / relatório antigo. */
function CrmState({ crm, title }: { crm: PlatformResult<CrmInsights> | undefined; title: string }) {
  return (
    <section className="card report-section">
      <h2>{title}</h2>
      <p className={crm?.status === "error" ? "error" : "muted"} style={{ margin: 0 }}>
        {crm?.status === "error"
          ? `⚠ Não foi possível analisar o CRM: ${crm.message}`
          : crm?.status === "not_configured"
            ? "Este cliente não tem a Sellbot conectada; esta seção usa os dados do CRM."
            : "Esta análise só existe em relatórios gerados com o modelo estratégico. Gere um novo relatório para vê-la."}
      </p>
    </section>
  );
}

function Notes({ notes }: { notes: string[] }) {
  if (!notes.length) return null;
  return <p className="muted small" style={{ margin: 0 }}>{notes.join(" ")}</p>;
}

/* ---------- 1. Entrada de leads ---------- */

export function LeadsIntake({ crm }: { crm: PlatformResult<CrmInsights> | undefined }) {
  if (crm?.status !== "ok") return <CrmState crm={crm} title="Entrada de leads" />;
  const c = crm.data;
  const l = c.leads;
  const ch = delta(l.entries, l.prevEntries);
  return (
    <section className="card report-section stack">
      <h2>Entrada de leads</h2>
      <p className="muted small" style={{ margin: 0 }}>
        Leads que entraram no CRM no período, separando quem é contato novo de quem já estava cadastrado (mesmo telefone).
      </p>
      <div className="kpi-grid">
        <Tile label="Entradas no CRM (total)" value={int(l.entries)}
          sub={ch === null ? <span className="muted">sem comparação</span> : <>{signedPct(ch)} <span className="muted">vs. anterior ({int(l.prevEntries)})</span></>}
          tone={ch === null || ch === 0 ? undefined : ch > 0 ? "good" : "bad"} />
        <Tile label="Contatos únicos" value={int(l.uniqueContacts)} sub={<span className="muted">sem repetir o mesmo número</span>} />
        <Tile label="Contatos novos" value={int(l.newContacts)} sub={<span className="muted">{pct(ratio(l.newContacts, l.uniqueContacts))} dos contatos</span>} />
        <Tile label="Já cadastrados" value={int(l.existingContacts)} sub={<span className="muted">entraram de novo · {pct(ratio(l.existingContacts, l.uniqueContacts))}</span>} />
        <Tile label="Entradas repetidas" value={int(l.repeated)} sub={<span className="muted">mesmo número mais de uma vez</span>} />
        {l.customers > 0 && <Tile label="Já são clientes" value={int(l.customers)} sub={<span className="muted">marcados como cliente no CRM</span>} />}
      </div>

      {c.sources.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Origem</th><th className="num">Entradas</th><th className="num">Contatos novos</th><th className="num">Já cadastrados</th>
                <th className="num">Agendados</th><th className="num">% agendados</th><th className="num">Vendas</th>
              </tr>
            </thead>
            <tbody>
              {c.sources.map((s) => (
                <tr key={s.source}>
                  <td className="name">{s.source}</td>
                  <td className="num">{int(s.entries)}</td>
                  <td className="num">{int(s.newContacts)}</td>
                  <td className="num">{int(s.existing)}</td>
                  <td className="num">{int(s.scheduled)}</td>
                  <td className="num">{pct(ratio(s.scheduled, s.entries))}</td>
                  <td className="num">{int(s.won)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Notes notes={c.notes} />
    </section>
  );
}

/* ---------- 2. Conversão por campanha ---------- */

function CampaignTable({ name, p }: { name: string; p: AdsPlatformData }) {
  const cur = p.currency;
  const rows = [...p.campaigns].filter((c) => c.spend > 0 || c.conversions > 0).sort((a, b) => b.spend - a.spend);
  const t = p.totals;
  const cpl = (spend: number, conv: number) => (conv > 0 ? spend / conv : null);
  const warnCpl = (v: number | null, spend: number) => (v === null ? spend >= 100 : v > ATTENTION_RULES.cpl.warn);
  const warnConv = (conv: number, clicks: number) => clicks >= 50 && conv / clicks < ATTENTION_RULES.conversionRate.warn;
  return (
    <div className="stack" style={{ gap: 8 }}>
      <h3 className="chart-title">{name} <span className="muted small">· leads = {p.conversionLabel}</span></h3>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Campanha</th><th className="num">Investimento</th><th className="num">CPL</th><th className="num">Cliques</th>
              <th className="num">CTR</th><th className="num">CPC</th><th className="num">Leads</th><th className="num">% conversão</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={8} className="muted">Sem campanhas com investimento no período.</td></tr>}
            {rows.map((c) => {
              const v = cpl(c.spend, c.conversions);
              return (
                <tr key={c.id}>
                  <td className="name">{c.name}</td>
                  <td className="num">{money(c.spend, cur)}</td>
                  <td className={`num${warnCpl(v, c.spend) ? " cell-warn" : ""}`}>{v === null ? (c.spend > 0 ? "sem leads" : "–") : money(v, cur)}</td>
                  <td className="num">{int(c.clicks)}</td>
                  <td className="num">{pct(ratio(c.clicks, c.impressions), 2)}</td>
                  <td className="num">{money(ratio(c.spend, c.clicks), cur)}</td>
                  <td className="num">{dec(c.conversions)}</td>
                  <td className={`num${warnConv(c.conversions, c.clicks) ? " cell-warn" : ""}`}>{pct(ratio(c.conversions, c.clicks))}</td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <th>Total {name}</th>
              <th className="num">{money(t.spend, cur)}</th>
              <th className="num">{money(cpl(t.spend, t.conversions), cur)}</th>
              <th className="num">{int(t.clicks)}</th>
              <th className="num">{pct(ratio(t.clicks, t.impressions), 2)}</th>
              <th className="num">{money(ratio(t.spend, t.clicks), cur)}</th>
              <th className="num">{dec(t.conversions)}</th>
              <th className="num">{pct(ratio(t.conversions, t.clicks))}</th>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}

export function Campaigns({ data }: { data: ReportData }) {
  const list = [
    data.meta.status === "ok" ? { name: "Meta Ads", p: data.meta.data } : null,
    data.googleAds.status === "ok" ? { name: "Google Ads", p: data.googleAds.data } : null,
  ].filter((x): x is NonNullable<typeof x> => x !== null);
  const errors = [data.meta, data.googleAds].flatMap((r) => (r.status === "error" ? [r.message] : []));
  return (
    <section className="card report-section stack">
      <h2>Conversão por campanha</h2>
      <p className="muted small" style={{ margin: 0 }}>
        Resultado individual de cada campanha por canal. Em laranja: CPL acima de {money(ATTENTION_RULES.cpl.warn)} ou conversão de cliques em
        leads abaixo de {pct(ATTENTION_RULES.conversionRate.warn, 0)}.
      </p>
      {list.map((x) => <CampaignTable key={x.name} name={x.name} p={x.p} />)}
      {errors.map((e) => <p key={e} className="error small" style={{ margin: 0 }}>⚠ {e}</p>)}
      {!list.length && !errors.length && <p className="muted" style={{ margin: 0 }}>Nenhum canal de mídia paga vinculado.</p>}
    </section>
  );
}

/* ---------- 3. Palavras-chave ---------- */

export function Keywords({ data }: { data: ReportData }) {
  const g = data.googleAds.status === "ok" ? data.googleAds.data : null;
  const cur = g?.currency ?? "BRL";
  const terms = g?.breakdown?.searchTerms ?? [];
  const keywords = g?.breakdown?.keywords ?? [];
  const byResult = <T extends { conversions: number; clicks: number; impressions: number }>(a: T, b: T) =>
    b.conversions - a.conversions || b.clicks - a.clicks || b.impressions - a.impressions;
  const topTerms = [...terms].sort(byResult).slice(0, 20);
  const topKeywords = [...keywords].sort(byResult).slice(0, 15);
  const crmTerms = data.crm?.status === "ok" ? data.crm.data.terms : [];
  const MATCH: Record<string, string> = { EXACT: "exata", PHRASE: "frase", BROAD: "ampla" };

  return (
    <section className="card report-section stack">
      <h2>Palavras-chave</h2>
      <p className="muted small" style={{ margin: 0 }}>
        O que os potenciais pacientes pesquisaram no Google antes de clicar no anúncio, e quais termos viraram leads.
      </p>
      {data.googleAds.status === "error" && <p className="error small" style={{ margin: 0 }}>⚠ {data.googleAds.message}</p>}
      {!g && data.googleAds.status !== "error" && <p className="muted" style={{ margin: 0 }}>Cliente sem Google Ads vinculado.</p>}

      {topTerms.length > 0 && (
        <>
          <h3 className="chart-title">Termos mais pesquisados (o que a pessoa digitou)</h3>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Termo pesquisado</th><th className="num">Impressões</th><th className="num">Cliques</th><th className="num">CTR</th>
                  <th className="num">CPC</th><th className="num">Leads</th><th className="num">CPL</th><th className="num">Investimento</th>
                </tr>
              </thead>
              <tbody>
                {topTerms.map((t, i) => (
                  <tr key={`${t.term}|${i}`}>
                    <td className="name">{t.term}</td>
                    <td className="num">{int(t.impressions)}</td>
                    <td className="num">{int(t.clicks)}</td>
                    <td className="num">{pct(ratio(t.clicks, t.impressions), 2)}</td>
                    <td className="num">{money(ratio(t.spend, t.clicks), cur)}</td>
                    <td className="num">{dec(t.conversions)}</td>
                    <td className="num">{t.conversions > 0 ? money(t.spend / t.conversions, cur) : "–"}</td>
                    <td className="num">{money(t.spend, cur)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {topKeywords.length > 0 && (
        <>
          <h3 className="chart-title">Palavras-chave compradas que mais trouxeram resultado</h3>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Palavra-chave</th><th>Correspondência</th><th className="num">Cliques</th><th className="num">CTR</th>
                  <th className="num">Leads</th><th className="num">CPL</th><th className="num">Investimento</th>
                </tr>
              </thead>
              <tbody>
                {topKeywords.map((k) => (
                  <tr key={k.id}>
                    <td className="name">{k.text}</td>
                    <td>{MATCH[k.matchType] ?? k.matchType.toLowerCase()}</td>
                    <td className="num">{int(k.clicks)}</td>
                    <td className="num">{pct(ratio(k.clicks, k.impressions), 2)}</td>
                    <td className="num">{dec(k.conversions)}</td>
                    <td className="num">{k.conversions > 0 ? money(k.spend / k.conversions, cur) : "–"}</td>
                    <td className="num">{money(k.spend, cur)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {crmTerms.length > 0 && (
        <>
          <h3 className="chart-title">Termos que geraram leads no CRM (utm_term)</h3>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Termo</th><th className="num">Leads</th><th className="num">Agendados</th><th className="num">Vendas</th></tr></thead>
              <tbody>
                {crmTerms.map((t) => (
                  <tr key={t.term}>
                    <td className="name">{t.term}</td>
                    <td className="num">{int(t.leads)}</td>
                    <td className="num">{int(t.scheduled)}</td>
                    <td className="num">{int(t.won)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {g?.breakdown?.notes.length ? <Notes notes={g.breakdown.notes} /> : null}
    </section>
  );
}

/* ---------- 4. Agendamentos (funil etapa a etapa) ---------- */

export function Funnel({ crm }: { crm: PlatformResult<CrmInsights> | undefined }) {
  if (crm?.status !== "ok") return <CrmState crm={crm} title="Agendamentos" />;
  const c = crm.data;
  const funnels = [...c.funnels].sort((a, b) => Number(b.inGlobal) - Number(a.inGlobal) || b.created - a.created);
  const entries = funnels.reduce((a, f) => a + f.created, 0);
  const won = funnels.reduce((a, f) => a + f.won, 0);
  const hasSchedule = funnels.some((f) => f.stages.some((s) => s.schedule));
  return (
    <section className="card report-section stack">
      <h2>Agendamentos</h2>
      <p className="muted small" style={{ margin: 0 }}>
        Quantos leads chegaram a cada etapa e quanto avançou em relação à etapa anterior. Quem pulou etapas conta como tendo passado por elas;
        venda conta como funil completo.
      </p>
      <div className="kpi-grid">
        <Tile label="Leads no funil" value={int(entries)} />
        {hasSchedule && <Tile label="Agendados" value={int(c.scheduled)} sub={<span className="muted">{pct(ratio(c.scheduled, entries))} dos leads</span>} />}
        <Tile label="Vendas" value={int(won)} sub={<span className="muted">{pct(ratio(won, entries))} dos leads{hasSchedule && c.scheduled ? ` · ${pct(ratio(won, c.scheduled))} dos agendados` : ""}</span>} />
        <Tile label="Contatados" value={int(c.response.contacted)} sub={<span className="muted">{pct(ratio(c.response.contacted, analyzed(c)))} dos leads analisados</span>} />
      </div>
      {!hasSchedule && (
        <p className="muted small" style={{ margin: 0 }}>Nenhuma etapa com "agend" no nome foi encontrada nos funis; o total de agendados não é calculado.</p>
      )}

      {funnels.map((f) => {
        const b = bottleneck(f);
        return (
          <div key={f.id} className="stack" style={{ gap: 8 }}>
            <h3 className="chart-title">
              Funil {f.name} <span className="muted small">· {int(f.created)} leads{f.inGlobal ? "" : " · fora da visão global"}</span>
            </h3>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Etapa</th><th className="num">Chegaram</th><th className="st-bar-col" aria-label="Proporção" />
                    <th className="num">Avanço da etapa anterior</th><th className="num">% do total</th>
                    <th className="num">Parados aqui</th><th className="num">Perdidos aqui</th><th className="num">Tempo médio na etapa</th>
                  </tr>
                </thead>
                <tbody>
                  {f.stages.map((s, i) => {
                    const prev = i > 0 ? f.stages[i - 1].reached : null;
                    const step = prev ? s.reached / prev : null;
                    const isB = b && b.to === s.name && i > 0 && b.rate < 0.6;
                    return (
                      <tr key={`${s.name}|${i}`} className={s.schedule ? "st-schedule" : undefined}>
                        <td className="name">{s.name}{s.schedule && <span className="badge" style={{ marginLeft: 6 }}>agendamento</span>}</td>
                        <td className="num">{int(s.reached)}</td>
                        <td><Bar share={ratio(s.reached, f.stages[0]?.reached ?? 0)} /></td>
                        <td className={`num${isB ? " cell-warn" : ""}`}>{i === 0 ? "–" : pct(step)}{isB ? " ⚠ gargalo" : ""}</td>
                        <td className="num">{pct(ratio(s.reached, f.stages[0]?.reached ?? 0))}</td>
                        <td className="num">{int(s.open)}</td>
                        <td className="num">{int(s.lost)}</td>
                        <td className="num">{s.avgDays === null ? "–" : `${s.avgDays.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} d`}</td>
                      </tr>
                    );
                  })}
                  <tr>
                    <td className="name">Venda (ganho)</td>
                    <td className="num">{int(f.won)}</td>
                    <td><Bar share={ratio(f.won, f.stages[0]?.reached ?? 0)} /></td>
                    <td className="num">{f.stages.length ? pct(ratio(f.won, f.stages[f.stages.length - 1].reached)) : "–"}</td>
                    <td className="num">{pct(ratio(f.won, f.stages[0]?.reached ?? 0))}</td>
                    <td className="num">–</td>
                    <td className="num">{int(f.lost)} no total</td>
                    <td className="num">–</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        );
      })}
    </section>
  );
}

/* ---------- 5. Qualificação ---------- */

export function Qualification({ crm }: { crm: PlatformResult<CrmInsights> | undefined }) {
  if (crm?.status !== "ok") return <CrmState crm={crm} title="Qualificação dos leads" />;
  const c = crm.data;
  const lostTotal = c.lostReasons.reduce((a, l) => a + l.count, 0);
  const beforeSchedule = c.lostReasons.reduce((a, l) => a + l.beforeSchedule, 0);
  const tagTotal = c.funnels.reduce((a, f) => a + f.created, 0);
  return (
    <section className="card report-section stack">
      <h2>Qualificação dos leads</h2>
      <p className="muted small" style={{ margin: 0 }}>Perfil e classificação dos leads (etiquetas do CRM) e por que os que não avançaram foram perdidos.</p>
      <div className="kpi-grid">
        <Tile label="Leads perdidos" value={int(lostTotal)} sub={<span className="muted">{pct(ratio(lostTotal, tagTotal))} das entradas</span>} />
        <Tile label="Perdidos antes de agendar" value={int(beforeSchedule)} sub={<span className="muted">{pct(ratio(beforeSchedule, lostTotal))} das perdas</span>} />
        <Tile label="Em aberto" value={int(c.funnels.reduce((a, f) => a + f.stages.reduce((s, x) => s + x.open, 0), 0))} sub={<span className="muted">ainda em andamento</span>} />
      </div>
      <div className="st-two">
        <div className="stack" style={{ gap: 8 }}>
          <h3 className="chart-title">Motivos de perda / não qualificação</h3>
          {c.lostReasons.length === 0 ? (
            <p className="muted small" style={{ margin: 0 }}>Nenhum lead do período foi marcado como perdido.</p>
          ) : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Motivo</th><th className="num">Perdidos</th><th className="st-bar-col" aria-label="Proporção" /><th className="num">% das perdas</th><th className="num">Antes de agendar</th></tr></thead>
                <tbody>
                  {c.lostReasons.map((l) => (
                    <tr key={l.reason}>
                      <td className="name">{l.reason}</td>
                      <td className="num">{int(l.count)}</td>
                      <td><Bar share={ratio(l.count, lostTotal)} /></td>
                      <td className="num">{pct(ratio(l.count, lostTotal))}</td>
                      <td className="num">{int(l.beforeSchedule)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
        <div className="stack" style={{ gap: 8 }}>
          <h3 className="chart-title">Perfil e classificação (etiquetas)</h3>
          {c.tags.length === 0 ? (
            <p className="muted small" style={{ margin: 0 }}>Os leads do período não têm etiquetas no CRM. Etiquetar (ex.: tratamento de interesse, qualificado) permite ver o perfil aqui.</p>
          ) : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Etiqueta</th><th className="num">Leads</th><th className="st-bar-col" aria-label="Proporção" /><th className="num">% dos leads</th></tr></thead>
                <tbody>
                  {c.tags.map((t) => (
                    <tr key={t.tag}>
                      <td className="name">{t.tag}</td>
                      <td className="num">{int(t.count)}</td>
                      <td><Bar share={ratio(t.count, tagTotal)} /></td>
                      <td className="num">{pct(ratio(t.count, tagTotal))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

/* ---------- 6. Análise geral: equipe e pontos de atenção ---------- */

const LEVEL: Record<Finding["level"], { icon: string; label: string }> = {
  critical: { icon: "●", label: "Crítico" },
  warn: { icon: "▲", label: "Atenção" },
  info: { icon: "■", label: "Observação" },
  good: { icon: "✓", label: "Ponto forte" },
};

export function Team({ data }: { data: ReportData }) {
  const crm = data.crm;
  const findings = strategicFindings(data);
  const c = crm?.status === "ok" ? crm.data : null;
  const r = c?.response;
  const firstTotal = r ? r.within1h + r.within24h + r.over24h : 0;
  return (
    <section className="card report-section stack">
      <h2>Análise geral de performance</h2>
      <p className="muted small" style={{ margin: 0 }}>
        Tempo de resposta, quem está atendendo, quem agenda mais e onde o processo está travando. Contato = atividade concluída no CRM
        (ligação, WhatsApp, reunião…) ou avanço de etapa.
      </p>

      {findings.length > 0 && (
        <div className="stack" style={{ gap: 8 }}>
          <h3 className="chart-title">Pontos de atenção e oportunidades</h3>
          <ul className="st-findings">
            {findings.map((f, i) => (
              <li key={i} className={`st-finding ${f.level}`}>
                <span className="st-level"><span aria-hidden>{LEVEL[f.level].icon}</span> {LEVEL[f.level].label}</span>
                <span className="st-area">{f.area}</span>
                <span>{f.text}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {!c ? (
        <CrmState crm={crm} title="Equipe" />
      ) : (
        <>
          <div className="kpi-grid">
            <Tile label="1º contato (mediana)" value={hoursText(r!.medianH)} sub={<span className="muted">da entrada do lead até o 1º contato registrado</span>} />
            <Tile label="Contatados em até 1 h" value={pct(ratio(r!.within1h, firstTotal))} sub={<span className="muted">{int(r!.within1h)} de {int(firstTotal)} com horário registrado</span>} />
            <Tile label="Sem contato registrado" value={int(r!.notContacted)} sub={<span className="muted">{pct(ratio(r!.notContacted, analyzed(c)))} dos leads</span>} />
            <Tile label="Tentativas por lead" value={(ratio(r!.attempts, analyzed(c)) ?? 0).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}
              sub={<span className="muted">{pct(ratio(r!.noAnswer, r!.attempts))} sem sucesso</span>} />
          </div>

          <h3 className="chart-title">Desempenho por responsável</h3>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Responsável</th><th className="num">Leads</th><th className="num">Contatados</th><th className="num">1º contato (mediana)</th>
                  <th className="num">Tentativas</th><th className="num">Sem sucesso</th><th className="num">Agendados</th><th className="num">% agendados</th>
                  <th className="num">Vendas</th><th className="num">Perdidos</th><th className="num">Atividades atrasadas</th>
                </tr>
              </thead>
              <tbody>
                {c.owners.map((o) => (
                  <tr key={o.name}>
                    <td className="name">{o.name}</td>
                    <td className="num">{int(o.leads)}</td>
                    <td className={`num${o.leads >= 5 && o.contacted / o.leads < 0.8 ? " cell-warn" : ""}`}>{int(o.contacted)} ({pct(ratio(o.contacted, o.leads), 0)})</td>
                    <td className={`num${(o.firstContactMedianH ?? 0) > 1 ? " cell-warn" : ""}`}>{hoursText(o.firstContactMedianH)}</td>
                    <td className="num">{int(o.attempts)}</td>
                    <td className="num">{pct(ratio(o.noAnswer, o.attempts), 0)}</td>
                    <td className="num">{int(o.scheduled)}</td>
                    <td className="num">{pct(ratio(o.scheduled, o.leads))}</td>
                    <td className="num">{int(o.won)}</td>
                    <td className="num">{int(o.lost)}</td>
                    <td className={`num${o.overdue >= 3 ? " cell-warn" : ""}`}>{int(o.overdue)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {c.conversations && c.conversations.open > 0 && (
            <>
              <h3 className="chart-title">
                WhatsApp agora <span className="muted small">· conversas abertas no momento em que o relatório foi gerado</span>
              </h3>
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Atendente</th><th className="num">Conversas abertas</th><th className="num">Aguardando resposta (até 7 dias)</th><th className="num">Maior espera</th></tr></thead>
                  <tbody>
                    {c.conversations.byAssignee.map((a) => (
                      <tr key={a.name}>
                        <td className="name">{a.name}</td>
                        <td className="num">{int(a.open)}</td>
                        <td className={`num${a.waiting > 0 && (a.oldestWaitH ?? 0) > 1 ? " cell-warn" : ""}`}>{int(a.waiting)}</td>
                        <td className="num">{hoursText(a.oldestWaitH)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}
