import type { ReportData, SellbotEntry } from "./types";

/** Campanha de anúncio do relatório (Meta ou Google), para reconhecer leads vindos de mídia paga. */
export interface CampaignKey {
  id?: string | null;
  name: string;
}

const norm = (s: string) => s.trim().toLowerCase();

/** utm_medium que indica tráfego pago. */
const PAID_MEDIUMS = new Set([
  "cpc", "ppc", "cpm", "cpv", "paid", "paid_social", "paidsocial", "paid-social", "paid_search", "paidsearch",
  "ads", "ad", "display", "social_paid", "social-paid",
]);

/**
 * Diz se o lead veio de campanha paga (rastreado): tem a campanha da Meta (Lead Ads), a campanha / utm_campaign
 * bate com uma campanha de anúncio do relatório, ou o utm_medium é de mídia paga.
 */
export function trackedMatcher(campaigns: CampaignKey[]): (e: SellbotEntry) => boolean {
  const keys = new Set<string>();
  for (const c of campaigns) {
    if (c.id) keys.add(norm(c.id));
    if (c.name.trim()) keys.add(norm(c.name));
  }
  return (e) =>
    !!e.metaCampaignId ||
    (!!e.campaign && keys.has(norm(e.campaign))) ||
    (!!e.utm.campaign && keys.has(norm(e.utm.campaign))) ||
    (!!e.utm.medium && PAID_MEDIUMS.has(norm(e.utm.medium)));
}

/** Números básicos de um conjunto de leads. */
export function entryStats(entries: SellbotEntry[]) {
  let won = 0, wonValue = 0, lost = 0, open = 0, openValue = 0;
  for (const e of entries) {
    if (e.status === "won") { won++; wonValue += e.value; }
    else if (e.status === "lost") lost++;
    else { open++; openValue += e.value; }
  }
  return { leads: entries.length, won, wonValue, lost, open, openValue };
}
export type EntryStats = ReturnType<typeof entryStats>;

/** Campanhas de anúncio (Meta + Google) de um relatório. */
export function adCampaignKeys(data: ReportData): CampaignKey[] {
  return [data.meta, data.googleAds].flatMap((r) => (r.status === "ok" ? r.data.campaigns.map((c) => ({ id: c.id, name: c.name })) : []));
}
