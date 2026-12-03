import "server-only";
import type { CrmFunnel, CrmInsights, CrmOwnerStats, DateRange } from "../types";
import { num } from "./http";
import { deals, get, getSellbotConnection, leadDetail, sellbotPipelines, sourceOf, type Deal } from "./sellbot";

/**
 * Processo comercial na Sellbot para o relatório estratégico (só leitura, sem dados pessoais no resultado).
 *
 * Base: negócios CRIADOS no período (entrada do lead no funil). Para cada um lê o detalhe
 * (GET /crm/deals/{id}): histórico de etapas, atividades (ligações, WhatsApp…) com resultado e responsável.
 * Contatos novos x já cadastrados: data de cadastro do lead (GET /contacts/leads/{id}).
 * Conversas abertas no WhatsApp (GET /conversations): quem está atendendo e quem espera resposta agora.
 *
 * Custa ~2 chamadas por lead: roda só na geração de relatórios com o modelo estratégico.
 */

/** Teto de negócios lidos em detalhe por relatório (acima disso, os mais recentes). */
const MAX_DETAILS = 500;
/**
 * Teto de tempo para ler os detalhes: a Sellbot aceita ~2-3 chamadas por segundo; o relatório precisa
 * caber no limite da hospedagem (300 s) junto com Meta, Google e a IA. O que faltar fica de fora, com aviso.
 */
const DETAILS_BUDGET_MS = 150_000;
const MAX_CONVERSATION_PAGES = 10;
/** Esperando resposta há mais que isso = conversa abandonada (fica fora do "aguardando agora"). */
const STALE_WAIT_H = 7 * 24;
const SCHEDULE = /agend/i;
const NO_ANSWER = /n[aã]o[_ ]?atend|sem[_ ]?resposta|n[aã]o[_ ]?respond|caixa|ocupad|invalid|errad/i;

interface DealDetail {
  deal?: Deal;
  timeline?: {
    current_stage?: { stage_id?: string; days_in_stage?: number };
    stages?: { stage_id?: string; entered_at?: string; exited_at?: string | null; days_in_stage?: number }[];
  };
  activities?: {
    activity_status?: string;
    activity_type?: string;
    activity_outcome?: string | null;
    activity_due_date?: string | null;
    activity_completed_at?: string | null;
    activity_owner_name?: string | null;
  }[];
}

interface Conversation {
  status?: string;
  assignee_name?: string | null;
  waiting_since?: string | null;
  last_message?: { direction?: string } | null;
}

const day = (iso: string | null | undefined) => (iso ? iso.slice(0, 10) : "");

/** Data de criação embutida num código ObjectId (24 hex: os 8 primeiros são os segundos desde 1970). */
function objectIdDate(id: string): string | null {
  if (!/^[0-9a-f]{24}$/i.test(id)) return null;
  const sec = parseInt(id.slice(0, 8), 16);
  return sec > 1_400_000_000 ? new Date(sec * 1000).toISOString() : null;
}
const inRange = (d: string, r: DateRange) => d >= r.start && d <= r.end;
const digits = (v: string | null | undefined) => (v ?? "").replace(/\D/g, "").slice(-11);
const hoursBetween = (a: string, b: string) => (new Date(b).getTime() - new Date(a).getTime()) / 3_600_000;

function median(list: number[]): number | null {
  if (!list.length) return null;
  const s = [...list].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function top<T extends { count: number }>(map: Map<string, T>, n: number): T[] {
  return [...map.values()].sort((a, b) => b.count - a.count).slice(0, n);
}

async function conversations(token: string): Promise<CrmInsights["conversations"]> {
  const list: Conversation[] = [];
  for (let page = 1; page <= MAX_CONVERSATION_PAGES; page++) {
    const res = await get<{ conversations?: Conversation[]; has_more?: boolean }>(token, "/conversations", { status: "open", limit: 50, page });
    list.push(...(res.conversations ?? []));
    if (!res.has_more) break;
  }
  const now = new Date().toISOString();
  const by = new Map<string, { name: string; open: number; waiting: number; waits: number[] }>();
  let waiting = 0;
  let unassigned = 0;
  let stale = 0;
  const waits: number[] = [];
  for (const c of list) {
    const name = c.assignee_name?.trim() || "Sem atendente";
    if (!c.assignee_name?.trim()) unassigned++;
    const a = by.get(name) ?? { name, open: 0, waiting: 0, waits: [] };
    a.open++;
    if (c.waiting_since && c.last_message?.direction === "incoming") {
      const h = Math.max(0, hoursBetween(c.waiting_since, now));
      // Esperando há mais de 7 dias: conversa abandonada, conta à parte (não distorce o tempo de espera atual).
      if (h > STALE_WAIT_H) {
        stale++;
        by.set(name, a);
        continue;
      }
      a.waiting++;
      a.waits.push(h);
      waits.push(h);
      waiting++;
    }
    by.set(name, a);
  }
  return {
    open: list.length,
    waiting,
    staleWaiting: stale,
    unassigned,
    oldestWaitH: waits.length ? Math.max(...waits) : null,
    byAssignee: [...by.values()]
      .map((a) => ({ name: a.name, open: a.open, waiting: a.waiting, oldestWaitH: a.waits.length ? Math.max(...a.waits) : null }))
      .sort((a, b) => b.waiting - a.waiting || b.open - a.open),
  };
}

export async function fetchCrmInsights(clientId: number, range: DateRange, prev: DateRange): Promise<CrmInsights | null> {
  const conn = await getSellbotConnection(clientId);
  if (!conn) return null;
  const token = conn.token;
  const notes: string[] = [];
  const today = new Date().toISOString().slice(0, 10);

  const [pipelines, reasons] = await Promise.all([
    sellbotPipelines(token),
    get<{ lost_reasons?: { value: string; label: string }[] }>(token, "/crm/lost-reasons").catch(() => ({ lost_reasons: [] })),
  ]);
  const reasonLabel = new Map((reasons.lost_reasons ?? []).map((r) => [r.value, r.label]));

  // Negócios criados no período (e no anterior, só para comparar a entrada), por funil.
  const perPipeline = await Promise.all(
    pipelines.map(async (p) => {
      const closed = (status: string) => deals(token, { pipeline_id: p.id, status, date_from: prev.start, date_to: today });
      const [stages, won, lost, open] = await Promise.all([
        get<{ pipeline?: { pipeline_stages?: { stage_id: string; stage_name: string; stage_index?: number; stage_active?: boolean }[] } }>(
          token, `/crm/pipelines/${encodeURIComponent(p.id)}`,
        ).then((r) => (r.pipeline?.pipeline_stages ?? []).filter((s) => s.stage_active !== false).sort((a, b) => num(a.stage_index) - num(b.stage_index)))
          .catch(() => []),
        closed("won"),
        closed("lost"),
        deals(token, { pipeline_id: p.id, status: "open" }),
      ]);
      const all = [
        ...won.list.map((d) => ({ d, status: "won" as const })),
        ...lost.list.map((d) => ({ d, status: "lost" as const })),
        ...open.list.map((d) => ({ d, status: "open" as const })),
      ];
      return {
        p,
        inGlobal: conn.globalPipelines === null || conn.globalPipelines.includes(p.id),
        stages: stages.map((s) => ({ id: s.stage_id, name: s.stage_name })),
        cur: all.filter((x) => inRange(day(x.d.deal_date_added), range)),
        prevCount: all.filter((x) => inRange(day(x.d.deal_date_added), prev)).length,
      };
    }),
  );

  const rows = perPipeline.flatMap((x) => x.cur.map((c) => ({ ...c, pipe: x })));
  rows.sort((a, b) => (b.d.deal_date_added ?? "").localeCompare(a.d.deal_date_added ?? ""));
  if (rows.length > MAX_DETAILS) notes.push(`Muitos negócios no período: a análise de etapas e da equipe usa os ${MAX_DETAILS} mais recentes.`);
  const detailed = rows.slice(0, MAX_DETAILS);

  const deadline = Date.now() + DETAILS_BUDGET_MS;
  const readDetail = (r: (typeof detailed)[number]) =>
    Date.now() > deadline ? Promise.resolve(null) : get<DealDetail>(token, `/crm/deals/${encodeURIComponent(r.d.deal_id)}`).catch(() => null);
  const [details, leadInfo, conv] = await Promise.all([
    Promise.all(detailed.map(readDetail)),
    (async () => {
      // Data de cadastro do lead: o código do lead traz a data de criação (formato ObjectId; conferido na API).
      // Só os códigos em outro formato precisam abrir o detalhe do lead.
      const ids = [...new Set(rows.map((r) => r.d.lead_id).filter((x): x is string => Boolean(x)))];
      const out = new Map<string, { date_added: string | null; is_customer: boolean }>();
      const other = ids.filter((id) => {
        const at = objectIdDate(id);
        if (at) out.set(id, { date_added: at, is_customer: false });
        return !at;
      }).slice(0, 200);
      const list = await Promise.all(other.map((id) => leadDetail(token, id)));
      other.forEach((id, i) => out.set(id, { date_added: list[i]?.date_added ?? null, is_customer: Boolean(list[i]?.is_customer) }));
      return out;
    })(),
    conversations(token).catch(() => {
      notes.push("Não foi possível ler as conversas do WhatsApp na Sellbot.");
      return null;
    }),
  ]);
  // Falha passageira (limite de chamadas): tenta de novo, uma a uma, os detalhes que não vieram.
  for (let i = 0; i < details.length && Date.now() <= deadline; i++) {
    if (details[i] === null) details[i] = await readDetail(detailed[i]);
  }
  const missing = details.filter((d) => d === null).length;
  if (missing) {
    notes.push(Date.now() > deadline
      ? `A Sellbot limitou o ritmo das consultas: ${missing} negócio(s) ficaram fora da análise de etapas e da equipe (tempo máximo do relatório).`
      : `${missing} negócio(s) sem detalhe disponível ficaram fora da análise de etapas e da equipe.`);
  }

  /* ---------- entrada de leads: novos x já cadastrados ---------- */
  const contacts = new Map<string, { existing: boolean; customer: boolean }>();
  for (const r of rows) {
    const key = digits(r.d.lead_phone) || r.d.lead_id || `deal:${r.d.deal_id}`;
    const lead = r.d.lead_id ? leadInfo.get(r.d.lead_id) : null;
    const existing = Boolean(lead?.date_added && day(lead.date_added) < range.start);
    const cur = contacts.get(key);
    contacts.set(key, { existing: (cur?.existing ?? false) || existing, customer: (cur?.customer ?? false) || Boolean(lead?.is_customer) });
  }
  const contactKey = (d: Deal) => digits(d.lead_phone) || d.lead_id || `deal:${d.deal_id}`;

  /* ---------- etapas, agendamentos, equipe ---------- */
  const funnels = new Map<string, CrmFunnel & { days: number[][] }>();
  for (const x of perPipeline) {
    funnels.set(x.p.id, {
      id: x.p.id, name: x.p.name, inGlobal: x.inGlobal, created: x.cur.length,
      won: x.cur.filter((c) => c.status === "won").length, lost: x.cur.filter((c) => c.status === "lost").length,
      stages: x.stages.map((s) => ({ name: s.name, reached: 0, open: 0, lost: 0, avgDays: null, schedule: SCHEDULE.test(s.name) })),
      days: x.stages.map(() => []),
    });
  }

  const owners = new Map<string, CrmOwnerStats & { firsts: number[] }>();
  const ownerOf = (name: string) => {
    let o = owners.get(name);
    if (!o) owners.set(name, (o = { name, leads: 0, contacted: 0, firstContactMedianH: null, attempts: 0, noAnswer: 0, scheduled: 0, won: 0, lost: 0, overdue: 0, firsts: [] }));
    return o;
  };
  const sources = new Map<string, { source: string; entries: number; newContacts: number; existing: number; scheduled: number; won: number; count: number; seen: Set<string> }>();
  const terms = new Map<string, { term: string; leads: number; scheduled: number; won: number; count: number }>();
  const lostReasons = new Map<string, { reason: string; count: number; beforeSchedule: number }>();
  const tags = new Map<string, { tag: string; count: number }>();
  const firsts: number[] = [];
  let contactedTotal = 0;
  let notContacted = 0;
  let attempts = 0;
  let noAnswer = 0;
  let scheduledTotal = 0;

  rows.forEach((r, i) => {
    const d = r.d;
    const det = i < detailed.length ? details[i] : null;
    const f = funnels.get(r.pipe.p.id)!;
    const idx = new Map(r.pipe.stages.map((s, k) => [s.id, k]));
    const scheduleIdx = f.stages.findIndex((s) => s.schedule);

    // Etapa mais avançada alcançada (histórico + etapa atual); ganho conta como funil completo.
    let maxIdx = d.deal_stage_id ? idx.get(d.deal_stage_id) ?? 0 : 0;
    for (const s of det?.timeline?.stages ?? []) {
      const k = s.stage_id ? idx.get(s.stage_id) : undefined;
      if (k === undefined) continue;
      maxIdx = Math.max(maxIdx, k);
      if (typeof s.days_in_stage === "number" && s.exited_at) f.days[k].push(s.days_in_stage);
    }
    if (r.status === "won") maxIdx = f.stages.length - 1;
    if (det || r.status === "won") for (let k = 0; k <= maxIdx && k < f.stages.length; k++) f.stages[k].reached++;
    const cur = d.deal_stage_id ? idx.get(d.deal_stage_id) : undefined;
    if (cur !== undefined) {
      if (r.status === "open") f.stages[cur].open++;
      if (r.status === "lost") f.stages[cur].lost++;
    }
    const scheduled = r.status === "won" || (scheduleIdx >= 0 && maxIdx >= scheduleIdx);
    if (scheduled) scheduledTotal++;

    // Contato: primeira atividade concluída; avanço de etapa também conta como contato feito.
    const acts = det?.activities ?? [];
    const done = acts.filter((a) => a.activity_status === "completed" && a.activity_completed_at);
    const first = done.map((a) => a.activity_completed_at!).sort()[0];
    const contacted = Boolean(first) || maxIdx > 0 || r.status === "won";
    const o = ownerOf(d.deal_owner_name?.trim() || "Sem responsável");
    o.leads++;
    if (det) {
      if (contacted) {
        o.contacted++;
        contactedTotal++;
      } else notContacted++;
      if (first && d.deal_date_added) {
        const h = Math.max(0, hoursBetween(d.deal_date_added, first));
        o.firsts.push(h);
        firsts.push(h);
      }
      const na = done.filter((a) => NO_ANSWER.test(a.activity_outcome ?? "")).length;
      o.attempts += done.length;
      o.noAnswer += na;
      attempts += done.length;
      noAnswer += na;
      o.overdue += acts.filter((a) => a.activity_status === "pending" && a.activity_due_date && a.activity_due_date < today).length;
    }
    if (scheduled) o.scheduled++;
    if (r.status === "won") o.won++;
    if (r.status === "lost") o.lost++;

    // Origem, termo, motivo de perda, etiquetas.
    const ck = contactKey(d);
    const info = contacts.get(ck);
    const src = sourceOf(d);
    const s = sources.get(src) ?? { source: src, entries: 0, newContacts: 0, existing: 0, scheduled: 0, won: 0, count: 0, seen: new Set<string>() };
    s.entries++;
    s.count++;
    if (!s.seen.has(ck)) {
      s.seen.add(ck);
      if (info?.existing) s.existing++;
      else s.newContacts++;
    }
    if (scheduled) s.scheduled++;
    if (r.status === "won") s.won++;
    sources.set(src, s);

    const term = d.utm_term?.trim().toLowerCase();
    if (term) {
      const t = terms.get(term) ?? { term, leads: 0, scheduled: 0, won: 0, count: 0 };
      t.leads++;
      t.count++;
      if (scheduled) t.scheduled++;
      if (r.status === "won") t.won++;
      terms.set(term, t);
    }
    if (r.status === "lost") {
      const raw = d.deal_lost_reason?.trim();
      const reason = raw ? reasonLabel.get(raw) ?? raw : "Sem motivo informado";
      const l = lostReasons.get(reason) ?? { reason, count: 0, beforeSchedule: 0 };
      l.count++;
      if (scheduleIdx >= 0 && maxIdx < scheduleIdx) l.beforeSchedule++;
      lostReasons.set(reason, l);
    }
    for (const tg of d.deal_tags ?? []) {
      const name = String(tg).trim();
      if (!name) continue;
      const t = tags.get(name) ?? { tag: name, count: 0 };
      t.count++;
      tags.set(name, t);
    }
  });

  const existingContacts = [...contacts.values()].filter((c) => c.existing).length;
  return {
    leads: {
      entries: rows.length,
      uniqueContacts: contacts.size,
      repeated: rows.length - contacts.size,
      newContacts: contacts.size - existingContacts,
      existingContacts,
      customers: [...contacts.values()].filter((c) => c.customer).length,
      prevEntries: perPipeline.reduce((a, x) => a + x.prevCount, 0),
    },
    sources: [...sources.values()].sort((a, b) => b.entries - a.entries).map(({ count: _c, seen: _s, ...x }) => x),
    terms: top(terms, 20).map(({ count: _c, ...x }) => x),
    funnels: [...funnels.values()]
      .filter((f) => f.created > 0)
      .map(({ days, ...f }) => ({
        ...f,
        stages: f.stages.map((s, k) => ({ ...s, avgDays: days[k].length ? days[k].reduce((a, b) => a + b, 0) / days[k].length : null })),
      })),
    scheduled: scheduledTotal,
    lostReasons: top(lostReasons, 12),
    tags: top(tags, 15),
    owners: [...owners.values()]
      .map(({ firsts: f, ...o }) => ({ ...o, firstContactMedianH: median(f) }))
      .sort((a, b) => b.leads - a.leads),
    response: {
      contacted: contactedTotal,
      notContacted,
      medianH: median(firsts),
      within1h: firsts.filter((h) => h <= 1).length,
      within24h: firsts.filter((h) => h > 1 && h <= 24).length,
      over24h: firsts.filter((h) => h > 24).length,
      attempts,
      noAnswer,
    },
    conversations: conv,
    notes,
  };
}
