"use server";

import bcrypt from "bcryptjs";
import { redirect } from "next/navigation";
import { ensureSchema, query, queryOne } from "../db";
import { createPortalSession, destroyPortalSession, verifyPortalCredentials } from "../portal-auth";

/** Ações públicas do portal do cliente: entrar, sair e pedir acesso. */

export interface PortalFormState {
  error?: string;
  done?: boolean;
}

const LOGIN_RE = /^[a-z0-9._@+-]{3,200}$/;

export async function portalLoginAction(_prev: PortalFormState, form: FormData): Promise<PortalFormState> {
  const login = String(form.get("login") ?? "").slice(0, 200);
  const password = String(form.get("password") ?? "").slice(0, 200);
  if (!login || !password) return { error: "Informe usuário e senha." };

  let res: Awaited<ReturnType<typeof verifyPortalCredentials>>;
  try {
    res = await verifyPortalCredentials(login, password);
  } catch (err) {
    console.error("[portal] falha ao verificar credenciais", err);
    return { error: "Não foi possível entrar agora (falha temporária). Tente de novo em alguns segundos." };
  }
  if (!res.ok) {
    if (res.status === "pending") return { error: "Seu cadastro ainda aguarda aprovação da equipe." };
    if (res.status === "inactive") return { error: "Este acesso está desativado. Fale com a equipe." };
    return { error: "Usuário ou senha inválidos." };
  }
  await createPortalSession(res.user, form.get("remember") === "on");
  redirect("/portal");
}

export async function portalLogoutAction(): Promise<void> {
  await destroyPortalSession();
  redirect("/portal/login");
}

/** Pedido de acesso: a conta nasce pendente e sem nenhum dashboard; a equipe aprova e escolhe o que liberar. */
export async function portalSignupAction(_prev: PortalFormState, form: FormData): Promise<PortalFormState> {
  const name = String(form.get("name") ?? "").trim().slice(0, 120);
  const company = String(form.get("company") ?? "").trim().slice(0, 160);
  const login = String(form.get("login") ?? "").trim().toLowerCase().slice(0, 200);
  const password = String(form.get("password") ?? "");
  const confirm = String(form.get("confirm") ?? "");

  if (name.length < 2) return { error: "Informe seu nome." };
  if (company.length < 2) return { error: "Informe a clínica ou empresa." };
  if (!LOGIN_RE.test(login)) return { error: "Usuário/e-mail inválido: use letras, números e . _ - + @ (mín. 3)." };
  if (password.length < 8) return { error: "A senha precisa ter ao menos 8 caracteres." };
  if (password.length > 200) return { error: "Senha longa demais." };
  if (password !== confirm) return { error: "As senhas não conferem." };

  await ensureSchema();
  if (await queryOne("SELECT 1 FROM portal_accounts WHERE login = $1", [login])) {
    return { error: "Este usuário/e-mail já está cadastrado." };
  }
  // Limite simples contra abuso: no máximo 30 pedidos pendentes ao mesmo tempo.
  const pending = await queryOne<{ n: number }>("SELECT count(*)::int AS n FROM portal_accounts WHERE status = 'pending'");
  if ((pending?.n ?? 0) >= 30) return { error: "Muitos pedidos aguardando aprovação. Fale com a equipe." };

  const hash = await bcrypt.hash(password, 12);
  await query(
    `INSERT INTO portal_accounts (login, name, company, password_hash, status) VALUES ($1, $2, $3, $4, 'pending')
     ON CONFLICT (login) DO NOTHING`,
    [login, name, company, hash],
  );
  return { done: true };
}
