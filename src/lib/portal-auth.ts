import "server-only";
import { cookies } from "next/headers";
import { cache } from "react";
import { redirect } from "next/navigation";
import { SignJWT, jwtVerify } from "jose";
import bcrypt from "bcryptjs";
import { env } from "./env";
import { ensureSchema, query, queryOne } from "./db";
import { isPortalSection, type PortalSection } from "./portal-sections";

/**
 * Portal do cliente: contas próprias (tabela portal_accounts), com cookie e sessão separados dos usuários internos.
 * Uma sessão do portal nunca abre as telas internas, e vice-versa.
 */

const COOKIE = "portal_session";
const SESSION_HOURS = 12;
const REMEMBER_DAYS = 30;

export interface PortalUser {
  id: number;
  login: string;
  name: string;
}

export interface PortalClient {
  id: number;
  name: string;
  sections: PortalSection[];
}

function key() {
  return new TextEncoder().encode(env().SESSION_SECRET);
}

let dummyHash: Promise<string> | undefined;
function getDummyHash(): Promise<string> {
  dummyHash ??= bcrypt.hash("senha-ficticia-nao-usada", 12);
  return dummyHash;
}

export type PortalLoginResult = { ok: true; user: PortalUser } | { ok: false; status?: "pending" | "inactive" };

export async function verifyPortalCredentials(login: string, password: string): Promise<PortalLoginResult> {
  await ensureSchema();
  const row = await queryOne<PortalUser & { password_hash: string; status: string }>(
    "SELECT id, login, name, password_hash, status FROM portal_accounts WHERE login = $1",
    [login.trim().toLowerCase()],
  );
  const ok = await bcrypt.compare(password, row?.password_hash ?? (await getDummyHash()));
  if (!row || !ok) return { ok: false };
  if (row.status !== "active") return { ok: false, status: row.status === "pending" ? "pending" : "inactive" };
  await query("UPDATE portal_accounts SET last_login_at = now() WHERE id = $1", [row.id]);
  return { ok: true, user: { id: row.id, login: row.login, name: row.name } };
}

export async function createPortalSession(user: PortalUser, remember = false): Promise<void> {
  const seconds = remember ? REMEMBER_DAYS * 86_400 : SESSION_HOURS * 3600;
  // "typ": o token do portal nunca é aceito como sessão interna (que usa outro cookie e o campo uid).
  const token = await new SignJWT({ pid: user.id, typ: "portal" })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${seconds}s`)
    .sign(key());
  const jar = await cookies();
  jar.set(COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: seconds,
  });
}

export async function destroyPortalSession(): Promise<void> {
  const jar = await cookies();
  jar.delete(COOKIE);
}

/** Conta do portal logada (revalida no banco: conta desativada perde o acesso na hora). */
export const getPortalUser = cache(async (): Promise<PortalUser | null> => {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, key(), { algorithms: ["HS256"] });
    if (payload.typ !== "portal") return null;
    const pid = Number(payload.pid);
    if (!Number.isInteger(pid)) return null;
    await ensureSchema();
    return await queryOne<PortalUser>(
      "SELECT id, login, name FROM portal_accounts WHERE id = $1 AND status = 'active'",
      [pid],
    );
  } catch {
    return null;
  }
});

export async function requirePortalUser(): Promise<PortalUser> {
  const user = await getPortalUser();
  if (!user) redirect("/portal/login");
  return user;
}

/** Clientes (dashboards) liberados para a conta, com as seções de cada um. Clientes inativos ficam de fora. */
export async function portalClients(accountId: number): Promise<PortalClient[]> {
  const rows = await query<{ id: number; name: string; sections: string[] }>(
    `SELECT c.id, c.name, a.sections FROM portal_access a JOIN clients c ON c.id = a.client_id
     WHERE a.account_id = $1 AND c.active ORDER BY lower(c.name)`,
    [accountId],
  );
  return rows.map((r) => ({ id: r.id, name: r.name, sections: r.sections.filter(isPortalSection) }));
}
