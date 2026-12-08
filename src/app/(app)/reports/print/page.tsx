import Link from "next/link";
import { requirePermission } from "@/lib/auth";
import { ensureSchema, query } from "@/lib/db";
import { sanitizeLayout } from "@/lib/report-template";
import type { ReportAnalysis, ReportData } from "@/lib/types";
import AutoPrint from "@/components/AutoPrint";
import { ExpandAllProvider } from "@/components/report/Collapsible";
import ReportView from "@/components/report/ReportView";

export const dynamic = "force-dynamic";
export const metadata = { title: "Relatórios em PDF" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX = 30;

/** Junta os relatórios selecionados numa página (um por folha) para salvar como um único PDF. */
export default async function PrintReportsPage({ searchParams }: { searchParams: Promise<{ ids?: string }> }) {
  await requirePermission("export_reports");
  const { ids: raw } = await searchParams;
  const ids = [...new Set((raw ?? "").split(",").filter((id) => UUID.test(id)))].slice(0, MAX);

  await ensureSchema();
  const rows = ids.length
    ? await query<{ id: string; data: ReportData; analysis: ReportAnalysis | null; template: unknown }>(
        "SELECT id, data, analysis, template FROM reports WHERE id = ANY($1::uuid[])",
        [ids],
      )
    : [];
  // Mesma ordem da seleção.
  const reports = ids.flatMap((id) => rows.filter((r) => r.id === id));

  return (
    <div className="stack">
      <div className="row between no-print">
        <div>
          <Link href="/reports" className="small back-link">← Relatórios</Link>
          <p className="muted small" style={{ margin: "6px 0 0" }}>
            {reports.length} relatório{reports.length === 1 ? "" : "s"} juntos, um por página. Na janela de impressão, escolha
            &quot;Salvar como PDF&quot; como destino.
            {ids.length < (raw ?? "").split(",").filter(Boolean).length && ` (máximo de ${MAX} por vez)`}
          </p>
        </div>
        {reports.length > 0 && <AutoPrint count={reports.length} />}
      </div>
      {reports.length === 0 ? (
        <p className="muted">Nenhum relatório encontrado. Volte e selecione os relatórios na lista.</p>
      ) : (
        <ExpandAllProvider>
          {reports.map((r, i) => (
            <div key={r.id} className={i ? "print-break" : undefined}>
              <ReportView data={r.data} analysis={r.analysis} template={sanitizeLayout(r.template)} />
            </div>
          ))}
        </ExpandAllProvider>
      )}
    </div>
  );
}
