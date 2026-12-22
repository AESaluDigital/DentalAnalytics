"use server";

import bcrypt from "bcryptjs";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePermission } from "../auth";
import { ensureSchema, query, queryOne } from "../db";
import { ALL_PORTAL_SECTIONS, isPortalSection } from "../portal-sections";

/** Gestão das contas do portal do cliente (tela Configurações → Acessos dos clientes). */

const PAGE = "/settings/portal";
const LOGIN_RE = /^[a-z0-9._@+-]{3,200}$/;

function back(kind: "ok" | "error", text: string, anchor?: number): never {
  revalidatePath(PAGE);
  redirect(`${PAGE}?${kind}=${encodeURIComponent(text)}${anchor ? `#conta-${anchor}` : ""}`);
}

const guard = () => requirePermission("manage_portal");

function intField(form: FormData, name: string, what: string): number {
  const id = Number(form.get(name));
  if (!Number.isInteger(id) || id <= 0) back("error", `${what} inválido.`);
  return id;
}

async function loadAccount(id: number) {
  await ensureSchema();
  const row = await queryOne<{ name: string; status: string }>("SELECT name, status FROM portal_accounts WHERE id = $1", [id]);
  if (!row) back("error", "Conta não encontrada.");
  return row;
}

async function loadClient(id: number) {
  const row = await queryOne<{ name: string }>("SELECT name FROM clients WHERE id = $1", [id]);
  if (!row) back("error", "Cliente não encontrado.");
  return row;
}

function sectionsOf(form: FormData) {
  return [...new Set(form.getAll("section").map(String).filter(isPortalSection))];
}

async function grant(accountId: number, clientId: number, sections: string[]) {
  await query(
    `INSERT INTO portal_access (account_id, client_id, sections) VALUES ($1, $2, $3)
     ON CONFLICT (account_id, client_id) DO UPDATE SET sections = EXCLUDED.sections`,
    [accountId, clientId, sections],
  );
}

export async function createPortalAccountAction(form: FormData): Promise<void> {
  await guard();
  const name = String(form.get("name") ?? "").trim().slice(0, 120);
  const company = String(form.get("company") ?? "").trim().slice(0, 160) || null;
  const login = String(form.get("login") ?? "").trim().toLowerCase().slice(0, 200);
  const password = String(form.get("password") ?? "");
  const clientId = Number(form.get("client")) || null;
  if (name.length < 2) back("error", "Informe o nome.");
  if (!LOGIN_RE.test(login)) back("error", "Usuário/e-mail inválido: use letras, números e . _ - + @ (mín. 3).");
  if (password.length < 8 || password.length > 200) back("error", "A senha precisa ter ao menos 8 caracteres.");
  await ensureSchema();
  if (await queryOne("SELECT 1 FROM portal_accounts WHERE login = $1", [login])) back("error", "Este usuário/e-mail já existe.");

  const me = await guard();
  const hash = await bcrypt.hash(password, 12);
  const row = await queryOne<{ id: number }>(
    `INSERT INTO portal_accounts (login, name, company, password_hash, status, approved_by, approved_at)
     VALUES ($1, $2, $3, $4, 'active', $5, now()) RETURNING id`,
    [login, name, company, hash, me.id],
  );
  if (row && clientId) {
    await loadClient(clientId);
    await grant(row.id, clientId, ALL_PORTAL_SECTIONS);
  }
  back("ok", `Acesso ${login} criado${clientId ? " com o dashboard liberado" : ""}.`, row?.id);
}

/** Aprova o cadastro e já libera o dashboard escolhido (todas as seções; ajuste depois se precisar). */
export async function approvePortalAccountAction(form: FormData): Promise<void> {
  const me = await guard();
  const id = intField(form, "id", "Conta");
  const acc = await loadAccount(id);
  const clientId = Number(form.get("client")) || null;
  if (!clientId) back("error", `Escolha o cliente (dashboard) que ${acc.name} vai ver antes de aprovar.`);
  await loadClient(clientId);
  await query("UPDATE portal_accounts SET status = 'active', approved_by = $2, approved_at = now() WHERE id = $1", [id, me.id]);
  await grant(id, clientId, ALL_PORTAL_SECTIONS);
  back("ok", `${acc.name} aprovado(a).`, id);
}

export async function rejectPortalAccountAction(form: FormData): Promise<void> {
  await guard();
  const id = intField(form, "id", "Conta");
  const acc = await loadAccount(id);
  if (acc.status !== "pending") back("error", "Só cadastros pendentes podem ser recusados; use Desativar ou Excluir.");
  await query("DELETE FROM portal_accounts WHERE id = $1 AND status = 'pending'", [id]);
  back("ok", `Cadastro de ${acc.name} recusado.`);
}

export async function setPortalActiveAction(form: FormData): Promise<void> {
  await guard();
  const id = intField(form, "id", "Conta");
  const acc = await loadAccount(id);
  const active = form.get("active") === "1";
  await query("UPDATE portal_accounts SET status = $2 WHERE id = $1", [id, active ? "active" : "inactive"]);
  back("ok", `${acc.name} ${active ? "reativado(a)" : "desativado(a)"}.`, id);
}

export async function deletePortalAccountAction(form: FormData): Promise<void> {
  await guard();
  const id = intField(form, "id", "Conta");
  const acc = await loadAccount(id);
  await query("DELETE FROM portal_accounts WHERE id = $1", [id]);
  back("ok", `Acesso de ${acc.name} excluído.`);
}

export async function resetPortalPasswordAction(form: FormData): Promise<void> {
  await guard();
  const id = intField(form, "id", "Conta");
  const acc = await loadAccount(id);
  const password = String(form.get("password") ?? "");
  if (password.length < 8 || password.length > 200) back("error", "A senha precisa ter ao menos 8 caracteres.", id);
  await query("UPDATE portal_accounts SET password_hash = $2 WHERE id = $1", [id, await bcrypt.hash(password, 12)]);
  back("ok", `Senha de ${acc.name} redefinida.`, id);
}

export async function addPortalClientAction(form: FormData): Promise<void> {
  await guard();
  const id = intField(form, "id", "Conta");
  const clientId = intField(form, "client", "Cliente");
  const acc = await loadAccount(id);
  const c = await loadClient(clientId);
  await grant(id, clientId, ALL_PORTAL_SECTIONS);
  back("ok", `Dashboard de ${c.name} liberado para ${acc.name}.`, id);
}

export async function savePortalSectionsAction(form: FormData): Promise<void> {
  await guard();
  const id = intField(form, "id", "Conta");
  const clientId = intField(form, "client", "Cliente");
  const acc = await loadAccount(id);
  const c = await loadClient(clientId);
  const sections = sectionsOf(form);
  if (!sections.length) back("error", `Marque ao menos uma seção (ou remova o dashboard de ${c.name}).`, id);
  await query("UPDATE portal_access SET sections = $3 WHERE account_id = $1 AND client_id = $2", [id, clientId, sections]);
  back("ok", `Seções de ${c.name} salvas para ${acc.name}.`, id);
}

export async function removePortalClientAction(form: FormData): Promise<void> {
  await guard();
  const id = intField(form, "id", "Conta");
  const clientId = intField(form, "client", "Cliente");
  const acc = await loadAccount(id);
  const c = await loadClient(clientId);
  await query("DELETE FROM portal_access WHERE account_id = $1 AND client_id = $2", [id, clientId]);
  back("ok", `Dashboard de ${c.name} removido de ${acc.name}.`, id);
}

/** Edita os dados da conta: nome, clínica/empresa e usuário de login. */
export async function updatePortalAccountAction(form: FormData): Promise<void> {
  await guard();
  const id = intField(form, "id", "Conta");
  await loadAccount(id);
  const name = String(form.get("name") ?? "").trim().slice(0, 120);
  const company = String(form.get("company") ?? "").trim().slice(0, 160) || null;
  const login = String(form.get("login") ?? "").trim().toLowerCase().slice(0, 200);
  if (name.length < 2) back("error", "Informe o nome.", id);
  if (!LOGIN_RE.test(login)) back("error", "Usuário/e-mail inválido: use letras, números e . _ - + @ (mín. 3).", id);
  if (await queryOne("SELECT 1 FROM portal_accounts WHERE login = $1 AND id <> $2", [login, id])) {
    back("error", "Este usuário/e-mail já é usado por outra conta.", id);
  }
  await query("UPDATE portal_accounts SET name = $2, company = $3, login = $4 WHERE id = $1", [id, name, company, login]);
  back("ok", `Dados de ${name} salvos.`, id);
}

/** Cria outro login com os mesmos acessos (dashboards e seções) e a mesma clínica da conta de origem. */
export async function addPortalLoginAction(form: FormData): Promise<void> {
  const me = await guard();
  const id = intField(form, "id", "Conta");
  await loadAccount(id);
  const name = String(form.get("name") ?? "").trim().slice(0, 120);
  const login = String(form.get("login") ?? "").trim().toLowerCase().slice(0, 200);
  const password = String(form.get("password") ?? "");
  if (name.length < 2) back("error", "Informe o nome do novo login.", id);
  if (!LOGIN_RE.test(login)) back("error", "Usuário/e-mail inválido: use letras, números e . _ - + @ (mín. 3).", id);
  if (password.length < 8 || password.length > 200) back("error", "A senha precisa ter ao menos 8 caracteres.", id);
  if (await queryOne("SELECT 1 FROM portal_accounts WHERE login = $1", [login])) back("error", "Este usuário/e-mail já existe.", id);

  const hash = await bcrypt.hash(password, 12);
  const row = await queryOne<{ id: number }>(
    `INSERT INTO portal_accounts (login, name, company, password_hash, status, approved_by, approved_at)
     SELECT $2, $3, company, $4, 'active', $5, now() FROM portal_accounts WHERE id = $1 RETURNING id`,
    [id, login, name, hash, me.id],
  );
  if (!row) back("error", "Conta de origem não encontrada.");
  await query(
    `INSERT INTO portal_access (account_id, client_id, sections)
     SELECT $2, client_id, sections FROM portal_access WHERE account_id = $1`,
    [id, row.id],
  );
  back("ok", `Login ${login} criado com os mesmos acessos.`, row.id);
}
