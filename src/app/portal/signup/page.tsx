import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getPortalUser } from "@/lib/portal-auth";
import Logo from "@/components/Logo";
import AppearancePicker from "@/components/AppearancePicker";
import PortalSignupForm from "./PortalSignupForm";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Portal do cliente — Pedir acesso", robots: { index: false, follow: false } };

export default async function PortalSignupPage() {
  if (await getPortalUser()) redirect("/portal");
  return (
    <div className="auth-wrap">
      <div className="auth-theme"><AppearancePicker /></div>
      <div className="auth-card stack">
        <div className="auth-logo" style={{ display: "flex", justifyContent: "center" }}>
          <Logo layout="vertical" height={88} />
        </div>
        <div>
          <h1>Pedir acesso</h1>
          <p className="muted" style={{ margin: "6px 0 0" }}>
            Crie sua conta. O acesso ao dashboard é liberado depois que a equipe aprovar o cadastro.
          </p>
        </div>
        <PortalSignupForm />
        <p className="muted small auth-alt">
          Já tem conta? <Link href="/portal/login">Entrar</Link>
        </p>
        <p className="muted small auth-alt">
          Ao criar a conta, você declara estar ciente da nossa <Link href="/privacidade">Política de Privacidade</Link> (LGPD).
        </p>
      </div>
    </div>
  );
}
