/** Seções do dashboard que podem ser liberadas para uma conta do portal do cliente (por cliente). */
export const PORTAL_SECTIONS = [
  { key: "overview", label: "Visão geral — mídia paga", desc: "Investimento, cliques, conversões, CPL, ROAS e gráfico diário." },
  { key: "sales", label: "Vendas — CRM (Sellbot)", desc: "Leads, vendas, faturamento, funis e origens (sem dados pessoais)." },
  { key: "meta", label: "Meta Ads", desc: "Indicadores, gráficos, campanhas e anúncios." },
  { key: "google", label: "Google Ads", desc: "Indicadores, gráficos, campanhas e palavras-chave." },
  { key: "ga4", label: "Google Analytics 4", desc: "Sessões, usuários e canais do site." },
] as const;

export type PortalSection = (typeof PORTAL_SECTIONS)[number]["key"];

export const ALL_PORTAL_SECTIONS: PortalSection[] = PORTAL_SECTIONS.map((s) => s.key);

export function isPortalSection(v: string): v is PortalSection {
  return (ALL_PORTAL_SECTIONS as string[]).includes(v);
}
