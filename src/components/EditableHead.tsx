"use client";

import { useState } from "react";

/** Cabeçalho de cartão com um botão pequeno "Editar" ao lado do nome; o formulário abre logo abaixo. */
export default function EditableHead({ avatar, name, sub, aside, form }: {
  avatar: React.ReactNode;
  name: string;
  sub: React.ReactNode;
  aside?: React.ReactNode;
  form: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <div className="row between">
        <div className="row">
          {avatar}
          <div>
            <div className="row" style={{ gap: 8 }}>
              <strong className="user-name">{name}</strong>
              <button type="button" className="btn btn-xs" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
                {open ? "Cancelar" : "✎ Editar"}
              </button>
            </div>
            {sub}
          </div>
        </div>
        {aside}
      </div>
      {open && <div className="edit-panel">{form}</div>}
    </>
  );
}
