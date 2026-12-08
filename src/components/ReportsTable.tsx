"use client";

import Link from "next/link";
import { useMemo, useState } from "react";

export interface ReportListRow {
  id: string;
  clientId: number;
  client: string;
  period: string;
  createdAt: string;
  author: string | null;
  hasAnalysis: boolean;
  /** Link público; null quando revogado ou expirado. */
  shareUrl: string | null;
  shareState: "ativo" | "revogado" | "expirado";
}

/** Máximo de relatórios num único PDF (a página junta todos e o navegador imprime de uma vez). */
const MAX_PDF = 30;

function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

const csvCell = (v: string) => (/[";\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/** Relatórios gerados, com seleção para baixar em PDF e compartilhar os links de uma vez. */
export default function ReportsTable({ rows, canExport }: { rows: ReportListRow[]; canExport: boolean }) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [copied, setCopied] = useState(false);
  const picked = useMemo(() => rows.filter((r) => selected.has(r.id)), [rows, selected]);
  const allOn = rows.length > 0 && rows.every((r) => selected.has(r.id));
  const inactive = picked.filter((r) => !r.shareUrl).length;

  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const linksText = () =>
    picked.map((r) => `${r.client} (${r.period}): ${r.shareUrl ?? `link ${r.shareState} — gere um novo na página do relatório`}`).join("\n");

  const copyLinks = async () => {
    try {
      await navigator.clipboard.writeText(linksText());
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  const downloadCsv = () => {
    const head = ["Cliente", "Período", "Gerado em", "Link de compartilhamento", "Situação do link"];
    const lines = picked.map((r) => [r.client, r.period, r.createdAt, r.shareUrl ?? "", r.shareState].map(csvCell).join(";"));
    // BOM para o Excel abrir os acentos certos.
    download(`relatorios-links-${new Date().toISOString().slice(0, 10)}.csv`, "﻿" + [head.join(";"), ...lines].join("\r\n"), "text/csv;charset=utf-8");
  };

  const pdfHref = `/reports/print?ids=${picked.slice(0, MAX_PDF).map((r) => r.id).join(",")}`;

  if (rows.length === 0) return <p className="muted" style={{ margin: 0 }}>Nenhum relatório gerado ainda.</p>;

  return (
    <div className="stack" style={{ gap: 12 }}>
      {canExport && (
        <div className="row between share-bar">
          <span className="muted small" aria-live="polite">
            {picked.length ? `${picked.length} selecionado${picked.length > 1 ? "s" : ""}` : "Selecione relatórios para baixar ou compartilhar."}
            {inactive > 0 && ` · ${inactive} com link desativado`}
          </span>
          <div className="row">
            {picked.length > 0 ? (
              <a className="btn primary" href={pdfHref} target="_blank" rel="noopener">
                Baixar PDF ({Math.min(picked.length, MAX_PDF)})
              </a>
            ) : (
              <button type="button" className="btn primary" disabled>Baixar PDF</button>
            )}
            <button type="button" className="btn" onClick={copyLinks} disabled={!picked.length}>
              {copied ? "Links copiados ✓" : "Copiar links"}
            </button>
            <button type="button" className="btn" onClick={downloadCsv} disabled={!picked.length}>Baixar lista (CSV)</button>
          </div>
          {picked.length > MAX_PDF && (
            <p className="muted small" style={{ margin: 0, flexBasis: "100%" }}>
              O PDF junta no máximo {MAX_PDF} relatórios por vez; os links e a lista incluem todos os selecionados.
            </p>
          )}
        </div>
      )}
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              {canExport && (
                <th style={{ width: 36 }}>
                  <input type="checkbox" checked={allOn} aria-label={allOn ? "Desmarcar todos" : "Selecionar todos"}
                    onChange={() => setSelected(allOn ? new Set() : new Set(rows.map((r) => r.id)))} />
                </th>
              )}
              <th>Cliente</th><th>Período</th><th>Gerado em</th><th>Por</th><th>Análise IA</th>
              {canExport && <th>Link</th>}
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className={selected.has(r.id) ? "is-selected" : undefined}>
                {canExport && (
                  <td>
                    <input type="checkbox" checked={selected.has(r.id)} onChange={() => toggle(r.id)}
                      aria-label={`Selecionar relatório de ${r.client} (${r.period})`} />
                  </td>
                )}
                <td className="name"><Link href={`/clients/${r.clientId}`}>{r.client}</Link></td>
                <td>{r.period}</td>
                <td>{r.createdAt}</td>
                <td>{r.author ?? "—"}</td>
                <td>{r.hasAnalysis ? <span className="badge status-ok">sim</span> : <span className="muted">—</span>}</td>
                {canExport && <td>{r.shareUrl ? <span className="muted small">ativo</span> : <span className="small error">{r.shareState}</span>}</td>}
                <td className="actions"><Link className="btn small-btn" href={`/reports/${r.id}`}>Abrir</Link></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
