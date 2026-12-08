import { env } from "./env";

/** Link público de um relatório, sempre no domínio oficial (SHARE_URL). */
export function shareUrl(token: string): string {
  return new URL(`/r/${token}`, env().SHARE_URL).toString();
}
