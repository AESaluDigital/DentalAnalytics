"use client";

import Link from "next/link";
import { useActionState } from "react";
import { portalSignupAction, type PortalFormState } from "@/lib/actions/portal";
import PasswordInput from "@/components/PasswordInput";

export default function PortalSignupForm() {
  const [state, action, pending] = useActionState<PortalFormState, FormData>(portalSignupAction, {});

  if (state.done) {
    return (
      <div className="stack">
        <p className="notice ok" role="status">
          Pedido enviado! Assim que a equipe aprovar e liberar o seu dashboard, você já pode entrar.
        </p>
        <Link className="btn primary" href="/portal/login">Voltar ao login</Link>
      </div>
    );
  }

  return (
    <form action={action} className="stack">
      <label>
        Nome
        <input type="text" name="name" autoComplete="name" required maxLength={120} />
      </label>
      <label>
        Clínica / empresa
        <input type="text" name="company" autoComplete="organization" required maxLength={160} />
      </label>
      <label>
        Usuário ou e-mail
        <input type="text" name="login" autoComplete="username" autoCapitalize="none" spellCheck={false} required
          maxLength={200} />
      </label>
      <label>
        Senha <span className="hint">mín. 8 caracteres</span>
        <PasswordInput name="password" autoComplete="new-password" minLength={8} required />
      </label>
      <label>
        Confirmar senha
        <PasswordInput name="confirm" autoComplete="new-password" minLength={8} required />
      </label>
      {state.error && <p className="error" role="alert">{state.error}</p>}
      <button className="btn primary" type="submit" disabled={pending}>
        {pending ? "Enviando…" : "Pedir acesso"}
      </button>
    </form>
  );
}
