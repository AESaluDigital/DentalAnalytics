import "server-only";
import { buildReportData } from "./build";
import { sellbotStamp } from "../platforms/sellbot";
import { dropSnapshots, getSnapshot } from "../snapshots";
import type { ClientRow, DateRange, ReportData } from "../types";

/**
 * Dados ao vivo para o dashboard, salvos no banco e compartilhados: abrir o mesmo cliente/período devolve na hora
 * a última consulta; passados 10 minutos, atualiza em segundo plano. "Atualizar agora" consulta na hora.
 * A chave inclui as contas vinculadas: mudar uma conta gera dados novos.
 */
export async function getLiveData(
  client: ClientRow,
  range: DateRange,
  force = false,
): Promise<{ data: ReportData; fetchedAt: number; refreshing: boolean }> {
  const key = ["live", "v2", client.id, client.meta_ad_account_id, client.meta_conversion_action, client.google_ads_customer_id,
    client.ga4_property_id, range.start, range.end, await sellbotStamp(client.id).catch(() => "-")].join("|");
  return getSnapshot(key, () => buildReportData(client, range), {
    force,
    spec: { kind: "live", clientId: client.id, range },
    // Falha em alguma plataforma: vale só 1 minuto (tenta de novo logo).
    isPartial: (d) => [d.meta, d.googleAds, d.ga4, d.sellbot].some((r) => r?.status === "error"),
  });
}

/** Limpa os dados salvos de um cliente (ex.: depois de conectar/alterar a Sellbot). */
export function clearLiveCache(clientId: number): void {
  void dropSnapshots(`live|v2|${clientId}|`);
}
