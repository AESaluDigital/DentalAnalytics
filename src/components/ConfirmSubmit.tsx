"use client";

/** Botão de envio que pede confirmação antes (ações que não dá para desfazer). */
export default function ConfirmSubmit({ message, className = "btn danger", formAction, children }: {
  message: string;
  className?: string;
  formAction?: (form: FormData) => void | Promise<void>;
  children: React.ReactNode;
}) {
  return (
    <button className={className} type="submit" formAction={formAction}
      onClick={(e) => { if (!window.confirm(message)) e.preventDefault(); }}>
      {children}
    </button>
  );
}
