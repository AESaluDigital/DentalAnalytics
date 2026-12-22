"use client";

import { useEffect, useState } from "react";

/**
 * Cabeçalho com botões pequenos ao lado do nome ("✎ Editar", "Novo Login"…); cada um abre o seu formulário logo
 * abaixo (um de cada vez). Com `children`, vira uma linha expansível (seta à esquerda) que mostra o conteúdo.
 */
export default function EditableHead({ avatar, name, sub, aside, form, extra, children, defaultExpanded = false, anchorId }: {
  avatar: React.ReactNode;
  name: string;
  sub: React.ReactNode;
  aside?: React.ReactNode;
  /** Formulário de edição (botão "✎ Editar"); sem ele, o botão não aparece. */
  form?: React.ReactNode;
  /** Outros botões pequenos, cada um com o seu bloco. */
  extra?: { label: string; content: React.ReactNode }[];
  /** Conteúdo expansível (ex.: permissões do login). */
  children?: React.ReactNode;
  defaultExpanded?: boolean;
  /** id da âncora: se a página abrir nela (#id), já começa expandido. */
  anchorId?: string;
}) {
  const actions = [...(form ? [{ label: "✎ Editar", content: form }] : []), ...(extra ?? [])];
  const [open, setOpen] = useState<number | null>(null);
  const [expanded, setExpanded] = useState(defaultExpanded);

  useEffect(() => {
    if (anchorId && window.location.hash === `#${anchorId}`) setExpanded(true);
  }, [anchorId]);

  const collapsible = children !== undefined;
  return (
    <>
      <div className="row between">
        <div className="row">
          {collapsible && (
            <button type="button" className={`btn icon btn-chevron${expanded ? " is-open" : ""}`} aria-expanded={expanded}
              aria-label={expanded ? `Recolher ${name}` : `Expandir ${name}`} onClick={() => setExpanded((e) => !e)}>▸</button>
          )}
          {avatar}
          <div>
            <div className="row" style={{ gap: 8 }}>
              {collapsible ? (
                <button type="button" className="link-btn user-name" onClick={() => setExpanded((e) => !e)}>{name}</button>
              ) : (
                <strong className="user-name">{name}</strong>
              )}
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
      {collapsible && expanded && <div className="stack expand-body">{children}</div>}
    </>
  );
}
