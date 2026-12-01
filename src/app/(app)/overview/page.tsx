import { Suspense } from "react";
import Link from "next/link";
import { can, requirePermission, type SessionUser } from "@/lib/auth";
import { todayIso, addDays } from "@/lib/dates";
import { int, money, pct, signedPct } from "@/lib/format";
import { delta } from "@/lib/metrics";
import { formatDateBr } from "@/lib/dates";
import {
  ATTENTION_RULES, attentionReasons, BUDGET_TOLERANCE, daysLabel, fundsLevel, getOverview, levelOfReasons, metricLevels, resolvePeriod,
  type AttentionLevel, type Period, type AttentionReason, type Overview, type OverviewClient,
} from "@/lib/overview";
import { listComments, type CommentDTO } from "@/lib/attention";
import { ClientThreads, QuickComment } from "@/components/AttentionThreads";
import HideNamesToggle from "@/components/HideNamesToggle";
import DataFreshness from "@/components/DataFreshness";
import InfoTip from "@/components/InfoTip";
import { METRIC_HELP } from "@/lib/metric-help";

export const dynamic = "force-dynamic";
/** Consulta Meta e Google Ads de todos os clientes. */
export const maxDuration = 120;

type Search = Promise<{ month?: string; start?: string; end?: string; refresh?: string }>;

const MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const monthLabel = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} de ${m.slice(0, 4)}`;

/** Nome do cliente que some quando o olho está fechado (fica o apelido "Cliente 07"). */
function CName({ name, alias, strong = true }: { name: string; alias: string; strong?: boolean }) {
  const Tag = strong ? "strong" : "span";
  return (
    <Tag className="cname">
      <span className="cname-real">{name}</span>
      <span className="cname-alias" aria-hidden>{alias}</span>
    </Tag>
  );
}

/** "Google Ads: <mensagem>" vira um aviso curto e legível com o motivo. */
function shortError(e: string): string {
  const i = e.indexOf(": ");
  const platform = i > 0 ? e.slice(0, i) : "Plataforma";
  const msg = i > 0 ? e.slice(i + 2) : e;
  const reason = /expirou|cancelada|expired|revoked|invalid_grant|não conectado/i.test(msg)
    ? "conexão expirada, reconectar em Integrações"
    : /cota|quota|RESOURCE_EXHAUSTED|limit/i.test(msg)
      ? "limite de consultas atingido, volta sozinho"
      : /permiss|permission|access/i.test(msg)
        ? "sem permissão na conta"
        : "não respondeu";
  return `${platform}: ${reason}`;
}

function ErrorNote({ errors }: { errors: string[] }) {
  return (
    <div className="error small" title={errors.join(" · ")}>
      {errors.map((e) => <div key={e}>⚠ {shortError(e)}</div>)}
    </div>
  );
}

/** Variação contra o período anterior; "inverse" = cair é bom (CPL). */
function trend(d: number, inverse: boolean): "good" | "bad" | null {
  return Math.abs(d) < 0.005 ? null : (d > 0) !== inverse ? "good" : "bad";
}
const arrow = (d: number) => (d > 0 ? "▲" : d < 0 ? "▼" : "•");

function Delta({ cur, prev, inverse = false, label }: { cur: number | null; prev: number | null; inverse?: boolean; label: string }) {
  const d = delta(cur, prev);
  if (d === null) return <span className="kpi-delta"><span className="muted">sem base de comparação</span></span>;
  const tone = trend(d, inverse);
  return (
    <span className={`kpi-delta${tone === "good" ? " up-good" : tone === "bad" ? " down-bad" : ""}`}>
      {arrow(d)} {signedPct(d)} <span className="muted">{label}</span>
    </span>
  );
}

/** Variação pequena dentro da célula da tabela. */
function CellDelta({ cur, prev, inverse = false }: { cur: number | null; prev: number | null; inverse?: boolean }) {
  const d = delta(cur, prev);
  if (d === null) return null;
  const tone = trend(d, inverse);
  return <div className={`cell-delta${tone ? ` ${tone}` : ""}`}>{arrow(d)} {signedPct(d)}</div>;
}

function ChatIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z" />
    </svg>
  );
}

function Avatar({ name }: { name: string }) {
  return (
    <span className="client-avatar" aria-hidden>
      <span className="cname-real">{name.trim().charAt(0).toUpperCase()}</span>
      <span className="cname-alias">•</span>
    </span>
  );
}

function Platforms({ c }: { c: OverviewClient }) {
  const p = c.platforms;
  return (
    <span className="plat-badges">
      {p.meta && <span className="badge meta">Meta</span>}
      {p.google && <span className="badge gads">Google</span>}
      {p.ga4 && <span className="badge ga4">GA4</span>}
      {p.sellbot && <span className="badge sellbot">Sellbot</span>}
      {!p.meta && !p.google && !p.ga4 && !p.sellbot && <span className="badge">sem contas</span>}
    </span>
  );
}

/** Título que pode quebrar em duas linhas; o "i" fica sempre grudado na última palavra. */
function Th({ label, help, num = true }: { label: string; help?: keyof typeof METRIC_HELP; num?: boolean }) {
  const words = label.split(" ");
  const last = words.pop();
  return (
    <th className={num ? "num" : undefined}>
      <span className="ov-th">
        {words.length > 0 && `${words.join(" ")} `}
        <span className="ov-th-last">{last}{help && <InfoTip label={label} text={METRIC_HELP[help]} />}</span>
      </span>
    </th>
  );
}

function paceText(c: OverviewClient) {
  if (c.pace === null) return <span className="muted">sem orçamento</span>;
  const out = Math.abs(c.pace) > BUDGET_TOLERANCE;
  return (
    <span className={out ? "error" : undefined} title={`${money(c.totals.spend, c.currency)} investidos de ${money(c.expected, c.currency)} previstos até agora (orçamento do mês: ${money(c.budget, c.currency)})`}>
      {c.pace >= 0 ? "+" : "−"}{pct(Math.abs(c.pace))}
    </span>
  );
}

const LEVEL_LABEL: Record<AttentionLevel, string> = { warn: "atenção", critical: "crítico" };

function LevelBadge({ level }: { level: AttentionLevel | null }) {
  if (!level) return null;
  return <span className={`badge level-${level}`}>{LEVEL_LABEL[level]}</span>;
}

const levelClass = (l: AttentionLevel | null) => (l === "critical" ? " cell-bad" : l === "warn" ? " cell-warn" : "");

/** Dias de saldo de cada canal (Meta / Google), com a cor do nível. */
function FundsCell({ c }: { c: OverviewClient }) {
  if (!c.funds.length) return <span className="muted">—</span>;
  return (
    <div className="funds-cell">
      {c.funds.map((f) => {
        const lv = fundsLevel(f);
        const title = f.remaining === null
          ? f.text ?? "A conta não informa saldo"
          : `Saldo ${money(f.remaining, f.currency)} · gasto médio ${money(f.avgDaily, f.currency)}/dia (7 dias)`;
        return (
          <span key={f.key} className={`funds-chip${lv ? ` level-${lv}` : ""}`} title={title}>
            <span className="muted">{f.label}</span> {f.days === null ? (f.remaining === null ? "sem limite" : "—") : daysLabel(f.days)}
          </span>
        );
      })}
    </div>
  );
}

/* ---------- Corpo (dados ao vivo) ---------- */

function MiniStat({ label, value, help, tone }: { label: string; value: string; help?: keyof typeof METRIC_HELP; tone?: "bad" }) {
  return (
    <div className={`mini-stat${tone ? ` ${tone}` : ""}`}>
      <span className="muted small th-help">{label}{help && <InfoTip label={label} text={METRIC_HELP[help]} />}</span>
      <strong>{value}</strong>
    </div>
  );
}

async function Body({ user, period, force, back }: { user: SessionUser; period: Period; force: boolean; back: string }) {
  let data: Overview;
  let comments: CommentDTO[];
  try {
    [data, comments] = await Promise.all([getOverview(period, force), listComments()]);
  } catch (err) {
    console.error("[overview] falha", err);
    return <div className="card"><p className="error" style={{ margin: 0 }}>⚠ Não foi possível carregar a visão geral.</p></div>;
  }

  const canDash = can(user, "view_reports");
  const dashHref = (id: number) => `/dashboard?${new URLSearchParams({ client: String(id), start: data.range.start, end: data.range.end })}`;
  const fmt = { pct: (v: number) => pct(v), money: (v: number) => money(v) };
  // Apelido estável (pela ordem de cadastro), para o olho fechado.
  const aliasOf = new Map([...data.clients].sort((a, b) => a.id - b.id).map((c, i) => [c.id, `Cliente ${String(i + 1).padStart(2, "0")}`]));

  const openByClient = new Map<number, CommentDTO[]>();
  const closedByClient = new Map<number, CommentDTO[]>();
  for (const c of comments) {
    const m = c.status === "open" ? openByClient : closedByClient;
    m.set(c.clientId, [...(m.get(c.clientId) ?? []), c]);
  }

  const attention = data.clients
    .map((c) => {
      const reasons: AttentionReason[] = attentionReasons(c, fmt);
      const open = openByClient.get(c.id) ?? [];
      if (open.length) reasons.push({ key: "comment", level: "warn", text: `${open.length} comentário(s) em aberto` });
      return { c, reasons, level: levelOfReasons(reasons), open, closed: closedByClient.get(c.id) ?? [] };
    })
    .filter((x) => x.reasons.length > 0)
    .sort((a, b) =>
      Number(b.level === "critical") - Number(a.level === "critical") ||
      b.open.length - a.open.length || b.reasons.length - a.reasons.length || b.c.totals.spend - a.c.totals.spend);
  const levelById = new Map(attention.map((x) => [x.c.id, x.level]));
  const critical = attention.filter((x) => x.level === "critical").length;

  const sum = data.clients.reduce(
    (a, c) => ({ spend: a.spend + c.totals.spend, conv: a.conv + c.totals.conversions, clicks: a.clicks + c.totals.clicks }),
    { spend: 0, conv: 0, clicks: 0 },
  );
  // Anterior só com os clientes que responderam nos dois períodos (comparação justa).
  const both = data.clients.filter((c) => c.previous && c.errors.length === 0);
  const prevSum = both.reduce((a, c) => ({
    spend: a.spend + c.previous!.totals.spend, conv: a.conv + c.previous!.totals.conversions, clicks: a.clicks + c.previous!.totals.clicks,
  }), { spend: 0, conv: 0, clicks: 0 });
  const curBoth = both.reduce((a, c) => ({
    spend: a.spend + c.totals.spend, conv: a.conv + c.totals.conversions, clicks: a.clicks + c.totals.clicks,
  }), { spend: 0, conv: 0, clicks: 0 });
  const avg = data.averages;
  const pavg = data.previousAverages;
  const vs = "vs. anterior";
  const nameCell = (c: OverviewClient) => (
    <div className="row" style={{ flexWrap: "nowrap", gap: 10 }}>
      <Avatar name={c.name} />
      <div style={{ minWidth: 0 }}>
        {canDash ? <Link href={dashHref(c.id)}><CName name={c.name} alias={aliasOf.get(c.id)!} /></Link> : <CName name={c.name} alias={aliasOf.get(c.id)!} />}
        <Platforms c={c} />
      </div>
    </div>
  );

  return (
    <>
      <span className="muted small">
        {data.custom ? "Período escolhido" : monthLabel(data.month)} · {formatDateBr(data.range.start)} a {formatDateBr(data.range.end)}
        {data.partialToday ? " (hoje, dia em andamento: sem comparação — amanhã compara os dias completos)" : data.monthFraction < 1 ? " (dias completos, até ontem)" : ""}
        {data.previousRange && (
          <> · comparado com {data.custom ? "os mesmos dias imediatamente anteriores" : "os mesmos dias do mês anterior"}:{" "}
            {formatDateBr(data.previousRange.start)} a {formatDateBr(data.previousRange.end)}</>
        )}
        {" "}· Meta Ads + Google Ads
      </span>
      <DataFreshness fetchedAt={data.fetchedAt} refreshing={Boolean(data.refreshing)} />

      <div className="kpi-grid overview-kpis">
        <div className="kpi"><span className="kpi-label">Investimento total</span><span className="kpi-value">{money(sum.spend)}</span>
          <Delta cur={curBoth.spend} prev={prevSum.spend} label={vs} />
          <span className="kpi-delta"><span className="muted">{data.clients.filter((c) => c.totals.spend > 0).length} clientes com investimento</span></span></div>
        <div className="kpi"><span className="kpi-label">Cliques</span><span className="kpi-value">{int(sum.clicks)}</span>
          <Delta cur={curBoth.clicks} prev={prevSum.clicks} label={vs} /></div>
        <div className="kpi"><span className="kpi-label">Conversões</span><span className="kpi-value">{int(sum.conv)}</span>
          <Delta cur={curBoth.conv} prev={prevSum.conv} label={vs} /></div>
        <div className="kpi"><span className="kpi-label">CPL médio<InfoTip label="CPL médio" text={`Média simples do CPL dos clientes com investimento no período (cada cliente pesa igual). Ponto de atenção: CPL acima de ${money(ATTENTION_RULES.cpl.warn)}.`} /></span>
          <span className="kpi-value">{money(avg.cpl)}</span><Delta cur={avg.cpl} prev={pavg.cpl} inverse label={vs} /></div>
        <div className="kpi"><span className="kpi-label">% conversão média<InfoTip label="% conversão média" text={`Média simples da taxa de conversão (conversões ÷ cliques) dos clientes com investimento no período. Ponto de atenção: abaixo de ${pct(ATTENTION_RULES.conversionRate.warn, 0)}.`} /></span>
          <span className="kpi-value">{pct(avg.conversionRate)}</span><Delta cur={avg.conversionRate} prev={pavg.conversionRate} label={vs} /></div>
        <div className={`kpi${attention.length ? " kpi-tone-warn" : ""}`}><span className="kpi-label">Em ponto de atenção</span>
          <span className="kpi-value">{int(attention.length)}</span>
          <span className="kpi-delta"><span className={critical ? "error" : "muted"}>{critical} crítico{critical === 1 ? "" : "s"}</span><span className="muted"> · de {data.clients.length} clientes</span></span></div>
      </div>

      {/* ---------- Todos os clientes ---------- */}
      <section className="card stack">
        <h2 style={{ margin: 0 }}>Todos os clientes</h2>
        <div className="table-wrap overview-table">
          <table>
            <thead>
              <tr>
                <Th label="Cliente" num={false} />
                <Th label="Investimento" help="spendTotal" />
                <Th label="Cliques" help="clicks" />
                <Th label="Conversões" help="conversions" />
                <Th label="CPL" help="cpl" />
                <Th label="CPC" help="cpc" />
                <Th label="% cliques" help="ctr" />
                <Th label="% conversão" help="conversionRate" />
                <Th label="ROAS" help="roas" />
                <Th label="vs. orçado" />
                <Th label="Dias de saldo" help="daysOfFunds" />
                <th aria-label="Ações" />
              </tr>
            </thead>
            <tbody>
              {data.clients.map((c) => {
                const k = c.kpis;
                const lv = metricLevels(c);
                const openN = openByClient.get(c.id)?.length ?? 0;
                const pv = c.errors.length ? null : c.previous;
                return (
                  <tr key={c.id}>
                    <td className="name">
                      {nameCell(c)}
                      <LevelBadge level={levelById.get(c.id) ?? null} />
                      {c.errors.length > 0 && <ErrorNote errors={c.errors} />}
                    </td>
                    <td className="num" data-label="Investimento">{money(c.totals.spend, c.currency)}<CellDelta cur={c.totals.spend} prev={pv?.totals.spend ?? null} /></td>
                    <td className="num" data-label="Cliques">{int(c.totals.clicks)}<CellDelta cur={c.totals.clicks} prev={pv?.totals.clicks ?? null} /></td>
                    <td className="num" data-label="Conversões">{int(c.totals.conversions)}<CellDelta cur={c.totals.conversions} prev={pv?.totals.conversions ?? null} /></td>
                    <td className={`num${levelClass(lv.cpl)}`} data-label="CPL">{money(k.cpl, c.currency)}<CellDelta cur={k.cpl} prev={pv?.kpis.cpl ?? null} inverse /></td>
                    <td className="num" data-label="CPC">{money(k.cpc, c.currency)}<CellDelta cur={k.cpc} prev={pv?.kpis.cpc ?? null} inverse /></td>
                    <td className="num" data-label="% cliques">{pct(k.ctr, 2)}<CellDelta cur={k.ctr} prev={pv?.kpis.ctr ?? null} /></td>
                    <td className={`num${levelClass(lv.conversion)}`} data-label="% conversão">{pct(k.conversionRate, 2)}<CellDelta cur={k.conversionRate} prev={pv?.kpis.conversionRate ?? null} /></td>
                    <td className="num" data-label="ROAS">{k.roas === null || k.roas < 0.01 ? "—" : `${k.roas.toLocaleString("pt-BR", { maximumFractionDigits: 2 })}x`}</td>
                    <td className="num" data-label="vs. orçado">{paceText(c)}</td>
                    <td className="num" data-label="Dias de saldo"><FundsCell c={c} /></td>
                    <td className="actions">
                      <div className="overview-actions">
                        <button type="button" className="btn icon icon-btn-svg" popoverTarget={`comentar-${c.id}`}
                          title="Comentar ponto de atenção" aria-label="Comentar ponto de atenção">
                          <ChatIcon />{openN > 0 && <span className="count-dot">{openN}</span>}
                        </button>
                        <div id={`comentar-${c.id}`} popover="auto" className="comment-pop">
                          <h3>Ponto de atenção · <CName name={c.name} alias={aliasOf.get(c.id)!} strong={false} /></h3>
                          <QuickComment clientId={c.id} popoverId={`comentar-${c.id}`} />
                        </div>
                        {canDash && (
                          <Link className="btn icon" href={dashHref(c.id)} title="Abrir dashboard" aria-label="Abrir dashboard">→</Link>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="muted small" style={{ margin: 0 }}>
          Investimento e conversões somam Meta Ads e Google Ads. “vs. orçado” compara o investimento com o orçamento do mês proporcional aos dias
          {data.monthFraction < 1 ? " já passados" : ""}. Dias de saldo: saldo de hoje na conta ÷ gasto médio dos últimos 7 dias, por canal.
          Amarelo = ponto de atenção; vermelho = crítico.
        </p>
      </section>
      {/* ---------- Pontos de atenção ---------- */}
      <section className="card stack" id="atencao">
        <div className="row between">
          <h2 style={{ margin: 0 }}>Pontos de atenção</h2>
          <span className="muted small level-legends">
            <span className="level-legend"><LevelBadge level="warn" /> CPL &gt; {money(ATTENTION_RULES.cpl.warn)} · conversão &lt; {pct(ATTENTION_RULES.conversionRate.warn, 0)} ·
              fora de ±{pct(BUDGET_TOLERANCE, 0)} do orçado · comentário em aberto</span>
            <span className="level-legend"><LevelBadge level="critical" /> CPL &gt; {money(ATTENTION_RULES.cpl.critical)} ou sem conversões · conversão &lt; {pct(ATTENTION_RULES.conversionRate.critical, 0)} ·
              fora de ±{pct(ATTENTION_RULES.budget.critical, 0)} do orçado</span>
          </span>
        </div>
        {attention.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>Nenhum cliente em ponto de atenção. 🎉</p>
        ) : (
          <div className="attention-list">
            {attention.map(({ c, reasons, level, open, closed }) => (
              <article key={c.id} id={`atencao-${c.id}`} className={`attention-card level-${level}`}>
                <div className="row between" style={{ flexWrap: "nowrap", alignItems: "flex-start" }}>
                  {nameCell(c)}
                  <div className="row" style={{ flexWrap: "nowrap", gap: 8 }}>
                    <LevelBadge level={level} />
                    {canDash && <Link className="btn" href={dashHref(c.id)}>Dashboard →</Link>}
                  </div>
                </div>
                <ul className="reasons">
                  {reasons.map((r) => <li key={r.key} className={`reason reason-${r.key} level-${r.level}`}>{r.text}</li>)}
                </ul>
                <div className="mini-stats">
                  <MiniStat label="Investimento" value={money(c.totals.spend, c.currency)} />
                  <MiniStat label="Cliques" value={int(c.totals.clicks)} />
                  <MiniStat label="% conversão" help="conversionRate" value={pct(c.kpis.conversionRate)}
                    tone={reasons.some((r) => r.key === "conversion") ? "bad" : undefined} />
                  <MiniStat label="CPL" help="cpl" value={money(c.kpis.cpl, c.currency)} tone={reasons.some((r) => r.key === "cpl") ? "bad" : undefined} />
                  <MiniStat label="vs. orçado" value={c.pace === null ? "—" : `${c.pace >= 0 ? "+" : "−"}${pct(Math.abs(c.pace))}`}
                    tone={reasons.some((r) => r.key === "budget") ? "bad" : undefined} />
                </div>
                {c.errors.length > 0 && <p className="error small" style={{ margin: 0 }}>⚠ {c.errors.join(" · ")}</p>}
                <ClientThreads key={[...open, ...closed].map((x) => `${x.id}:${x.status}:${x.replies.length}`).join(",")}
                  clientId={c.id} initial={[...open, ...closed]} meId={user.id} master={user.master} />
              </article>
            ))}
          </div>
        )}
      </section>

    </>
  );
}

export default async function OverviewPage({ searchParams }: { searchParams: Search }) {
  const user = await requirePermission("view_overview");
  const sp = await searchParams;
  const today = todayIso();
  const period = resolvePeriod(sp, today);
  const m = period.month.slice(0, 7);
  const current = today.slice(0, 7);
  const last = addDays(`${current}-01`, -1).slice(0, 7);
  const qs = period.custom ? `start=${period.range.start}&end=${period.range.end}` : `month=${m}`;
  const back = `/overview?${qs}`;
  // Atalhos por dias: sempre dias completos (até ontem).
  const yesterday = addDays(today, -1);
  const lastDays = (n: number) => ({ start: addDays(yesterday, -(n - 1)), end: yesterday });
  const dayPresets = [{ label: "7 dias", ...lastDays(7) }, { label: "30 dias", ...lastDays(30) }];
  const isRange = (r: { start: string; end: string }) => period.custom && period.range.start === r.start && period.range.end === r.end;

  return (
    <div className="stack overview-page">
      <div className="page-head">
        <div>
          <span className="eyebrow">Carteira</span>
          <h1>Visão geral</h1>
          <p className="muted small" style={{ margin: "4px 0 0" }}>Todos os clientes com as métricas básicas do mês e os que precisam de atenção.</p>
        </div>
        <div className="overview-head no-print">
          <HideNamesToggle />
          <div className="seg" role="group" aria-label="Período">
            {dayPresets.map((p) => (
              <Link key={p.label} className="btn" href={`/overview?start=${p.start}&end=${p.end}`} aria-pressed={isRange(p)}>{p.label}</Link>
            ))}
            <Link className="btn" href={`/overview?month=${current}`} aria-pressed={!period.custom && m === current}>Mês atual</Link>
            <Link className="btn" href={`/overview?month=${last}`} aria-pressed={!period.custom && m === last}>Mês passado</Link>
          </div>
          <form action="/overview" className="row" style={{ gap: 6 }}>
            <input type="month" name="month" defaultValue={m} max={current} aria-label="Escolher mês" />
            <button className="btn" type="submit">Ver mês</button>
          </form>
          <form action="/overview" className="row overview-dates" style={{ gap: 6 }}>
            <input type="date" name="start" required defaultValue={period.range.start} max={today} aria-label="Data inicial" />
            <span className="muted small">a</span>
            <input type="date" name="end" required defaultValue={period.range.end} max={today} aria-label="Data final" />
            <button className="btn" type="submit">Ver dias</button>
          </form>
          <Link className="btn" href={`/overview?${qs}&refresh=${Date.now()}`} title="Consultar as plataformas de novo">↻ Atualizar</Link>
        </div>
      </div>

      <Suspense key={`${qs}|${sp.refresh ?? ""}`} fallback={<div className="card dash-loading" role="status">Consultando Meta e Google Ads de todos os clientes…</div>}>
        <Body user={user} period={period} force={Boolean(sp.refresh)} back={back} />
      </Suspense>
    </div>
  );
}
