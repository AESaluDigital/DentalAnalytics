import Link from "next/link";
import { redirect } from "next/navigation";
import { getUser, homeFor } from "@/lib/auth";
import Logo from "@/components/Logo";
import AppearancePicker from "@/components/AppearancePicker";
import LoginForm from "./LoginForm";

export const metadata = { title: "Entrar" };

export default async function LoginPage() {
  const user = await getUser();
  if (user) redirect(homeFor(user));
  return (
    <div className="auth-wrap">
      <div className="auth-theme"><AppearancePicker /></div>
      <div className="auth-card stack">
        <div className="auth-logo" style={{ display: "flex", justifyContent: "center" }}>
          <Logo layout="vertical" height={88} />
        </div>
        <div>
          <h1>DentalAnalytics</h1>
          <p className="muted" style={{ margin: "6px 0 0" }}>Relatórios de Performance</p>
        </div>
        <LoginForm />
        <p className="muted small auth-alt">
          Ainda não tem acesso? <Link href="/signup">Criar conta</Link>
        </p>
        <p className="muted small auth-alt">
          Ao entrar, você declara estar ciente da nossa <Link href="/privacidade">Política de Privacidade</Link>, que explica
          como tratamos seus dados conforme a LGPD.
        </p>
      </div>
    </div>
  );
}
