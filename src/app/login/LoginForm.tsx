"use client";

import { useActionState } from "react";
import { loginAction, type LoginState } from "@/lib/actions/auth";
import PasswordInput from "@/components/PasswordInput";

export default function LoginForm() {
  const [state, action, pending] = useActionState<LoginState, FormData>(loginAction, {});
  return (
    <form action={action} className="stack">
      <label>
        Usuário ou e-mail
        <input type="text" name="email" autoComplete="username" autoCapitalize="none" spellCheck={false} required />
      </label>
      <label>
        Senha
        <PasswordInput name="password" autoComplete="current-password" required />
      </label>
      <label className="checkbox">
        <input type="checkbox" name="remember" defaultChecked />
        Manter conectado por 30 dias
      </label>
      {state.error && <p className="error" role="alert">{state.error}</p>}
      <button className="btn primary" type="submit" disabled={pending}>
        {pending ? "Entrando…" : "Entrar"}
      </button>
    </form>
  );
}
