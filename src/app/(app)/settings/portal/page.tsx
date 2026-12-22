import { requirePermission } from "@/lib/auth";
import { ensureSchema, query } from "@/lib/db";
import { PORTAL_SECTIONS, isPortalSection } from "@/lib/portal-sections";
import {
  addPortalClientAction,
  addPortalLoginAction,
  approvePortalAccountAction,
  createPortalAccountAction,
  deletePortalAccountAction,
  rejectPortalAccountAction,
  removePortalClientAction,
  resetPortalPasswordAction,
  savePortalSectionsAction,
  setPortalActiveAction,
  updatePortalAccountAction,
} from "@/lib/actions/portal-admin";
import PasswordInput from "@/components/PasswordInput";
import ConfirmSubmit from "@/components/ConfirmSubmit";
import EditableHead from "@/components/EditableHead";

export const dynamic = "force-dynamic";
export const metadata = { title: "Acessos dos clientes" };

interface Account {
  id: number;
  login: string;
  name: string;
  company: string | null;
  status: "pending" | "active" | "inactive";
  last_login_at: Date | null;
  created_at: Date;
  approver: string | null;
}

interface Access {
  account_id: number;
  client_id: number;
  client_name: string;
  client_active: boolean;
  sections: string[];
}

const fmt = (d: Date | null) =>
  d ? d.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" }) : "nunca";

function ClientSelect({ clients, name = "client", required, exclude }: {
  clients: { id: number; name: string }[];
  name?: string;
  required?: boolean;
  exclude?: Set<number>;
}) {
  return (
    <select name={name} required={required} defaultValue="">
      <option value="" disabled={required}>{required ? "Escolha o cliente…" : "Sem dashboard por enquanto"}</option>
      {clients.filter((c) => !exclude?.has(c.id)).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
    </select>
  );
}

export default async function PortalAccountsPage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  await requirePermission("manage_portal");
  const sp = await searchParams;
  await ensureSchema();

  const [accounts, access, clients] = await Promise.all([
    query<Account>(
      `SELECT a.id, a.login, a.name, a.company, a.status, a.last_login_at, a.created_at, u.name AS approver
       FROM portal_accounts a LEFT JOIN users u ON u.id = a.approved_by
       ORDER BY (a.status = 'pending') DESC, (a.status = 'active') DESC, lower(a.name)`,
    ),
    query<Access>(
      `SELECT p.account_id, p.client_id, c.name AS client_name, c.active AS client_active, p.sections
       FROM portal_access p JOIN clients c ON c.id = p.client_id ORDER BY lower(c.name)`,
    ),
    query<{ id: number; name: string }>("SELECT id, name FROM clients WHERE active ORDER BY lower(name)"),
  ]);
  const byAccount = new Map<number, Access[]>();
  for (const a of access) byAccount.set(a.account_id, [...(byAccount.get(a.account_id) ?? []), a]);
  const pending = accounts.filter((a) => a.status === "pending");
  const others = accounts.filter((a) => a.status !== "pending");
  // Logins da mesma clínica/empresa ficam juntos num cartão (um embaixo do outro); sem clínica, cada um no seu.
  const groupMap = new Map<string, Account[]>();
  for (const a of others) {
    const key = a.company?.trim() ? `c:${a.company.trim().toLowerCase()}` : `a:${a.id}`;
    groupMap.set(key, [...(groupMap.get(key) ?? []), a]);
  }
  const groups = [...groupMap.entries()]
    .map(([key, list]) => ({ key, accounts: list.sort((x, y) => x.id - y.id) }))
    .sort((x, y) => (x.accounts[0].company ?? x.accounts[0].name).localeCompare(y.accounts[0].company ?? y.accounts[0].name, "pt-BR"));

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <span className="eyebrow">Portal do cliente</span>
          <h1>Acessos dos clientes</h1>
          <p className="muted" style={{ margin: "6px 0 0", maxWidth: "76ch" }}>
            Contas que os clientes usam para ver o próprio dashboard em <strong>/portal</strong>: só visualização, com
            navegação entre datas e sem comparação com períodos anteriores. Cada conta vê apenas os clientes e as seções
            liberados aqui. O cadastro é feito em <strong>/portal/signup</strong> e precisa de aprovação.
          </p>
        </div>
        <a className="btn" href="/portal/login" target="_blank" rel="noopener noreferrer">Abrir portal ↗</a>
      </div>

      {sp.ok && <p className="notice ok" role="status">{sp.ok}</p>}
      {sp.error && <p className="notice err" role="alert">{sp.error}</p>}

      {pending.length > 0 && (
        <section className="card stack">
          <h2>Aguardando aprovação <span className="badge">{pending.length}</span></h2>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Nome</th><th>Clínica / empresa</th><th>Usuário/e-mail</th><th>Pedido em</th><th>Liberar dashboard de</th></tr></thead>
              <tbody>
                {pending.map((a) => (
                  <tr key={a.id}>
                    <td className="name">{a.name}</td>
                    <td>{a.company ?? "—"}</td>
                    <td>{a.login}</td>
                    <td>{fmt(a.created_at)}</td>
                    <td>
                      <div className="row" style={{ justifyContent: "flex-end" }}>
                        <form action={approvePortalAccountAction} className="row">
                          <input type="hidden" name="id" value={a.id} />
                          <ClientSelect clients={clients} required />
                          <button className="btn primary" type="submit">Aprovar</button>
                        </form>
                        <form action={rejectPortalAccountAction}>
                          <input type="hidden" name="id" value={a.id} />
                          <button className="btn danger" type="submit">Recusar</button>
                        </form>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className="card stack">
        <h2>Criar acesso</h2>
        <form action={createPortalAccountAction} className="grid-form">
          <label>Nome<input type="text" name="name" required maxLength={120} /></label>
          <label>Clínica / empresa<input type="text" name="company" maxLength={160} /></label>
          <label>
            Usuário ou e-mail
            <input type="text" name="login" required autoCapitalize="none" spellCheck={false} maxLength={200} />
          </label>
          <label>
            Senha inicial
            <PasswordInput name="password" required minLength={8} autoComplete="new-password" placeholder="mín. 8 caracteres" />
          </label>
          <label>Dashboard<ClientSelect clients={clients} /></label>
          <div className="form-actions">
            <button className="btn primary" type="submit">Criar acesso</button>
          </div>
        </form>
      </section>

      {others.length === 0 && pending.length === 0 && (
        <p className="muted">Nenhum acesso de cliente ainda.</p>
      )}

      <section className="stack">
        {groups.map((group) => {
          const first = group.accounts[0];
          const firstGrants = byAccount.get(first.id) ?? [];
          const title = first.company?.trim() || first.name;
          const dashboards = new Set(group.accounts.flatMap((a) => (byAccount.get(a.id) ?? []).map((g) => g.client_id)));
          return (
            <article key={group.key} className="card stack user-card portal-group">
              <EditableHead
                avatar={<span className="client-avatar" aria-hidden>{title.trim().charAt(0).toUpperCase()}</span>}
                name={title}
                sub={
                  <div className="muted small">
                    {group.accounts.length} login{group.accounts.length === 1 ? "" : "s"} · {dashboards.size} dashboard{dashboards.size === 1 ? "" : "s"}
                  </div>
                }
                extra={[{
                  label: "Novo Login",
                  content: (
                    <form action={addPortalLoginAction} className="grid-form">
                      <input type="hidden" name="id" value={first.id} />
                      <p className="muted small" style={{ margin: 0, gridColumn: "1 / -1" }}>
                        Novo login de {title}, criado com os mesmos dashboards e seções de {first.name}
                        ({firstGrants.length ? firstGrants.map((g) => g.client_name).join(", ") : "nenhum dashboard ainda"}).
                        Ele aparece nesta lista e as permissões podem ser ajustadas separadamente.
                      </p>
                      <label>Nome<input type="text" name="name" required maxLength={120} /></label>
                      <label>
                        Usuário ou e-mail
                        <input type="text" name="login" required autoCapitalize="none" spellCheck={false} maxLength={200} />
                      </label>
                      <label>
                        Senha inicial
                        <PasswordInput name="password" required minLength={8} autoComplete="new-password" placeholder="mín. 8 caracteres" />
                      </label>
                      <div className="form-actions">
                        <button className="btn primary" type="submit">Criar login</button>
                      </div>
                    </form>
                  ),
                }]}
              />

              <div className="stack portal-logins">
                {group.accounts.map((a) => {
                  const grants = byAccount.get(a.id) ?? [];
                  const granted = new Set(grants.map((g) => g.client_id));
                  const active = a.status === "active";
                  return (
                    <div key={a.id} id={`conta-${a.id}`} className={`portal-login${active ? "" : " inactive"}`}>
                      <EditableHead
                        anchorId={`conta-${a.id}`}
                        defaultExpanded={group.accounts.length === 1}
                        avatar={<span className="client-avatar small" aria-hidden>{a.name.trim().charAt(0).toUpperCase()}</span>}
                        name={a.name}
                        sub={
                          <div className="muted small">
                            {a.login} · último acesso: {fmt(a.last_login_at)}
                            {a.approver ? ` · aprovado por ${a.approver}` : ""}
                          </div>
                        }
                        aside={
                          <div className="row">
                            {!active && <span className="badge">inativo</span>}
                            <span className="badge">{grants.length} dashboard{grants.length === 1 ? "" : "s"}</span>
                          </div>
                        }
                        form={
                          <form action={updatePortalAccountAction} className="grid-form">
                            <input type="hidden" name="id" value={a.id} />
                            <label>Nome<input type="text" name="name" required maxLength={120} defaultValue={a.name} /></label>
                            <label>Clínica / empresa<input type="text" name="company" maxLength={160} defaultValue={a.company ?? ""} /></label>
                            <label>
                              Usuário ou e-mail
                              <input type="text" name="login" required autoCapitalize="none" spellCheck={false} maxLength={200} defaultValue={a.login} />
                            </label>
                            <div className="form-actions">
                              <button className="btn primary" type="submit">Salvar dados</button>
                            </div>
                          </form>
                        }
                      >
                        {grants.length === 0 ? (
                          <p className="muted small" style={{ margin: 0 }}>Nenhum dashboard liberado: o login entra, mas não vê dados.</p>
                        ) : (
                          <div className="stack portal-grants">
                            {grants.map((g) => {
                              const on = new Set(g.sections.filter(isPortalSection));
                              return (
                                <div key={g.client_id} className="portal-grant">
                                  <form action={savePortalSectionsAction} className="stack" style={{ gap: 8 }}>
                                    <input type="hidden" name="id" value={a.id} />
                                    <input type="hidden" name="client" value={g.client_id} />
                                    <div className="row between">
                                      <strong>{g.client_name}{!g.client_active && <span className="badge" style={{ marginLeft: 8 }}>cliente inativo</span>}</strong>
                                      <div className="row">
                                        <button className="btn" type="submit">Salvar seções</button>
                                        <ConfirmSubmit formAction={removePortalClientAction}
                                          message={`Remover o dashboard de ${g.client_name} do login de ${a.name}?`}>Remover</ConfirmSubmit>
                                      </div>
                                    </div>
                                    <fieldset className="perm-grid">
                                      <legend className="sr-only">Seções de {g.client_name} para {a.name}</legend>
                                      {PORTAL_SECTIONS.map((s) => (
                                        <label key={s.key} className="perm">
                                          <input type="checkbox" name="section" value={s.key} defaultChecked={on.has(s.key)} />
                                          <span>
                                            <strong>{s.label}</strong>
                                            <span className="muted small">{s.desc}</span>
                                          </span>
                                        </label>
                                      ))}
                                    </fieldset>
                                  </form>
                                </div>
                              );
                            })}
                          </div>
                        )}

                        <div className="row user-actions">
                          {clients.some((c) => !granted.has(c.id)) && (
                            <form action={addPortalClientAction} className="row">
                              <input type="hidden" name="id" value={a.id} />
                              <ClientSelect clients={clients} required exclude={granted} />
                              <button className="btn" type="submit">Liberar dashboard</button>
                            </form>
                          )}
                          <form action={resetPortalPasswordAction} className="row">
                            <input type="hidden" name="id" value={a.id} />
                            <PasswordInput name="password" placeholder="Nova senha (mín. 8)" minLength={8} required
                              autoComplete="new-password" aria-label={`Nova senha de ${a.name}`} />
                            <button className="btn" type="submit">Redefinir senha</button>
                          </form>
                          <form action={setPortalActiveAction}>
                            <input type="hidden" name="id" value={a.id} />
                            <input type="hidden" name="active" value={active ? "0" : "1"} />
                            <button className={`btn${active ? " danger" : ""}`} type="submit">{active ? "Desativar" : "Reativar"}</button>
                          </form>
                          <form action={deletePortalAccountAction}>
                            <input type="hidden" name="id" value={a.id} />
                            <ConfirmSubmit message={`Excluir o login de ${a.name}? Não dá para desfazer.`}>Excluir</ConfirmSubmit>
                          </form>
                        </div>
                      </EditableHead>
                    </div>
                  );
                })}
              </div>
            </article>
          );
        })}
      </section>
    </div>
  );
}
