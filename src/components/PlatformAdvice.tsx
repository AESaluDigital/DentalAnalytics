import { dec, int, money, pct } from "@/lib/format";
import {
  ADVICE_RULES, BEST_ON, PLATFORM_LABEL, TYPE_LABEL, type AdviceResult, type Criterion, type PlatformAdvice,
} from "@/lib/platform-advice";

/** Seção "Plataformas de anúncio" e o lembrete do topo do dashboard. */

const SECTION_ID = "plataformas";

function valueText(c: Criterion, a: PlatformAdvice): string {
  if (c.key === "conversionRate") return pct(c.value, 2);
  if (c.key === "cpl") return money(c.value, a.currency);
  if (c.key === "roas") return c.value === null ? "—" : `${dec(c.value)}x`;
  return c.value ? `${int(c.value)} encontrado${c.value > 1 ? "s" : ""}` : "nenhum";
}

const STATUS: Record<Criterion["status"], { icon: string; text: string; cls: string }> = {
  ok: { icon: "✓", text: "já temos", cls: "adv-ok" },
  fail: { icon: "✗", text: "falta atingir", cls: "adv-fail" },
  na: { icon: "—", text: "não avaliado", cls: "adv-na" },
};

/** Lembrete curto no topo: aparece só para quem anuncia em uma plataforma. */
export function PlatformReminder({ result }: { result: AdviceResult }) {
  if (result.kind !== "single") return null;
  const a = result.advice;
  const missing = a.criteria.filter((c) => c.status === "fail").map((c) => c.label.toLowerCase());
  return a.ready ? (
    <p className="notice ok adv-reminder" role="status">
      🚀 Hora de adicionar {PLATFORM_LABEL[a.suggested]}: {PLATFORM_LABEL[a.current]} atingiu todos os critérios no período.{" "}
      <a href={`#${SECTION_ID}`}>Ver critérios</a>
    </p>
  ) : (
    <p className="notice adv-reminder adv-wait" role="status">
      Adicionar {PLATFORM_LABEL[a.suggested]}: ainda não ({a.met} de {a.evaluated} critérios). Falta: {missing.join(", ")}.{" "}
      <a href={`#${SECTION_ID}`}>Ver critérios</a>
    </p>
  );
}

export default function PlatformAdviceSection({ result }: { result: AdviceResult }) {
  if (result.kind === "none") return null;
  if (result.kind === "both") {
    return (
      <section className="card report-section" id={SECTION_ID}>
        <h2>Plataformas de anúncio</h2>
        <p className="muted" style={{ margin: 0 }}>O cliente já anuncia no Meta Ads e no Google Ads no período.</p>
      </section>
    );
  }
  const a = result.advice;
  return (
    <section className="card report-section stack" id={SECTION_ID} style={{ gap: 14 }}>
      <div className="row between">
        <h2 style={{ margin: 0 }}>Plataformas de anúncio</h2>
        <span className={`badge ${a.ready ? "adv-ok" : "adv-fail"}`}>
          {a.ready ? `Pronto para adicionar ${PLATFORM_LABEL[a.suggested]}` : `${a.met} de ${a.evaluated} critérios atingidos`}
        </span>
      </div>
      <p className="muted small" style={{ margin: 0 }}>
        Hoje o cliente anuncia só em <strong>{PLATFORM_LABEL[a.current]}</strong> ({money(a.spend, a.currency)} investidos, {dec(a.conversions)} conversões no período).
        Para adicionar <strong>{PLATFORM_LABEL[a.suggested]}</strong>, todos os critérios avaliados precisam estar atingidos.
      </p>

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Critério</th>
              <th>Meta</th>
              <th className="num">Atual</th>
              <th>Situação</th>
              <th>O que falta</th>
            </tr>
          </thead>
          <tbody>
            {a.criteria.map((c) => {
              const s = STATUS[c.status];
              return (
                <tr key={c.key}>
                  <td className="name">{c.label}</td>
                  <td className="muted">{c.target}</td>
                  <td className="num"><strong>{valueText(c, a)}</strong></td>
                  <td><span className={`adv-status ${s.cls}`}><span aria-hidden>{s.icon}</span> {s.text}</span></td>
                  <td className="muted small">{c.gap}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="stack" style={{ gap: 8 }}>
        <h3 className="chart-title" style={{ margin: 0 }}>Procedimentos anunciados em {PLATFORM_LABEL[a.current]}</h3>
        {a.procedures.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>
            Nenhum procedimento reconhecido nos nomes das campanhas e grupos ativos. Use o procedimento no nome (ex.: “Implante”, “Clareamento”) para entrar na análise.
          </p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Procedimento</th>
                  <th>Tipo</th>
                  <th>Vai melhor em</th>
                  <th className="num">Campanhas/grupos</th>
                  <th className="num">Investido</th>
                  <th className="num">Conversões</th>
                  <th className="num">CPL</th>
                </tr>
              </thead>
              <tbody>
                {a.procedures.map((h) => (
                  <tr key={h.label} className={a.favoring.includes(h) ? "adv-favoring" : undefined}>
                    <td className="name">{h.label}</td>
                    <td><span className={`adv-type adv-${h.type}`}>{TYPE_LABEL[h.type]}</span></td>
                    <td className="muted small">{BEST_ON[h.type]}</td>
                    <td className="num">{int(h.items)}</td>
                    <td className="num">{money(h.spend, a.currency)}</td>
                    <td className="num">{dec(h.conversions)}</td>
                    <td className="num">{money(h.conversions > 0 ? h.spend / h.conversions : null, a.currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="muted small" style={{ margin: 0 }}>
          ⓘ Necessidade (siso/extração, urgência, dor, canal, implante, dentadura…) vai melhor no Google; desejo (lentes, clareamento, limpeza, botox,
          estética facial, Invisalign, implante, dentadura…) vai melhor na Meta. Implante e dentadura contam para as duas. Reconhecido pelo nome das
          campanhas e dos {a.current === "googleAds" ? "grupos de anúncios" : "conjuntos de anúncios"} ativos no período; um item pode ter mais de um procedimento.
        </p>
        <p className="muted small" style={{ margin: 0 }}>
          ⓘ Taxa de conversão = conversões ÷ cliques; CPL = investimento ÷ conversões ({PLATFORM_LABEL[a.current]}). ROAS ={" "}
          {a.revenueSource === "crm" ? "faturamento das vendas do CRM ÷ investimento" : a.revenueSource === "platform" ? "valor de conversão da plataforma ÷ investimento" : "faturamento ÷ investimento, quando houver"}
          ; precisa ser de {ADVICE_RULES.roas}x ou mais. Os números seguem o período escolhido.
        </p>
      </div>
    </section>
  );
}
