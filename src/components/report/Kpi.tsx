import { signedPct } from "@/lib/format";
import { METRIC_HELP, type MetricKey } from "@/lib/metric-help";
import InfoTip from "../InfoTip";

/** Indicadores (cards de KPI) usados nas seções do relatório. */

export interface Kpi {
  label: string;
  value: string;
  change: number | null;
  /** true quando queda é boa (custos: CPC, CPM, CPA) */
  lowerIsBetter?: boolean;
  help: MetricKey;
}

/** Indicador sem comparação: sem `change`, o cartão não mostra a linha "vs. anterior" (ex.: resumo por canal). */
export type KpiItem = Omit<Kpi, "change"> & {
  change?: number | null;
  /** O mesmo indicador só com os leads rastreados de campanha paga (o valor principal é o total). */
  tracked?: string;
};

/** Cabeçalho de tabela com o "i" de explicação. */
export function HelpTh({ label, help }: { label: string; help: MetricKey }) {
  return (
    <th className="num">
      <span className="th-help">{label}<InfoTip label={label} text={METRIC_HELP[help]} /></span>
    </th>
  );
}

export function Delta({ change, lowerIsBetter, prevText }: { change: number | null; lowerIsBetter?: boolean; prevText?: string }) {
  const good = change === null || change === 0 ? null : (change > 0) !== !!lowerIsBetter;
  return (
    <span className={`kpi-delta ${good === null ? "" : good ? "up-good" : "down-bad"}`}>
      {change === null ? (
        <span className="muted">sem comparação</span>
      ) : (
        <>
          <span aria-hidden>{change > 0 ? "▲" : change < 0 ? "▼" : "■"}</span> {signedPct(change)}
          <span className="muted"> vs. anterior{prevText ? ` (${prevText})` : ""}</span>
        </>
      )}
    </span>
  );
}

export function KpiGrid({ items, roas, compare = true }: {
  items: KpiItem[];
  roas?: React.ReactNode;
  /** false: esconde a variação contra o período anterior. */
  compare?: boolean;
}) {
  const grid = (
    <div className="kpi-grid">
      {items.map((k, i) => (
        <div key={k.label} className="kpi" style={{ "--i": i + (roas ? 1 : 0) } as React.CSSProperties}>
          <span className="kpi-label">{k.label}<InfoTip label={k.label} text={METRIC_HELP[k.help]} /></span>
          <span className="kpi-value">{k.value}{k.tracked !== undefined && <small className="kpi-total-tag"> total</small>}</span>
          {k.tracked !== undefined && (
            <span className="kpi-tracked"><span className="muted">Rastreados (campanha):</span> <strong>{k.tracked}</strong></span>
          )}
          {compare && k.change !== undefined && <Delta change={k.change} lowerIsBetter={k.lowerIsBetter} />}
        </div>
      ))}
    </div>
  );
  // ROAS fica numa coluna própria à esquerda; os demais indicadores formam uma grade alinhada à direita.
  if (!roas) return grid;
  // Colunas conforme a quantidade, para as linhas ficarem completas ao lado do ROAS.
  const n = items.length;
  // 3 ou 4 colunas (cartões largos o bastante para o valor), escolhendo a que deixa menos espaço vazio.
  const empty = (c: number) => (c - (n % c)) % c;
  const cols = n <= 3 ? 3 : empty(4) <= empty(3) ? 4 : 3;
  return (
    <div className="kpi-layout" style={{ "--cols": cols } as React.CSSProperties}>
      {roas}
      {grid}
    </div>
  );
}
