"use client";

import { useState } from "react";

/** Botão que abre/fecha um bloco logo abaixo (formulários secundários). */
export default function InlineToggle({ label, children }: { label: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="btn" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {open ? "Cancelar" : label}
      </button>
      {open && <div className="edit-panel inline-toggle-panel">{children}</div>}
    </>
  );
}
