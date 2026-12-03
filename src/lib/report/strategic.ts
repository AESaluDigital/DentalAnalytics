import { ATTENTION_RULES } from "../attention-rules";
import { int, money, pct } from "../format";
import { ratio } from "../metrics";
import type { AdsPlatformData, CrmFunnel, CrmInsights, ReportData } from "../types";

/**
 * Relatório estratégico: gargalos e pontos de atenção calculados a partir dos números
 * (sem IA; a IA recebe este mesmo resumo para escrever a análise).
 */

export type FindingLevel = "critical" | "warn" | "good" | "info";
export interface Finding {
  level: FindingLevel;
  area: "Atendimento" | "Funil" | "Equipe" | "Campanhas" | "Leads" | "Qualificação";
  text: string;
}

/** Horas em texto curto: "25 min", "3,4 h", "2,1 dias". */
export function hoursText(h: number | null): string {
  if (h === null) return "–";
  if (h < 1) return `${Math.max(1, Math.round(h * 60))} min`;
  if (h < 48) return `${h.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} h`;
  return `${(h / 24).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} dias`;
}

/** Passo do funil com a menor taxa de avanço (etapa anterior com pelo menos 5 negócios). */
export function bottleneck(f: CrmFunnel): { from: string; to: string; rate: number } | null {
  let worst: { from: string; to: string; rate: number } | null = null;
  for (let i = 1; i < f.stages.length; i++) {
    const prev = f.stages[i - 1].reached;
    if (prev < 5) continue;
    const rate = f.stages[i].reached / prev;
    if (!worst || rate < worst.rate) worst = { from: f.stages[i - 1].name, to: f.stages[i].name, rate };
  }
  return worst;
}

/** Leads analisados em detalhe (contatados + sem contato). */
export const analyzed = (c: CrmInsights) => c.response.contacted + c.response.notContacted;

function campaignFindings(name: string, p: AdsPlatformData, out: Finding[]): void {
  const cur = p.currency;
  const noConv = p.campaigns.filter((c) => c.spend >= 100 && c.conversions === 0);
  if (noConv.length) {
    out.push({
      level: "critical", area: "Campanhas",
      text: `${name}: ${noConv.length} campanha(s) investiram sem gerar leads (${noConv.slice(0, 3).map((c) => `${c.name} — ${money(c.spend, cur)}`).join("; ")}).`,
    });
  }
  const expensive = p.campaigns.filter((c) => c.conversions > 0 && c.spend / c.conversions > ATTENTION_RULES.cpl.warn).sort((a, b) => b.spend - a.spend);
  if (expensive.length) {
    out.push({
      level: expensive.some((c) => c.spend / c.conversions > ATTENTION_RULES.cpl.critical) ? "critical" : "warn", area: "Campanhas",
      text: `${name}: CPL acima de ${money(ATTENTION_RULES.cpl.warn, cur)} em ${expensive.slice(0, 3).map((c) => `${c.name} (${money(c.spend / c.conversions, cur)})`).join("; ")}.`,
    });
  }
  const lowConv = p.campaigns.filter((c) => c.clicks >= 50 && c.conversions / c.clicks < ATTENTION_RULES.conversionRate.warn);
  if (lowConv.length) {
    out.push({
      level: "warn", area: "Campanhas",
      text: `${name}: conversão de cliques em leads abaixo de ${pct(ATTENTION_RULES.conversionRate.warn, 0)} em ${lowConv.slice(0, 3).map((c) => `${c.name} (${pct(c.conversions / c.clicks)})`).join("; ")} — revisar página/formulário e público.`,
    });
  }
  const best = p.campaigns.filter((c) => c.conversions >= 5).sort((a, b) => a.spend / a.conversions - b.spend / b.conversions)[0];
  if (best) out.push({ level: "good", area: "Campanhas", text: `${name}: melhor custo por lead em ${best.name} (${money(best.spend / best.conversions, cur)}, ${int(best.conversions)} leads) — candidata a receber mais verba.` });
}

export function strategicFindings(data: ReportData): Finding[] {
  const out: Finding[] = [];
  if (data.meta.status === "ok") campaignFindings("Meta Ads", data.meta.data, out);
  if (data.googleAds.status === "ok") campaignFindings("Google Ads", data.googleAds.data, out);

  const crm = data.crm?.status === "ok" ? data.crm.data : null;
  if (!crm) return out;
  const r = crm.response;
  const total = analyzed(crm);

  // Leads
  if (crm.leads.entries > 0) {
    const rep = crm.leads.repeated / crm.leads.entries;
    if (rep >= 0.15) out.push({ level: "warn", area: "Leads", text: `${pct(rep)} das entradas no CRM são do mesmo contato entrando de novo (${int(crm.leads.repeated)} repetidas) — revisar duplicidade de formulários/integrações.` });
    const ex = ratio(crm.leads.existingContacts, crm.leads.uniqueContacts);
    if (ex !== null && ex >= 0.25) out.push({ level: "info", area: "Leads", text: `${pct(ex)} dos contatos do período já estavam cadastrados antes: a mídia também está trazendo de volta contatos antigos.` });
  }

  // Atendimento
  if (r.medianH !== null) {
    if (r.medianH > 24) out.push({ level: "critical", area: "Atendimento", text: `Tempo mediano até o primeiro contato registrado: ${hoursText(r.medianH)}. Lead esfria rápido — o ideal é falar na primeira hora.` });
    else if (r.medianH > 1) out.push({ level: "warn", area: "Atendimento", text: `Tempo mediano até o primeiro contato registrado: ${hoursText(r.medianH)} (ideal: até 1 h). Só ${pct(ratio(r.within1h, r.within1h + r.within24h + r.over24h))} foram contatados na primeira hora.` });
    else out.push({ level: "good", area: "Atendimento", text: `Primeiro contato rápido: mediana de ${hoursText(r.medianH)} após a entrada do lead.` });
  }
  if (total > 0 && r.notContacted / total >= 0.1) {
    out.push({ level: r.notContacted / total >= 0.25 ? "critical" : "warn", area: "Atendimento", text: `${int(r.notContacted)} leads (${pct(r.notContacted / total)}) sem nenhum contato registrado no CRM.` });
  }
  if (r.attempts >= 20 && r.noAnswer / r.attempts >= 0.4) {
    out.push({ level: "warn", area: "Atendimento", text: `${pct(r.noAnswer / r.attempts)} das tentativas de contato ficaram sem sucesso (não atendida/sem resposta) — testar outros horários, WhatsApp e cadência de follow-up.` });
  }
  if (crm.conversations && (crm.conversations.staleWaiting ?? 0) > 0) {
    out.push({ level: "warn", area: "Atendimento", text: `${int(crm.conversations.staleWaiting!)} conversa(s) abertas no WhatsApp com mensagem do contato sem resposta há mais de 7 dias — responder ou encerrar.` });
  }
  if (crm.conversations && crm.conversations.waiting > 0) {
    const c = crm.conversations;
    out.push({
      level: (c.oldestWaitH ?? 0) > 24 ? "critical" : (c.oldestWaitH ?? 0) > 1 ? "warn" : "info", area: "Atendimento",
      text: `${int(c.waiting)} conversa(s) no WhatsApp aguardando resposta no momento da geração (últimos 7 dias); a mais antiga espera há ${hoursText(c.oldestWaitH)}.${c.unassigned ? ` ${int(c.unassigned)} conversa(s) aberta(s) sem atendente.` : ""}`,
    });
  }

  // Funil
  const entries = crm.funnels.reduce((a, f) => a + f.created, 0);
  if (entries > 0 && crm.funnels.some((f) => f.stages.some((s) => s.schedule))) {
    out.push({ level: "info", area: "Funil", text: `${int(crm.scheduled)} de ${int(entries)} leads (${pct(crm.scheduled / entries)}) chegaram ao agendamento.` });
  }
  for (const f of crm.funnels) {
    if (f.created < 10) continue;
    const b = bottleneck(f);
    if (b && b.rate < 0.6) out.push({ level: b.rate < 0.3 ? "critical" : "warn", area: "Funil", text: `Gargalo no funil ${f.name}: de "${b.from}" para "${b.to}" só ${pct(b.rate)} avançam.` });
    const stuck = f.stages.filter((s) => s.open >= 5).sort((a, b) => b.open - a.open)[0];
    if (stuck) out.push({ level: "info", area: "Funil", text: `Funil ${f.name}: ${int(stuck.open)} leads parados em "${stuck.name}"${stuck.avgDays !== null ? ` (tempo médio na etapa: ${stuck.avgDays.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} dias)` : ""}.` });
  }

  // Qualificação
  const lostTotal = crm.lostReasons.reduce((a, l) => a + l.count, 0);
  const topLost = crm.lostReasons[0];
  if (topLost && lostTotal >= 5) {
    out.push({ level: "info", area: "Qualificação", text: `Principal motivo de perda: "${topLost.reason}" (${pct(topLost.count / lostTotal)} das perdas${topLost.beforeSchedule ? `; ${int(topLost.beforeSchedule)} antes do agendamento` : ""}).` });
    const noReason = crm.lostReasons.find((l) => l.reason === "Sem motivo informado");
    if (noReason && noReason.count / lostTotal >= 0.2) out.push({ level: "warn", area: "Qualificação", text: `${pct(noReason.count / lostTotal)} das perdas estão sem motivo informado — sem isso não dá para corrigir a causa.` });
  }

  // Equipe
  const people = crm.owners.filter((o) => o.name !== "Sem responsável" && o.leads >= 5);
  const unowned = crm.owners.find((o) => o.name === "Sem responsável");
  if (unowned && unowned.leads > 0) out.push({ level: "warn", area: "Equipe", text: `${int(unowned.leads)} lead(s) sem responsável definido no CRM.` });
  if (people.length >= 2) {
    const avg = ratio(people.reduce((a, o) => a + o.scheduled, 0), people.reduce((a, o) => a + o.leads, 0)) ?? 0;
    const sorted = [...people].sort((a, b) => b.scheduled / b.leads - a.scheduled / a.leads);
    const best = sorted[0];
    const worst = sorted[sorted.length - 1];
    if (avg > 0 && best.scheduled / best.leads > avg) out.push({ level: "good", area: "Equipe", text: `${best.name} tem a maior taxa de agendamento: ${pct(best.scheduled / best.leads)} dos leads (média da equipe: ${pct(avg)}).` });
    if (avg > 0 && worst.scheduled / worst.leads < avg * 0.7) out.push({ level: "warn", area: "Equipe", text: `${worst.name} agenda ${pct(worst.scheduled / worst.leads)} dos leads, abaixo da média da equipe (${pct(avg)}).` });
    const slow = people.filter((o) => o.firstContactMedianH !== null && o.firstContactMedianH > 1).sort((a, b) => b.firstContactMedianH! - a.firstContactMedianH!)[0];
    if (slow) out.push({ level: slow.firstContactMedianH! > 24 ? "critical" : "warn", area: "Equipe", text: `${slow.name} demora mais para o primeiro contato: mediana de ${hoursText(slow.firstContactMedianH)}.` });
    const lowContact = people.filter((o) => o.contacted / o.leads < 0.8).sort((a, b) => a.contacted / a.leads - b.contacted / b.leads)[0];
    if (lowContact) out.push({ level: "warn", area: "Equipe", text: `${lowContact.name} registrou contato em só ${pct(lowContact.contacted / lowContact.leads)} dos leads (${int(lowContact.leads - lowContact.contacted)} sem contato).` });
  }
  for (const o of crm.owners.filter((x) => x.overdue >= 3).sort((a, b) => b.overdue - a.overdue).slice(0, 3)) {
    out.push({ level: "warn", area: "Equipe", text: `${o.name} tem ${int(o.overdue)} atividade(s) atrasada(s) nos leads do período.` });
  }

  const order: Record<FindingLevel, number> = { critical: 0, warn: 1, info: 2, good: 3 };
  return out.sort((a, b) => order[a.level] - order[b.level]);
}
