import "server-only";
import type { DateRange, SellbotAgent, SellbotService } from "../types";
import { num } from "./http";
import { get } from "./sellbot";

/**
 * Atendimento pela rota de Relatórios da Sellbot (GET /reports/metrics/{id}): os mesmos números da tela
 * Relatórios da Sellbot. Conversas valem para a conta toda (não separam por funil).
 * Custa ~6 chamadas + 1 por responsável (reuniões), com teto de responsáveis.
 */

const MAX_OWNERS = 15;

type Metric<T> = { data?: T };

const metric = <T>(token: string, id: string, params: Record<string, string> = {}) =>
  get<Metric<T>>(token, `/reports/metrics/${id}`, params).then((r) => r.data ?? null);

const opt = (v: unknown): number | null => (v === null || v === undefined || v === "" ? null : num(v));

/** Duração como a Sellbot escreve na tabela por atendente ("34s", "2min", "1h 5min", "25d 21h", "—") em segundos. */
export function parseDuration(text: unknown): number | null {
  if (typeof text === "number") return text;
  if (typeof text !== "string") return null;
  const units: Record<string, number> = { d: 86_400, h: 3_600, min: 60, m: 60, s: 1 };
  let total = 0;
  let found = false;
  for (const m of text.toLowerCase().matchAll(/(\d+(?:[.,]\d+)?)\s*(min|d|h|m|s)\b/g)) {
    total += parseFloat(m[1].replace(",", ".")) * units[m[2]];
    found = true;
  }
  return found ? total : null;
}

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();

interface Summary { conversations?: number; resolutions?: number; incoming_messages?: number; outgoing_messages?: number }
interface AvgTimes {
  count_first_response?: number;
  avg_first_response_sec?: number; p50_first_response_sec?: number;
  avg_reply_sec?: number; p50_reply_sec?: number;
  avg_resolution_sec?: number; p50_resolution_sec?: number;
}
interface FirstResponse { within_sla?: number; sla_seconds?: number; above_1h?: number }
interface Backlog { abertas?: number; aguardando_resposta?: number; sem_atendente?: number; estagnadas_24h?: number }
type AgentTable = { rows?: Record<string, unknown>[] }[];
interface Owner { owner_id?: string; owner_name?: string }
interface Meetings { total_meetings?: number; realized?: number; cancelled?: number }

export async function fetchSellbotService(token: string, range: DateRange): Promise<SellbotService> {
  const period = { start_date: range.start, end_date: range.end };
  const soft = <T>(p: Promise<T>) => p.catch(() => null);
  const [summary, times, first, backlog, agentTable, owners, meetings] = await Promise.all([
    metric<Summary>(token, "conversations_summary", period),
    metric<AvgTimes>(token, "conversations_avg_times", period),
    soft(metric<FirstResponse>(token, "conversations_first_response", period)),
    soft(metric<Backlog>(token, "conversations_backlog")),
    soft(metric<AgentTable>(token, "conversations_agent_performance", period)),
    soft(metric<Owner[]>(token, "deals_by_owner", period)),
    soft(metric<Meetings>(token, "meetings_summary", period)),
  ]);

  const agents = new Map<string, SellbotAgent>();
  let unassigned: number | null = null;
  for (const row of (Array.isArray(agentTable) ? agentTable[0]?.rows : null) ?? []) {
    const name = String(row.atendente ?? "").trim();
    if (!name) continue;
    if (/^n[aã]o atribu/i.test(name)) {
      unassigned = num(row.conversas);
      continue;
    }
    agents.set(norm(name), {
      name,
      conversations: num(row.conversas),
      resolved: num(row.resolvidas),
      replySec: parseDuration(row.resposta),
      resolutionSec: parseDuration(row.resolucao),
      meetings: null,
    });
  }

  // Reuniões por responsável (quem tem negócio no período), quando a conta usa atividades de reunião.
  if (meetings && num(meetings.total_meetings) > 0 && Array.isArray(owners)) {
    const list = owners.filter((o) => o.owner_id && o.owner_name?.trim()).slice(0, MAX_OWNERS);
    const per = await Promise.all(
      list.map((o) => soft(metric<Meetings>(token, "meetings_summary", { ...period, owner_id: o.owner_id! }))),
    );
    list.forEach((o, i) => {
      const name = o.owner_name!.trim();
      const a = agents.get(norm(name)) ?? { name, conversations: 0, resolved: 0, replySec: null, resolutionSec: null, meetings: null };
      a.meetings = per[i] ? num(per[i]!.realized) : null;
      agents.set(norm(name), a);
    });
  }

  return {
    conversations: num(summary?.conversations),
    resolved: num(summary?.resolutions),
    messagesIn: num(summary?.incoming_messages),
    messagesOut: num(summary?.outgoing_messages),
    firstResponse: {
      medianSec: opt(times?.p50_first_response_sec),
      avgSec: opt(times?.avg_first_response_sec),
      count: num(times?.count_first_response),
      withinSla: first ? opt(first.within_sla) : null,
      slaSec: first ? opt(first.sla_seconds) : null,
      over1h: first ? opt(first.above_1h) : null,
    },
    reply: { medianSec: opt(times?.p50_reply_sec), avgSec: opt(times?.avg_reply_sec) },
    resolution: { medianSec: opt(times?.p50_resolution_sec), avgSec: opt(times?.avg_resolution_sec) },
    unassigned,
    backlog: backlog
      ? {
          open: num(backlog.abertas),
          waiting: num(backlog.aguardando_resposta),
          unassigned: num(backlog.sem_atendente),
          stale24h: num(backlog.estagnadas_24h),
        }
      : null,
    meetings: meetings
      ? { total: num(meetings.total_meetings), realized: num(meetings.realized), cancelled: num(meetings.cancelled) }
      : null,
    agents: [...agents.values()].sort((a, b) => b.conversations - a.conversations),
  };
}
