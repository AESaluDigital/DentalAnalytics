"use client";

import { useMemo } from "react";
import { dec, int, money, pct } from "@/lib/format";
import { METRIC_HELP, type MetricKey } from "@/lib/metric-help";
import { ratio } from "@/lib/metrics";
import type { SellbotData, SellbotEntry, SellbotPipelineData } from "@/lib/types";
import InfoTip from "../InfoTip";
import { HelpTh } from "./Kpi";

/**
 * Atendimento na Sellbot: geral (leads x conversas, tempos, sem atendimento, custos) e por usuário
 * (leads por etapa, tempo de resposta, ganhos/perdidos, custo por reunião).
 * Leads, etapas e agendamentos seguem o funil escolhido; conversas e reuniões valem para a conta toda.
 */

interface Props {
  data: SellbotData;
  /** Funis da visão escolhida (Global ou um funil). */
  picked: SellbotPipelineData[];
  currency: string;
  /** Investimento em anúncios (Meta + Google) no período; null sem mídia paga. */
  adSpend: number | null;
}

/** Etapa de agendamento: nome com "agend" ou "reuni". */
const SCHEDULE = /agend|reuni/i;
const NO_OWNER = "Sem responsável";
const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();

/** Segundos em texto curto: 45s, 12 min, 3h 20min, 2d 5h. */
export function duration(sec: number | null): string {
  if (sec === null || !Number.isFinite(sec)) return "—";
  const s = Math.round(sec);
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.round(s / 60)} min`;
  if (s < 86_400) {
    const h = Math.floor(s / 3600);
    const m = Math.round((s % 3600) / 60);
    return m ? `${h}h ${m}min` : `${h}h`;
  }
  const d = Math.floor(s / 86_400);
  const h = Math.round((s % 86_400) / 3600);
  return h ? `${d}d ${h}h` : `${d}d`;
}

function Kpi({ label, help, value, note }: { label: string; help: MetricKey; value: string; note?: string }) {
  return (
    <div className="kpi">
      <span className="kpi-label">{label}<InfoTip label={label} text={METRIC_HELP[help]} /></span>
      <span className="kpi-value">{value}</span>
      {note && <span className="kpi-delta"><span className="muted">{note}</span></span>}
    </div>
  );
}

/** Índice da etapa de agendamento em cada funil (-1 = o funil não tem). */
function scheduleIndex(p: SellbotPipelineData): number {
  return p.stages.findIndex((s) => SCHEDULE.test(s.name));
}

/** O lead chegou ao agendamento: ganho, ou etapa atual/de fechamento na etapa de agendamento ou depois dela. */
function reachedSchedule(e: SellbotEntry, stageIdx: Map<string, number>, sched: number): boolean {
  if (e.status === "won") return true;
  if (sched < 0 || !e.stageId) return false;
  return (stageIdx.get(e.stageId) ?? -1) >= sched;
}

interface OwnerRow {
  name: string;
  leads: number;
  open: number;
  won: number;
  lost: number;
  scheduled: number;
  /** Abertos por etapa, por funil: pipelineId → stageId → quantidade. */
  stages: Map<string, Map<string, number>>;
  conversations: number | null;
  replySec: number | null;
  resolutionSec: number | null;
  meetings: number | null;
}

export default function ServiceSection({ data, picked, currency, adSpend }: Props) {
  const service = data.service ?? null;

  const v = useMemo(() => {
    const owners = new Map<string, OwnerRow>();
    const rowOf = (name: string) => {
      const k = norm(name);
      let r = owners.get(k);
      if (!r) {
        r = { name, leads: 0, open: 0, won: 0, lost: 0, scheduled: 0, stages: new Map(), conversations: null, replySec: null, resolutionSec: null, meetings: null };
        owners.set(k, r);
      }
      return r;
    };

    let leads = 0;
    let scheduled = 0;
    let hasSchedule = false;
    let hasOwner = false;
    for (const p of picked) {
      const idx = new Map(p.stages.map((s, i) => [s.id, i]));
      const sched = scheduleIndex(p);
      if (sched >= 0) hasSchedule = true;
      for (const e of p.entries) {
        leads++;
        if (e.owner !== undefined) hasOwner = true;
        const r = rowOf(e.owner || NO_OWNER);
        r.leads++;
        r[e.status]++;
        const reached = reachedSchedule(e, idx, sched);
        if (reached) {
          r.scheduled++;
          scheduled++;
        }
        if (e.status === "open" && e.stageId) {
          const m = r.stages.get(p.id) ?? new Map<string, number>();
          m.set(e.stageId, (m.get(e.stageId) ?? 0) + 1);
          r.stages.set(p.id, m);
        }
      }
    }

    // Conversas e reuniões (conta toda) pelo nome do atendente.
    for (const a of service?.agents ?? []) {
      const r = owners.get(norm(a.name));
      if (!r && a.conversations === 0 && !a.meetings) continue;
      const row = r ?? rowOf(a.name);
      row.conversations = a.conversations;
      row.replySec = a.replySec;
      row.resolutionSec = a.resolutionSec;
      row.meetings = a.meetings;
    }

    const rows = [...owners.values()].sort((a, b) => b.leads - a.leads || (b.conversations ?? 0) - (a.conversations ?? 0));
    return { rows, leads, scheduled: hasSchedule ? scheduled : null, hasOwner };
  }, [picked, service]);

  const meetingsTotal = service?.meetings?.realized ?? null;
  const usesMeetings = Boolean(service?.meetings && service.meetings.total > 0);
  const conv = service?.conversations ?? null;

  const stagesOf = picked.filter((p) => p.stages.length > 0);

  return (
    <div className="stack service" style={{ gap: 18 }}>
      {/* ---------- Atendimento geral ---------- */}
      <div className="stack" style={{ gap: 10 }}>
        <h3 className="chart-title" style={{ margin: 0 }}>Atendimento geral</h3>
        {service ? (
          <div className="kpi-grid">
            <Kpi label="Leads × conversas" help="conversations" value={`${int(v.leads)} × ${int(conv)}`}
              note={[
                v.leads ? `${dec(ratio(conv ?? 0, v.leads))} conversas por lead` : null,
                `${int(service.resolved)} encerradas`,
              ].filter(Boolean).join(" · ")} />
            <Kpi label="1ª resposta (mediana)" help="firstResponse" value={duration(service.firstResponse.medianSec)}
              note={[
                `média ${duration(service.firstResponse.avgSec)}`,
                service.firstResponse.over1h !== null && service.firstResponse.count
                  ? `${pct(ratio(service.firstResponse.over1h, service.firstResponse.count), 0)} acima de 1 h`
                  : null,
              ].filter(Boolean).join(" · ")} />
            <Kpi label="Tempo de resposta (mediana)" help="replyTime" value={duration(service.reply.medianSec)}
              note={`média ${duration(service.reply.avgSec)}`} />
            <Kpi label="Encerramento (mediana)" help="resolutionTime" value={duration(service.resolution.medianSec)} />
            <Kpi label="Leads sem atendimento" help="noService" value={int(service.unassigned)}
              note={service.backlog
                ? `agora: ${int(service.backlog.waiting)} aguardando resposta · ${int(service.backlog.stale24h)} paradas há +24 h`
                : undefined} />
            {usesMeetings && (
              <Kpi label="Reuniões realizadas" help="meetings" value={int(meetingsTotal)}
                note={service.meetings!.cancelled ? `${int(service.meetings!.cancelled)} canceladas` : undefined} />
            )}
            {v.scheduled !== null && <Kpi label="Agendamentos (funil)" help="scheduled" value={int(v.scheduled)}
              note={v.leads ? `${pct(ratio(v.scheduled, v.leads), 1)} dos leads` : undefined} />}
            {adSpend !== null && (
              <>
                <Kpi label="Custo por lead" help="crmCpl" value={money(ratio(adSpend, v.leads), currency)} />
                <Kpi label="Custo por conversa" help="costPerConversation" value={money(ratio(adSpend, conv ?? 0), currency)} />
                {v.scheduled !== null && (
                  <Kpi label="Custo por agendamento" help="costPerSchedule" value={money(ratio(adSpend, v.scheduled), currency)} />
                )}
                {usesMeetings && (
                  <Kpi label="Custo por reunião" help="costPerMeeting" value={money(ratio(adSpend, meetingsTotal ?? 0), currency)} />
                )}
              </>
            )}
          </div>
        ) : (
          <p className="muted small" style={{ margin: 0 }}>
            {data.service === undefined
              ? "Este relatório foi gerado antes das métricas de atendimento. Gere um novo para ver conversas e tempos de resposta."
              : "Conversas e tempos de resposta indisponíveis (veja o aviso abaixo)."}
          </p>
        )}
        {service && (
          <p className="muted small" style={{ margin: 0 }}>
            ⓘ Conversas, tempos e reuniões vêm dos Relatórios da Sellbot e valem para a conta toda; leads e agendamentos seguem o funil escolhido.
          </p>
        )}
      </div>

      {/* ---------- Atendimento por usuário ---------- */}
      <div className="stack" style={{ gap: 10 }}>
        <h3 className="chart-title" style={{ margin: 0 }}>Atendimento por usuário</h3>
        {!v.hasOwner && !service ? (
          <p className="muted small" style={{ margin: 0 }}>Gere um novo relatório para ver os números por usuário.</p>
        ) : v.rows.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>Nenhum lead no período.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Usuário</th>
                  <th className="num">Leads</th>
                  <th className="num">Abertos</th>
                  <th className="num">Ganhos</th>
                  <HelpTh label="Taxa ganho" help="ownerWinRate" />
                  <th className="num">Perdidos</th>
                  <HelpTh label="Taxa perda" help="ownerLossRate" />
                  {service && <th className="num">Conversas</th>}
                  {service && <HelpTh label="Resposta" help="ownerReply" />}
                  {service && <HelpTh label="Encerramento" help="resolutionTime" />}
                  <HelpTh label={usesMeetings ? "Reuniões" : "Agendamentos"} help={usesMeetings ? "meetings" : "scheduled"} />
                  {adSpend !== null && <HelpTh label={usesMeetings ? "Custo/reunião" : "Custo/agend."} help="ownerCostPerMeeting" />}
                </tr>
              </thead>
              <tbody>
                {v.rows.map((r) => {
                  const done = usesMeetings ? r.meetings : r.scheduled;
                  const share = adSpend !== null && v.leads ? (adSpend * r.leads) / v.leads : null;
                  return (
                    <tr key={r.name}>
                      <td className="name">{r.name}</td>
                      <td className="num">{int(r.leads)}</td>
                      <td className="num">{int(r.open)}</td>
                      <td className="num">{int(r.won)}</td>
                      <td className="num">{r.leads ? pct(ratio(r.won, r.leads), 1) : "—"}</td>
                      <td className="num">{int(r.lost)}</td>
                      <td className="num">{r.leads ? pct(ratio(r.lost, r.leads), 1) : "—"}</td>
                      {service && <td className="num">{r.conversations === null ? "—" : int(r.conversations)}</td>}
                      {service && <td className="num">{duration(r.replySec)}</td>}
                      {service && <td className="num">{duration(r.resolutionSec)}</td>}
                      <td className="num">{done === null ? "—" : int(done)}</td>
                      {adSpend !== null && (
                        <td className="num">{share !== null && r.leads && done ? money(share / done, currency) : "—"}</td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {v.hasOwner && stagesOf.map((p) => {
          const rows = v.rows.filter((r) => r.leads > 0);
          if (!rows.length) return null;
          return (
            <div key={p.id} className="stack" style={{ gap: 6 }}>
              <strong className="small">Leads por etapa{picked.length > 1 ? ` — ${p.name}` : ""} (abertos parados na etapa)</strong>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Usuário</th>
                      {p.stages.map((s) => <th key={s.id} className="num">{s.name}</th>)}
                      <th className="num">Ganhos</th>
                      <th className="num">Perdidos</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => {
                      const m = r.stages.get(p.id);
                      const mine = p.entries.filter((e) => norm(e.owner || NO_OWNER) === norm(r.name));
                      if (!mine.length) return null;
                      return (
                        <tr key={r.name}>
                          <td className="name">{r.name}</td>
                          {p.stages.map((s) => {
                            const n = m?.get(s.id) ?? 0;
                            return <td key={s.id} className={`num${n ? "" : " muted"}`}>{int(n)}</td>;
                          })}
                          <td className="num">{int(mine.filter((e) => e.status === "won").length)}</td>
                          <td className="num">{int(mine.filter((e) => e.status === "lost").length)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
