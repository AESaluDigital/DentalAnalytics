import { NextResponse } from "next/server";
import { withUsageSource } from "@/lib/api-usage";
import { query, queryOne } from "@/lib/db";
import { addDays, todayIso } from "@/lib/dates";
import { getOverview, resolvePeriod, type Period } from "@/lib/overview";
import { getLiveData } from "@/lib/report/live";
import { getBudgetData } from "@/lib/budget";
import { claimRefresh, dueSnapshots, type SnapshotSpec } from "@/lib/snapshots";
import type { ClientRow, DateRange } from "@/lib/types";

export const dynamic = "force-dynamic";
/** Atualiza várias telas em sequência (as APIs têm fila própria). */
export const maxDuration = 300;

/**
 * Agendador (chamado a cada 15 min pelo GitHub Actions — .github/workflows/refresh.yml).
 * Atualiza os dados da Meta/Google das telas usadas nas últimas 24 h que já venceram, mais a Visão geral do mês atual,
 * para quem abrir o site encontrar tudo pronto. Não devolve dados; só refaz buscas vencidas (chamar várias vezes
 * não gasta cota a mais). Se CRON_SECRET estiver definido, exige "Authorization: Bearer <CRON_SECRET>".
 */

const CLIENT_COLS = "id, name, meta_ad_account_id, meta_conversion_action, google_ads_customer_id, ga4_property_id, active";
const TIME_BUDGET_MS = 200_000;
const PARALLEL = 2;

async function clientOf(id: unknown): Promise<ClientRow | null> {
  return Number.isInteger(id) ? queryOne<ClientRow>(`SELECT ${CLIENT_COLS} FROM clients WHERE id = $1 AND active`, [id]) : null;
}

/** Períodos que já terminaram antes de ontem não mudam mais: o agendador não gasta cota com eles. */
const finished = (r: DateRange | undefined) => !r || r.end < addDays(todayIso(), -1);

async function rebuild(spec: SnapshotSpec): Promise<"ok" | "skip"> {
  switch (spec.kind) {
    case "overview": {
      const period = spec.period as Period;
      if (finished(period?.range)) return "skip";
      await getOverview(period, true);
      return "ok";
    }
    case "live": {
      const range = spec.range as DateRange;
      if (finished(range)) return "skip";
      const client = await clientOf(spec.clientId);
      if (!client) return "skip";
      await getLiveData(client, range, true);
      return "ok";
    }
    case "budget": {
      const client = await clientOf(spec.clientId);
      if (!client) return "skip";
      await getBudgetData(client, true);
      return "ok";
    }
  }
  return "skip";
}

/** Chamadas feitas aqui aparecem como "agendador" na página Uso das APIs. */
export function GET(req: Request) {
  return withUsageSource("agendador", () => refresh(req));
}

async function refresh(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "não autorizado" }, { status: 401 });
  }
  const started = Date.now();
  const out = { refreshed: 0, skipped: 0, failed: 0, pending: 0, ms: 0 };

  // Visão geral do mês atual sempre pronta (mesmo que ninguém tenha aberto nas últimas 24 h).
  try {
    const p = resolvePeriod({});
    const snap = await getOverview(p);
    if (snap.refreshing) out.refreshed++;
  } catch {
    out.failed++;
  }

  const due = await dueSnapshots(80);
  const queue = [...due];
  const worker = async () => {
    for (let item = queue.shift(); item; item = queue.shift()) {
      if (Date.now() - started > TIME_BUDGET_MS) {
        out.pending++;
        continue;
      }
      if (!(await claimRefresh(item.key))) continue;
      try {
        const r = await rebuild(item.spec);
        out[r === "ok" ? "refreshed" : "skipped"]++;
      } catch (err) {
        out.failed++;
        console.error("[cron] falha ao atualizar", item.spec.kind, err);
      } finally {
        // Solta a trava; se a chave não foi refeita (período antigo, cliente removido, chave do dia anterior),
        // tira da lista do agendador até alguém abrir a tela de novo.
        await query(
          `UPDATE data_snapshots SET refreshing_at = NULL,
             read_at = CASE WHEN fetched_at < now() - interval '14 minutes' THEN NULL ELSE read_at END
           WHERE key = $1`,
          [item.key],
        ).catch(() => undefined);
      }
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, worker));
  out.ms = Date.now() - started;
  return NextResponse.json(out);
}
