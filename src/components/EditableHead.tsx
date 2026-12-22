"use client";

import { useState } from "react";

/**
 * Cabeçalho de cartão com botões pequenos ao lado do nome ("Editar", "Novo Login"…);
 * cada um abre o seu formulário logo abaixo (um de cada vez).
 */
export default function EditableHead({ avatar, name, sub, aside, form, extra }: {
  avatar: React.ReactNode;
  name: string;
  sub: React.ReactNode;
  aside?: React.ReactNode;
  /** Formulário de edição (botão "✎ Editar"). */
  form: React.ReactNode;
  /** Outros botões pequenos, cada um com o seu bloco. */
  extra?: { label: string; content: React.ReactNode }[];
}) {
  const actions = [{ label: "✎ Editar", content: form }, ...(extra ?? [])];
  const [open, setOpen] = useState<number | null>(null);
  return (
    <>
      <div className="row between">
        <div className="row">
          {avatar}
          <div>
            <div className="row" style={{ gap: 8 }}>
              <strong className="user-name">{name}</strong>
              {actions.map((a, i) => (
                <button key={a.label} type="button" className="btn btn-xs" aria-expanded={open === i}
                  onClick={() => setOpen((o) => (o === i ? null : i))}>
                  {open === i ? "Cancelar" : a.label}
                </button>
              ))}
            </div>
            {sub}
          </div>
        </div>
        {aside}
      </div>
      {open !== null && <div className="edit-panel">{actions[open].content}</div>}
    </>
  );
}
