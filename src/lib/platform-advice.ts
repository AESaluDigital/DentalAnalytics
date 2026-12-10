import { adsKpis, ratio } from "./metrics";
import type { AdsMetrics, AdsPlatformData, ReportData } from "./types";

/**
 * Quando adicionar mais uma plataforma de anúncios (Meta ou Google) para um cliente que anuncia só em uma.
 * Critérios: taxa de conversão, CPL, ROAS (se houver faturamento) e o tipo dos procedimentos anunciados
 * (necessidade → melhor no Google; desejo → melhor na Meta).
 */

export const ADVICE_RULES = {
  /** Taxa de conversão mínima (conversões ÷ cliques), estritamente acima. */
  conversionRate: 0.08,
  /** CPL máximo em reais, estritamente abaixo. */
  cpl: 40,
  /** ROAS mínimo (faturamento ÷ investimento). */
  roas: 1,
};

export type PlatformKey = "meta" | "googleAds";
export const PLATFORM_LABEL: Record<PlatformKey, string> = { meta: "Meta Ads", googleAds: "Google Ads" };

type ProcType = "need" | "desire" | "both";

/** Procedimentos reconhecidos no nome das campanhas e dos grupos/conjuntos (sem acento, minúsculo). */
const PROCEDURES: { label: string; type: ProcType; re: RegExp }[] = [
  { label: "Siso / extração", type: "need", re: /\b(siso|extra(cao|coes|ir)|exodontia)/ },
  { label: "Urgência / emergência", type: "need", re: /\b(urgen|emergen|24 ?h(oras)?\b|plantao)/ },
  { label: "Dor de dente", type: "need", re: /\b(dor|dores)\b/ },
  { label: "Canal / endodontia", type: "need", re: /\b(canal|endodon)/ },
  { label: "Dente quebrado / restauração", type: "need", re: /\b(dente quebrado|restaura|carie)/ },
  { label: "Implante", type: "both", re: /\b(implant|protocolo|all ?on)/ },
  { label: "Dentadura / prótese", type: "both", re: /\b(dentadura|protese)/ },
  { label: "Lentes / facetas", type: "desire", re: /\b(lente|faceta|laminad)/ },
  { label: "Clareamento", type: "desire", re: /\bclarea/ },
  { label: "Limpeza", type: "desire", re: /\b(limpeza|profilaxia)/ },
  { label: "Botox", type: "desire", re: /\b(botox|toxina)/ },
  { label: "Harmonização / estética facial", type: "desire", re: /\b(harmoniza|facia(l|is)|preenchimento|bichect|estetica)/ },
  { label: "Invisalign / alinhadores", type: "desire", re: /\b(invisalign|alinhador)/ },
  { label: "Ortodontia / aparelho", type: "desire", re: /\b(ortodon|aparelho)/ },
];

const TYPE_LABEL: Record<ProcType, string> = { need: "Necessidade", desire: "Desejo", both: "Necessidade e desejo" };
const BEST_ON: Record<ProcType, string> = { need: "Google (também na Meta)", desire: "Meta (também no Google)", both: "Google e Meta" };
export { TYPE_LABEL, BEST_ON };

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const active = (m: Pick<AdsMetrics, "spend" | "impressions">) => m.spend > 0 || m.impressions > 0;

export interface ProcedureHit {
  label: string;
  type: ProcType;
  /** Campanhas/grupos ativos com o procedimento no nome. */
  items: number;
  spend: number;
  conversions: number;
}

/** Procedimentos anunciados: nome da campanha + do grupo (Google) ou conjunto (Meta); sem detalhamento, só a campanha. */
export function detectProcedures(p: AdsPlatformData): ProcedureHit[] {
  const campName = new Map(p.campaigns.map((c) => [c.id, c.name]));
  const groups = p.breakdown?.adGroups ?? p.metaBreakdown?.adSets;
  const items: (AdsMetrics & { text: string })[] = groups?.length
    ? groups.filter(active).map((g) => ({ ...g, text: `${campName.get(g.campaignId) ?? ""} ${g.name}` }))
    : p.campaigns.filter(active).map((c) => ({ ...c, text: c.name }));
  const hits = new Map<string, ProcedureHit>();
  for (const it of items) {
    const text = norm(it.text);
    for (const proc of PROCEDURES) {
      if (!proc.re.test(text)) continue;
      const h = hits.get(proc.label) ?? { label: proc.label, type: proc.type, items: 0, spend: 0, conversions: 0 };
      h.items++;
      h.spend += it.spend;
      h.conversions += it.conversions;
      hits.set(proc.label, h);
    }
  }
  return [...hits.values()].sort((a, b) => b.spend - a.spend);
}

export type CriterionStatus = "ok" | "fail" | "na";

export interface Criterion {
  key: "conversionRate" | "cpl" | "roas" | "procedures";
  label: string;
  target: string;
  /** Valor atual (número cru; a tela formata). Em procedimentos, a quantidade encontrada. */
  value: number | null;
  status: CriterionStatus;
  /** O que falta para atingir (texto), ou o motivo de não avaliar. */
  gap: string;
}

export interface PlatformAdvice {
  /** Plataforma em uso hoje e a sugerida. */
  current: PlatformKey;
  suggested: PlatformKey;
  currency: string;
  spend: number;
  conversions: number;
  criteria: Criterion[];
  procedures: ProcedureHit[];
  /** Procedimentos que favorecem a plataforma sugerida (necessidade → Google; desejo → Meta; ambos contam). */
  favoring: ProcedureHit[];
  met: number;
  evaluated: number;
  ready: boolean;
  revenueSource: "crm" | "platform" | null;
}

export type AdviceResult =
  | { kind: "single"; advice: PlatformAdvice }
  | { kind: "both" }
  | { kind: "none" };

const brl = (v: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(v);
const pp = (v: number) => `${(v * 100).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} p.p.`;

/** Plataforma em uso: conectada e com investimento no período (com erro conta como em uso, por segurança). */
function inUse(r: ReportData["meta"]): boolean {
  if (r.status === "error") return true;
  return r.status === "ok" && r.data.totals.spend > 0;
}

/** Faturamento do período: CRM (vendas ganhas dos leads criados no período) ou valor de conversão da plataforma. */
function revenueOf(data: ReportData, p: AdsPlatformData): { value: number; source: "crm" | "platform" } | null {
  const sb = data.sellbot;
  if (sb?.status === "ok" && sb.data.v === 2) {
    const won = sb.data.pipelines.filter((x) => x.inGlobal).flatMap((x) => x.entries).filter((e) => e.status === "won");
    if (won.length) return { value: won.reduce((a, e) => a + e.value, 0), source: "crm" };
  }
  if (p.totals.conversionValue > 0) return { value: p.totals.conversionValue, source: "platform" };
  return null;
}

export function platformAdvice(data: ReportData): AdviceResult {
  const meta = inUse(data.meta);
  const google = inUse(data.googleAds);
  if (meta && google) return { kind: "both" };
  if (!meta && !google) return { kind: "none" };
  const current: PlatformKey = meta ? "meta" : "googleAds";
  const suggested: PlatformKey = meta ? "googleAds" : "meta";
  const r = data[current];
  if (r.status !== "ok") return { kind: "none" };
  const p = r.data;
  const k = adsKpis(p.totals);
  const isBrl = p.currency === "BRL";

  const rate = k.conversionRate;
  const cpl = k.cpa;
  const rev = revenueOf(data, p);
  const roas = rev ? ratio(rev.value, p.totals.spend) : null;
  const procedures = detectProcedures(p);
  const wanted: ProcType = suggested === "googleAds" ? "need" : "desire";
  const favoring = procedures.filter((h) => h.type === wanted || h.type === "both");

  const criteria: Criterion[] = [
    {
      key: "conversionRate",
      label: "Taxa de conversão",
      target: `acima de ${ADVICE_RULES.conversionRate * 100}%`,
      value: rate,
      status: rate === null ? "fail" : rate > ADVICE_RULES.conversionRate ? "ok" : "fail",
      gap: rate === null
        ? "sem cliques no período"
        : rate > ADVICE_RULES.conversionRate ? "atingido" : `faltam ${pp(Math.max(ADVICE_RULES.conversionRate - rate, 0.001))} para passar de ${ADVICE_RULES.conversionRate * 100}%`,
    },
    {
      key: "cpl",
      label: "CPL",
      target: `abaixo de ${brl(ADVICE_RULES.cpl)}`,
      value: cpl,
      status: !isBrl ? "na" : cpl === null ? "fail" : cpl < ADVICE_RULES.cpl ? "ok" : "fail",
      gap: !isBrl
        ? `conta em ${p.currency}: meta definida em reais`
        : cpl === null ? "sem conversões no período"
          : cpl < ADVICE_RULES.cpl ? "atingido" : `reduzir ${brl(Math.max(cpl - ADVICE_RULES.cpl, 0.01))} no CPL`,
    },
    {
      key: "roas",
      label: "ROAS (faturamento ÷ investimento)",
      target: "positivo (1x ou mais)",
      value: roas,
      status: roas === null ? "na" : roas >= ADVICE_RULES.roas ? "ok" : "fail",
      gap: roas === null
        ? "sem faturamento disponível (CRM ou valor de conversão): não entra na conta"
        : roas >= ADVICE_RULES.roas ? "atingido" : `faltam ${new Intl.NumberFormat("pt-BR", { style: "currency", currency: p.currency }).format(p.totals.spend - (rev?.value ?? 0))} de faturamento para empatar`,
    },
    {
      key: "procedures",
      label: suggested === "googleAds" ? "Procedimentos de necessidade" : "Procedimentos de desejo",
      target: suggested === "googleAds" ? "anunciar procedimento que vai melhor no Google" : "anunciar procedimento que vai melhor na Meta",
      value: favoring.length,
      status: favoring.length > 0 ? "ok" : "fail",
      gap: favoring.length > 0
        ? favoring.map((h) => h.label).join(", ")
        : procedures.length === 0
          ? "nenhum procedimento reconhecido nos nomes das campanhas e grupos"
          : `os procedimentos anunciados são de ${suggested === "googleAds" ? "desejo" : "necessidade"}, que já vão bem em ${PLATFORM_LABEL[current]}`,
    },
  ];

  const evaluated = criteria.filter((c) => c.status !== "na").length;
  const met = criteria.filter((c) => c.status === "ok").length;
  return {
    kind: "single",
    advice: {
      current, suggested, currency: p.currency, spend: p.totals.spend, conversions: p.totals.conversions,
      criteria, procedures, favoring, met, evaluated, ready: evaluated > 0 && met === evaluated,
      revenueSource: rev?.source ?? null,
    },
  };
}
