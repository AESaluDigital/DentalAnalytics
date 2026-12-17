import type { DateRange } from "./types";

const ISO = /^\d{4}-\d{2}-\d{2}$/;

function toUtc(d: string): Date {
  return new Date(`${d}T00:00:00Z`);
}

function fmt(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function isIsoDate(v: string): boolean {
  return ISO.test(v) && !Number.isNaN(toUtc(v).getTime()) && fmt(toUtc(v)) === v;
}

export function daysBetween(range: DateRange): number {
  return Math.round((toUtc(range.end).getTime() - toUtc(range.start).getTime()) / 86_400_000) + 1;
}

/** Mesma data N meses antes; o dia é limitado ao tamanho do mês (ex.: 31/03 → 28/02). */
function minusMonths(d: string, n: number): string {
  const [y, m, day] = d.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1 - n, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(day, last));
  return fmt(first);
}

/**
 * Período de comparação: as mesmas datas no mês anterior (ex.: 01/12 a 17/12 → 01/11 a 17/11; 01/03 a 31/03 →
 * 01/02 a 28/02). Períodos mais longos que um mês voltam quantos meses forem precisos para não se sobrepor.
 */
export function previousRange(range: DateRange): DateRange {
  for (let n = 1; ; n++) {
    const prev = { start: minusMonths(range.start, n), end: minusMonths(range.end, n) };
    if (prev.end < range.start) return prev;
  }
}

/** Lista todas as datas do período (para preencher dias sem dados com zero). */
export function eachDay(range: DateRange): string[] {
  const out: string[] = [];
  const cur = toUtc(range.start);
  const end = toUtc(range.end);
  while (cur <= end) {
    out.push(fmt(cur));
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return out;
}

export function todayIso(): string {
  // Data local do servidor em America/Sao_Paulo
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
}

export function addDays(d: string, n: number): string {
  const x = toUtc(d);
  x.setUTCDate(x.getUTCDate() + n);
  return fmt(x);
}

export function formatDateBr(d: string): string {
  const [y, m, day] = d.split("-");
  return `${day}/${m}/${y}`;
}
