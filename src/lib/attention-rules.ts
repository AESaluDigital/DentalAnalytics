/** Sem dependências de servidor: usado na Visão geral e nos relatórios. */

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
