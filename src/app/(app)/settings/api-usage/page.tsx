import Link from "next/link";
import { requireMaster } from "@/lib/auth";
import { apiStatuses, usageSince, type UsageRow } from "@/lib/api-usage";
import { int } from "@/lib/format";

export const dynamic = "force-dynamic";
export const metadata = { title: "Uso das APIs" };

/** Cota diária do acesso básico do Google Ads (operações por dia). */
const GOOGLE_ADS_DAILY_OPS = 15_000;
const APIS = ["Google Ads", "Meta", "GA4", "Sellbot", "Claude", "Google (login)"];
const RANGES = [
  { key: "24h", label: "Últimas 24 h", hours: 24 },
  { key: "7d", label: "7 dias", hours: 24 * 7 },
  { key: "30d", label: "30 dias", hours: 24 * 30 },
] as const;

const TZ = "America/Sao_Paulo";
const hhmm = (d: Date) => d.toLocaleTimeString("pt-BR", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
const dayMonth = (d: Date) => d.toLocaleDateString("pt-BR", { timeZone: TZ, day: "2-digit", month: "2-digit" });
const when = (d: Date) => `${dayMonth(d)} às ${hhmm(d)}`;
const pctText = (v: number) => `${v.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;

interface Sum { calls: number; errors: number; throttled: number; blocked: number; ms: number; inTok: number; outTok: number }
const empty = (): Sum => ({ calls: 0, errors: 0, throttled: 0, blocked: 0, ms: 0, inTok: 0, outTok: 0 });
function add(s: Sum, r: UsageRow): void {
  s.calls += r.calls;
  s.errors += r.errors;
  s.throttled += r.throttled;
  s.blocked += r.blocked;
  s.ms += Number(r.total_ms);
  s.inTok += Number(r.input_tokens);
  s.outTok += Number(r.output_tokens);
}

type MetaUsage = { app?: number; business?: number; adAccount?: number; regainMin?: number; at?: string };
type Info = { meta?: MetaUsage; lastError?: { message: string; at: string }; blockedUntil?: string; lastOkAt?: string };

/** Barra de uso de um limite (verde até 60%, amarelo até 85%, vermelho acima). */
function Meter({ label, value, detail }: { label: string; value: number; detail: string }) {
  const level = value >= 85 ? "bad" : value >= 60 ? "warn" : "good";
  return (
    <div className="usage-meter">
      <div className="row between small"><strong>{label}</strong><span>{pctText(value)}</span></div>
      <div className="usage-track" role="meter" aria-valuenow={Math.round(value)} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
        <div className={`usage-fill ${level}`} style={{ width: `${Math.min(100, Math.max(value, 1))}%` }} />
      </div>
      <span className="muted small">{detail}</span>
    </div>
  );
}

export default async function ApiUsagePage({ searchParams }: { searchParams: Promise<{ range?: string }> }) {
  await requireMaster();
  const sp = await searchParams;
  const range = RANGES.find((r) => r.key === sp.range) ?? RANGES[0];

  const [rows, statuses] = await Promise.all([usageSince(Math.max(range.hours, 24)), apiStatuses()]);
  const now = Date.now();
  const since = now - range.hours * 3_600_000;
  const inRange = rows.filter((r) => new Date(r.hour).getTime() >= since - 3_600_000);
  const status = new Map(statuses.map((s) => [s.api, s.info as Info]));

  // Totais por API e por origem.
  const byApi = new Map<string, Sum>();
  const bySource = new Map<string, Sum>();
  for (const r of inRange) {
    if (!byApi.has(r.api)) byApi.set(r.api, empty());
    add(byApi.get(r.api)!, r);
    const k = `${r.api}|${r.source}`;
    if (!bySource.has(k)) bySource.set(k, empty());
    add(bySource.get(k)!, r);
  }
  const apis = [...APIS.filter((a) => byApi.has(a) || status.has(a)), ...[...byApi.keys()].filter((a) => !APIS.includes(a))];
  const total = empty();
  for (const s of byApi.values()) {
    total.calls += s.calls;
    total.errors += s.errors;
    total.throttled += s.throttled;
    total.blocked += s.blocked;
  }

  // Google Ads: operações nas últimas 24 h contra a cota diária.
  const gadsLast24 = rows
    .filter((r) => r.api === "Google Ads" && new Date(r.hour).getTime() >= now - 24 * 3_600_000)
    .reduce((n, r) => n + r.calls, 0);
  const gads = status.get("Google Ads");
  const gadsBlocked = gads?.blockedUntil && new Date(gads.blockedUntil).getTime() > now ? new Date(gads.blockedUntil) : null;
  const meta = status.get("Meta");
  const metaUsage = meta?.meta;
  const metaBlocked = meta?.blockedUntil && new Date(meta.blockedUntil).getTime() > now ? new Date(meta.blockedUntil) : null;

  // Gráfico: chamadas por hora (24 h) ou por dia (7 e 30 dias).
  const hourly = range.hours <= 24;
  const buckets: { label: string; tip: string; calls: number; errors: number }[] = [];
  const index = new Map<string, number>();
  const keyOf = (d: Date) => (hourly ? d.toISOString().slice(0, 13) : d.toLocaleDateString("en-CA", { timeZone: TZ }));
  const step = hourly ? 3_600_000 : 86_400_000;
  const count = hourly ? 24 : range.hours / 24;
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(now - i * step);
    index.set(keyOf(d), buckets.length);
    buckets.push({ label: hourly ? `${hhmm(d).slice(0, 2)}h` : dayMonth(d), tip: hourly ? `${dayMonth(d)} ${hhmm(d).slice(0, 2)}h` : dayMonth(d), calls: 0, errors: 0 });
  }
  for (const r of inRange) {
    const i = index.get(keyOf(new Date(r.hour)));
    if (i === undefined) continue;
    buckets[i].calls += r.calls;
    buckets[i].errors += r.errors;
  }
  const peak = Math.max(1, ...buckets.map((b) => b.calls));
  const labelEvery = Math.ceil(buckets.length / 12);

  const errors = statuses
    .map((s) => ({ api: s.api, err: (s.info as Info).lastError }))
    .filter((e): e is { api: string; err: { message: string; at: string } } => Boolean(e.err))
    .sort((a, b) => b.err.at.localeCompare(a.err.at));

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <span className="eyebrow">Só contas master</span>
          <h1>Uso das APIs</h1>
          <p className="muted small" style={{ margin: "4px 0 0" }}>
            Quantas consultas o site faz ao Google, Meta, Sellbot e Claude, quanto dos limites já foi usado e os últimos erros.
          </p>
        </div>
        <div className="seg" role="group" aria-label="Período">
          {RANGES.map((r) => (
            <Link key={r.key} className="btn" href={`/settings/api-usage?range=${r.key}`} aria-pressed={r.key === range.key}>{r.label}</Link>
          ))}
        </div>
      </div>

      <section className="card stack">
        <h2>Limites agora</h2>
        <div className="usage-limits">
          <div className="stack" style={{ gap: 8 }}>
            <Meter
              label="Google Ads: cota diária (acesso básico)"
              value={(gadsLast24 / GOOGLE_ADS_DAILY_OPS) * 100}
              detail={`${int(gadsLast24)} de ${int(GOOGLE_ADS_DAILY_OPS)} operações nas últimas 24 h (estimativa: cada consulta conta 1).`}
            />
            {gadsBlocked && <p className="error small" style={{ margin: 0 }}>⏸ Consultas pausadas por cota até {hhmm(gadsBlocked)}.</p>}
          </div>
          <div className="stack" style={{ gap: 8 }}>
            {metaUsage ? (
              <>
                {metaUsage.business !== undefined && (
                  <Meter label="Meta: limite da conta de negócio" value={metaUsage.business} detail="Informado pela Meta na última consulta (passou de 100% = pausa)." />
                )}
                {metaUsage.adAccount !== undefined && (
                  <Meter label="Meta: limite da conta de anúncios" value={metaUsage.adAccount} detail="Informado pela Meta na última consulta." />
                )}
                {metaUsage.app !== undefined && <Meter label="Meta: limite do app" value={metaUsage.app} detail="Informado pela Meta na última consulta." />}
                {metaUsage.at && <span className="muted small">Leitura de {when(new Date(metaUsage.at))}.</span>}
                {metaUsage.regainMin ? <p className="error small" style={{ margin: 0 }}>A Meta pediu ~{metaUsage.regainMin} min sem consultas.</p> : null}
              </>
            ) : (
              <p className="muted small" style={{ margin: 0 }}>Meta: o uso do limite aparece aqui depois da próxima consulta à Meta.</p>
            )}
            {metaBlocked && <p className="error small" style={{ margin: 0 }}>⏸ Consultas à Meta pausadas até {hhmm(metaBlocked)}.</p>}
          </div>
        </div>
      </section>

      <div className="kpi-grid">
        <div className="kpi"><span className="kpi-label">Chamadas ({range.label.toLowerCase()})</span><span className="kpi-value">{int(total.calls)}</span></div>
        <div className="kpi">
          <span className="kpi-label">Com erro</span>
          <span className="kpi-value">{int(total.errors)}</span>
          <span className="kpi-delta"><span className="muted">{total.calls ? pctText((total.errors / total.calls) * 100) : "0%"} das chamadas</span></span>
        </div>
        <div className="kpi"><span className="kpi-label">Barradas por limite</span><span className="kpi-value">{int(total.throttled)}</span></div>
        <div className="kpi">
          <span className="kpi-label">Evitadas (API em pausa)</span>
          <span className="kpi-value">{int(total.blocked)}</span>
        </div>
      </div>

      <section className="card stack">
        <h2>Chamadas por {hourly ? "hora" : "dia"}</h2>
        {total.calls === 0 ? (
          <p className="muted">Nenhuma chamada registrada neste período. O registro começou com esta versão do site.</p>
        ) : (
          <div className="usage-chart" role="img" aria-label={`Chamadas por ${hourly ? "hora" : "dia"}, pico de ${int(peak)}`}>
            <span className="usage-peak muted small">{int(peak)}</span>
            {buckets.map((b, i) => (
              <div key={i} className="usage-col">
                <div className="usage-bar" style={{ height: `${(b.calls / peak) * 100}%` }} />
                <span className="usage-x muted">{i % labelEvery === 0 ? b.label : ""}</span>
                <span className="usage-tip">
                  <strong>{b.tip}</strong>
                  <br />
                  {int(b.calls)} chamadas{b.errors ? ` · ${int(b.errors)} com erro` : ""}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="card stack">
        <h2>Por API</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>API</th><th className="num">Chamadas</th><th className="num">Pelo site</th><th className="num">Pelo agendador</th>
                <th className="num">Com erro</th><th className="num">Barradas por limite</th><th className="num">Evitadas</th>
                <th className="num">Tempo médio</th><th>Última resposta ok</th>
              </tr>
            </thead>
            <tbody>
              {apis.length === 0 && <tr><td colSpan={9} className="muted">Sem registros ainda.</td></tr>}
              {apis.map((a) => {
                const s = byApi.get(a) ?? empty();
                const st = status.get(a);
                return (
                  <tr key={a}>
                    <td className="name">
                      {a}
                      {a === "Claude" && (s.inTok || s.outTok) ? (
                        <div className="muted small">{int(s.inTok)} tokens de entrada · {int(s.outTok)} de saída</div>
                      ) : null}
                      {a === "Google (login)" && <div className="muted small">troca de token, não gasta cota do Google Ads</div>}
                    </td>
                    <td className="num">{int(s.calls)}</td>
                    <td className="num">{int(bySource.get(`${a}|site`)?.calls ?? 0)}</td>
                    <td className="num">{int(bySource.get(`${a}|agendador`)?.calls ?? 0)}</td>
                    <td className={`num${s.errors ? " cell-warn" : ""}`}>{int(s.errors)}</td>
                    <td className="num">{int(s.throttled)}</td>
                    <td className="num">{int(s.blocked)}</td>
                    <td className="num">{s.calls ? `${(s.ms / s.calls / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} s` : "–"}</td>
                    <td className="small">{st?.lastOkAt ? when(new Date(st.lastOkAt)) : "–"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="muted small" style={{ margin: 0 }}>
          <strong>Barradas por limite</strong>: a API recusou por excesso de uso. <strong>Evitadas</strong>: o site nem chamou porque a API estava em pausa
          por limite (protege a cota). <strong>Agendador</strong>: atualização automática a cada 15 min.
        </p>
      </section>

      <section className="card stack">
        <h2>Últimos erros</h2>
        {errors.length === 0 ? (
          <p className="muted">Nenhum erro registrado.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>API</th><th>Quando</th><th>Mensagem</th></tr></thead>
              <tbody>
                {errors.map((e) => (
                  <tr key={e.api}>
                    <td className="name">{e.api}</td>
                    <td className="small" style={{ whiteSpace: "nowrap" }}>{when(new Date(e.err.at))}</td>
                    <td className="small usage-msg">{e.err.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
