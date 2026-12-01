import "server-only";
import { ensureSchema, query } from "./db";
import { addDays, daysBetween, eachDay, isIsoDate, previousRange, todayIso } from "./dates";
import { env } from "./env";
import { listSellbotConnections } from "./platforms/sellbot";
import { metaAccountFunds, metaDailySpend, metaTotals } from "./platforms/meta";
import { googleAccountBudget, googleDailySpend, googleTotals } from "./platforms/google-ads";
import { demoGoogleAds, demoMeta } from "./platforms/demo";
import { PlatformError } from "./platforms/http";
import { EMPTY_ADS, ratio, sumAds } from "./metrics";
import { getSnapshot } from "./snapshots";
import type { AccountFunds, AdsTotals, ClientRow, DateRange } from "./types";

/**
 * Visão geral da carteira: métricas básicas de mídia (Meta + Google Ads) de todos os clientes ativos no mês,
 * comparadas com a média dos clientes e com o orçamento do mês. Consultas leves (só totais) e cache curto.
 */

export interface OverviewClient {
  id: number;
  name: string;
  platforms: { meta: boolean; google: boolean; ga4: boolean; sellbot: boolean };
  currency: string;
  totals: AdsTotals;
  /** Plataformas que falharam (as que responderam entram nos números). */
  errors: string[];
  kpis: {
    cpl: number | null;
    cpc: number | null;
    ctr: number | null;
    conversionRate: number | null;
    roas: number | null;
  };
  /** Orçamento do mês (total definido ou soma das plataformas); null = não definido. */
  budget: number | null;
  /** Quanto do orçamento já deveria ter sido investido até o fim do período (proporcional aos dias). */
  expected: number | null;
  /** Investimento ÷ esperado − 1 (ex.: 0,15 = 15% acima do ritmo do orçamento). */
  pace: number | null;
  /** Mesmas métricas no período anterior (null = não foi possível consultar). */
  previous: { totals: AdsTotals; kpis: OverviewClient["kpis"] } | null;
  /** Saldo de hoje em cada conta de anúncios e quantos dias ele dura no ritmo atual. */
  funds: ChannelFunds[];
}

export interface ChannelFunds {
  key: "meta" | "google";
  label: string;
  currency: string;
  /** Saldo disponível informado pela conta (null = a conta não informa / sem limite). */
  remaining: number | null;
  /** Gasto médio diário dos últimos 7 dias completos. */
  avgDaily: number;
  /** Dias de saldo: saldo ÷ gasto médio (ou ÷ orçamento diário sem gasto recente); null = não dá para calcular. */
  days: number | null;
  /** Texto da conta quando não há saldo numérico (ex.: cartão de crédito). */
  text: string | null;
}

export type AttentionLevel = "warn" | "critical";

export interface AttentionReason {
  key: "conversion" | "cpl" | "budget" | "comment";
  level: AttentionLevel;
  text: string;
}

/**
 * Regras fixas do ponto de atenção, em dois níveis: atenção e crítico.
 * Mudar aqui muda a Visão geral inteira (tabela, lista e legenda).
 */
export const ATTENTION_RULES = {
  /** CPL acima de R$ 40 = atenção; acima de R$ 60 = crítico. */
  cpl: { warn: 40, critical: 60 },
  /** % de conversão (conversões ÷ cliques) abaixo de 8% = atenção; abaixo de 5% = crítico. */
  conversionRate: { warn: 0.08, critical: 0.05 },
  /** Investimento fora de ±10% do orçado = atenção; fora de ±25% = crítico. */
  budget: { warn: 0.1, critical: 0.25 },
  /** Só a cor da coluna "Dias de saldo" (não conta como ponto de atenção): até 7 dias laranja, até 3 dias vermelho. */
  fundsDays: { warn: 7, critical: 3 },
} as const;

export interface Overview {
  month: string;
  range: DateRange;
  /** Fração do mês considerada no orçamento (1 = mês completo). */
  monthFraction: number;
  clients: OverviewClient[];
  averages: { conversionRate: number | null; cpl: number | null };
  /** Período de comparação: os mesmos dias (mesma quantidade) do mês anterior; null = sem dia completo para comparar. */
  previousRange: DateRange | null;
  /** true no dia 1: o mês atual só tem o dia de hoje, ainda em andamento (sem comparação justa). */
  partialToday: boolean;
  /** Período escolhido por datas (início/fim), em vez de um mês. */
  custom: boolean;
  previousAverages: { conversionRate: number | null; cpl: number | null };
  fetchedAt: number;
  /** Mostrando a versão salva enquanto a nova é buscada em segundo plano. */
  refreshing?: boolean;
}

/** Tolerância do investimento em relação ao orçamento: ±10%. */
export const BUDGET_TOLERANCE = ATTENTION_RULES.budget.warn;

const daysIn = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
};

/**
 * Mês pedido (YYYY-MM) → período. Mês atual: do dia 1 até ONTEM (só dias completos — hoje ainda está em andamento e
 * distorceria a comparação); no dia 1 não há dia completo, então mostra hoje sem comparação. Meses anteriores: inteiros.
 */
export function monthRange(month: string | undefined, today = todayIso()): { month: string; range: DateRange; fraction: number; partialToday: boolean } {
  const current = today.slice(0, 7);
  const m = month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month) && month <= current ? month : current;
  const start = `${m}-01`;
  const days = daysIn(start);
  if (m === current) {
    const day = Number(today.slice(8, 10));
    if (day === 1) return { month: start, range: { start, end: today }, fraction: 1 / days, partialToday: true };
    return { month: start, range: { start, end: addDays(today, -1) }, fraction: (day - 1) / days, partialToday: false };
  }
  return { month: start, range: { start, end: addDays(start, days - 1) }, fraction: 1, partialToday: false };
}

export interface Period {
  /** Primeiro dia do mês do início (rótulo e orçamento). */
  month: string;
  range: DateRange;
  prevRange: DateRange | null;
  fraction: number;
  partialToday: boolean;
  custom: boolean;
}

/**
 * Período da visão geral: por datas (start/end, até 366 dias; compara com os mesmos N dias imediatamente anteriores)
 * ou por mês (compara com os mesmos dias do mês anterior).
 */
export function resolvePeriod(sp: { month?: string; start?: string; end?: string }, today = todayIso()): Period {
  const { start, end } = sp;
  if (start && end && isIsoDate(start) && isIsoDate(end) && start <= end && end <= today && daysBetween({ start, end }) <= 366) {
    const range = { start, end };
    return { month: `${start.slice(0, 8)}01`, range, prevRange: previousRange(range), fraction: 1, partialToday: false, custom: true };
  }
  const m = monthRange(sp.month, today);
  return { ...m, prevRange: m.partialToday ? null : comparisonRange(m.range), custom: false };
}

/** Mês anterior com a MESMA quantidade de dias (do dia 1 em diante; limitada ao tamanho do mês anterior). */
export function comparisonRange(range: DateRange): DateRange {
  const start = addDays(range.start, -1).slice(0, 8) + "01";
  const len = Number(range.end.slice(8, 10)) - Number(range.start.slice(8, 10)) + 1;
  return { start, end: addDays(start, Math.min(len, daysIn(start)) - 1) };
}

const CLIENT_COLS = "id, name, meta_ad_account_id, meta_conversion_action, google_ads_customer_id, ga4_property_id, active";

const errText = (err: unknown, platform: string) =>
  err instanceof PlatformError ? `${platform}: ${err.message}` : `${platform}: erro inesperado`;

const kpisOf = (t: AdsTotals): OverviewClient["kpis"] => ({
  cpl: ratio(t.spend, t.conversions),
  cpc: ratio(t.spend, t.clicks),
  ctr: ratio(t.clicks, t.impressions),
  conversionRate: ratio(t.conversions, t.clicks),
  roas: ratio(t.conversionValue, t.spend),
});

async function periodTotals(c: ClientRow, range: DateRange): Promise<{ currency: string; totals: AdsTotals; errors: string[] }> {
  const demo = env().DEMO_MODE === "true";
  const prev = previousRange(range);
  const errors: string[] = [];
  let currency = "BRL";
  const parts = await Promise.all([
    c.meta_ad_account_id
      ? (demo
          ? Promise.resolve({ currency: "BRL", totals: demoMeta(c.meta_ad_account_id, c.meta_conversion_action, range, prev).totals })
          : metaTotals(c.meta_ad_account_id, c.meta_conversion_action, range)
        ).catch((e) => (errors.push(errText(e, "Meta Ads")), null))
      : null,
    c.google_ads_customer_id
      ? (demo
          ? Promise.resolve({ currency: "BRL", totals: demoGoogleAds(c.google_ads_customer_id, range, prev).totals })
          : googleTotals(c.google_ads_customer_id, range)
        ).catch((e) => (errors.push(errText(e, "Google Ads")), null))
      : null,
  ]);
  let totals = { ...EMPTY_ADS };
  for (const p of parts) {
    if (!p) continue;
    const { reach: _r, ...t } = p.totals;
    totals = sumAds(totals, t);
    currency = p.currency;
  }
  return { currency, totals, errors };
}

/** Saldo de cada conta de anúncios hoje e o gasto médio dos últimos 7 dias completos. */
async function channelFunds(c: ClientRow): Promise<ChannelFunds[]> {
  const today = todayIso();
  const week = { start: addDays(today, -7), end: addDays(today, -1) };
  if (env().DEMO_MODE === "true") {
    const seed = (id: string) => [...id].reduce((a, ch) => a + ch.charCodeAt(0), 0);
    const fake = (key: ChannelFunds["key"], label: string, id: string): ChannelFunds => {
      const avgDaily = 80 + (seed(id) % 120);
      const remaining = avgDaily * ((seed(id) % 25) + 1);
      return { key, label, currency: "BRL", remaining, avgDaily, days: remaining / avgDaily, text: null };
    };
    return [
      ...(c.meta_ad_account_id ? [fake("meta", "Meta", c.meta_ad_account_id)] : []),
      ...(c.google_ads_customer_id ? [fake("google", "Google", c.google_ads_customer_id)] : []),
    ];
  }
  const one = async (
    key: ChannelFunds["key"], label: string, id: string | null,
    spend: (id: string) => Promise<{ currency: string; daily: { spend: number }[] }>,
    funds: (id: string) => Promise<AccountFunds>,
  ): Promise<ChannelFunds | null> => {
    if (!id) return null;
    const [s, f] = await Promise.allSettled([spend(id), funds(id)]);
    const avgDaily = s.status === "fulfilled" ? s.value.daily.reduce((a, d) => a + d.spend, 0) / 7 : 0;
    const acc = f.status === "fulfilled" ? f.value : null;
    const remaining = acc?.remaining ?? null;
    // Sem gasto na semana, estima pelo orçamento diário das campanhas ativas.
    const per = avgDaily > 0 ? avgDaily : acc?.dailyBudget ?? 0;
    return {
      key, label,
      currency: s.status === "fulfilled" ? s.value.currency : "BRL",
      remaining,
      avgDaily,
      days: remaining !== null && per > 0 ? remaining / per : null,
      text: acc?.text ?? null,
    };
  };
  const list = await Promise.all([
    one("meta", "Meta", c.meta_ad_account_id, (id) => metaDailySpend(id, week), metaAccountFunds),
    one("google", "Google", c.google_ads_customer_id, (id) => googleDailySpend(id, week), googleAccountBudget),
  ]);
  return list.filter((x): x is ChannelFunds => x !== null);
}

const accountsKey = (c: ClientRow) => [c.id, c.meta_ad_account_id ?? "-", c.meta_conversion_action, c.google_ads_customer_id ?? "-"].join("|");

/** Totais de um período que já terminou não mudam: ficam salvos por 24 h (economiza cota do Google/Meta). */
async function pastTotals(c: ClientRow, range: DateRange) {
  const snap = await getSnapshot(`totals|v1|${accountsKey(c)}|${range.start}|${range.end}`, () => periodTotals(c, range), {
    ttlMs: 24 * 60 * 60_000,
    isPartial: (t) => t.errors.length > 0,
  });
  return snap.data;
}

/** Saldo das contas muda devagar: fica salvo por 30 min. */
async function cachedFunds(c: ClientRow): Promise<ChannelFunds[]> {
  const snap = await getSnapshot(`funds|v1|${accountsKey(c)}|${todayIso()}`, () => channelFunds(c), { ttlMs: 30 * 60_000 });
  return snap.data;
}

async function clientRow(
  c: ClientRow, range: DateRange, prevRange: DateRange | null, budget: number | null, expected: number | null, sellbot: boolean,
): Promise<OverviewClient> {
  const [{ currency, totals, errors }, prev, funds] = await Promise.all([
    periodTotals(c, range),
    prevRange ? pastTotals(c, prevRange) : null,
    cachedFunds(c).catch((): ChannelFunds[] => []),
  ]);
  return {
    id: c.id,
    name: c.name,
    platforms: { meta: !!c.meta_ad_account_id, google: !!c.google_ads_customer_id, ga4: !!c.ga4_property_id, sellbot },
    currency,
    totals,
    errors,
    kpis: kpisOf(totals),
    budget,
    expected,
    // Com alguma plataforma sem responder o investimento está incompleto: não compara com o orçamento.
    pace: expected && expected > 0 && errors.length === 0 ? totals.spend / expected - 1 : null,
    previous: !prev || prev.errors.length ? null : { totals: prev.totals, kpis: kpisOf(prev.totals) },
    funds,
  };
}

const mean = (list: (number | null)[]) => {
  const v = list.filter((x): x is number => x !== null && Number.isFinite(x));
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
};

async function build({ month, range, prevRange, fraction, partialToday, custom }: Period): Promise<Overview> {
  await ensureSchema();
  const [clients, budgets, sellbot] = await Promise.all([
    query<ClientRow>(`SELECT ${CLIENT_COLS} FROM clients WHERE active ORDER BY lower(name)`),
    query<{ client_id: number; month: string; platform: string; amount: string }>(
      "SELECT client_id, month, platform, amount FROM client_budgets WHERE month BETWEEN $1 AND $2",
      [`${range.start.slice(0, 8)}01`, `${range.end.slice(0, 8)}01`],
    ),
    listSellbotConnections(),
  ]);
  /** Orçamento do cliente num mês: o total definido ou a soma das plataformas. */
  const budgetIn = (id: number, m: string): number | null => {
    const rows = budgets.filter((b) => b.client_id === id && b.month === m);
    const total = rows.find((b) => b.platform === "total");
    if (total) return Number(total.amount);
    return rows.length ? rows.reduce((a, b) => a + Number(b.amount), 0) : null;
  };
  /** Orçamento previsto para o período: cada dia vale orçamento do mês ÷ dias do mês (funciona entre meses). */
  const budgetFor = (id: number): { budget: number | null; expected: number | null } => {
    let expected = 0;
    let any = false;
    const months = new Map<string, number>();
    for (const day of eachDay(range)) {
      const m = `${day.slice(0, 8)}01`;
      const b = budgetIn(id, m);
      if (b === null) continue;
      any = true;
      months.set(m, b);
      expected += b / daysIn(m);
    }
    return any ? { budget: [...months.values()].reduce((a, b) => a + b, 0), expected } : { budget: null, expected: null };
  };

  const rows = await Promise.all(clients.map((c) => {
    const b = budgetFor(c.id);
    return clientRow(c, range, prevRange, b.budget, b.expected, sellbot.has(c.id));
  }));
  const prevActive = rows.filter((r) => r.previous && r.previous.totals.spend > 0);
  // Média simples entre os clientes que têm o indicador no período.
  const active = rows.filter((r) => r.totals.spend > 0);
  return {
    month,
    range,
    monthFraction: fraction,
    clients: rows.sort((a, b) => b.totals.spend - a.totals.spend || a.name.localeCompare(b.name, "pt-BR")),
    averages: {
      conversionRate: mean(active.map((r) => r.kpis.conversionRate)),
      cpl: mean(active.map((r) => r.kpis.cpl)),
    },
    previousRange: prevRange,
    partialToday,
    custom,
    previousAverages: {
      conversionRate: mean(prevActive.map((r) => r.previous!.kpis.conversionRate)),
      cpl: mean(prevActive.map((r) => r.previous!.kpis.cpl)),
    },
    fetchedAt: Date.now(),
  };
}

/**
 * Visão geral salva no banco (compartilhada): abre na hora com a última versão e, passados 10 minutos,
 * atualiza em segundo plano. "Atualizar" (force) consulta Meta e Google na hora.
 */
export async function getOverview(period: Period, force = false): Promise<Overview> {
  const key = `overview|v1|${period.range.start}|${period.range.end}|${period.prevRange?.start ?? "-"}`;
  const snap = await getSnapshot(key, () => build(period), {
    force,
    spec: { kind: "overview", period },
    // Alguma plataforma falhou: vale só 1 minuto.
    isPartial: (o) => o.clients.some((c) => c.errors.length > 0),
  });
  return { ...snap.data, fetchedAt: snap.fetchedAt, refreshing: snap.refreshing };
}

const daysLabel = (d: number) => (d < 1 ? "menos de 1 dia" : `${Math.floor(d)} dia${Math.floor(d) === 1 ? "" : "s"}`);

/** Nível de um valor contra a regra: "maior é pior" (CPL, desvio do orçado) ou "menor é pior" (% conversão, dias de saldo). */
function levelOf(v: number, rule: { warn: number; critical: number }, higherIsWorse: boolean): AttentionLevel | null {
  if (higherIsWorse) return v > rule.critical ? "critical" : v > rule.warn ? "warn" : null;
  return v <= rule.critical ? "critical" : v < rule.warn ? "warn" : null;
}

/** % conversão e CPL fora das regras (também destaca a célula na tabela). */
export function metricLevels(c: OverviewClient): { conversion: AttentionLevel | null; cpl: AttentionLevel | null } {
  if (c.totals.spend <= 0) return { conversion: null, cpl: null };
  const R = ATTENTION_RULES;
  return {
    conversion: levelOf(c.kpis.conversionRate ?? 0, R.conversionRate, false),
    // Investiu e não teve conversão: CPL indefinido conta como crítico.
    cpl: c.kpis.cpl === null ? "critical" : levelOf(c.kpis.cpl, R.cpl, true),
  };
}

export function fundsLevel(f: ChannelFunds): AttentionLevel | null {
  return f.days === null ? null : levelOf(f.days, ATTENTION_RULES.fundsDays, false);
}

export { daysLabel };

/** Motivos de atenção pelas regras fixas (comentários em aberto entram à parte, na tela). */
export function attentionReasons(c: OverviewClient, fmt: { pct: (v: number) => string; money: (v: number) => string }): AttentionReason[] {
  const R = ATTENTION_RULES;
  const out: AttentionReason[] = [];
  const lv = metricLevels(c);
  if (lv.conversion) {
    const cr = c.kpis.conversionRate;
    const limit = lv.conversion === "critical" ? R.conversionRate.critical : R.conversionRate.warn;
    out.push({ key: "conversion", level: lv.conversion, text: `% de conversão ${cr === null ? "sem dados" : fmt.pct(cr)} abaixo de ${fmt.pct(limit)}` });
  }
  if (lv.cpl) {
    const cpl = c.kpis.cpl;
    const limit = lv.cpl === "critical" ? R.cpl.critical : R.cpl.warn;
    out.push({ key: "cpl", level: lv.cpl, text: cpl === null ? "Investimento sem nenhuma conversão (CPL indefinido)" : `CPL ${fmt.money(cpl)} acima de ${fmt.money(limit)}` });
  }
  if (c.pace !== null) {
    const level = levelOf(Math.abs(c.pace), R.budget, true);
    if (level) {
      out.push({
        key: "budget", level,
        text: `Investimento ${fmt.pct(Math.abs(c.pace))} ${c.pace > 0 ? "acima" : "abaixo"} do orçado para o período (${fmt.money(c.totals.spend)} de ${fmt.money(c.expected ?? 0)})`,
      });
    }
  }
  // Saldo da conta não entra no ponto de atenção: aparece só como informação na coluna "Dias de saldo".
  return out;
}

/** Nível do cliente: o pior entre os motivos. */
export const levelOfReasons = (r: AttentionReason[]): AttentionLevel | null =>
  r.some((x) => x.level === "critical") ? "critical" : r.length ? "warn" : null;
