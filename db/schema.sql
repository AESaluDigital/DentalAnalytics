-- Schema do Dashboard de Relatórios (Postgres 13+)

CREATE TABLE IF NOT EXISTS users (
  id            SERIAL PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'user')),
  active        BOOLEAN NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS clients (
  id                      SERIAL PRIMARY KEY,
  name                    TEXT NOT NULL,
  -- ID numérico da conta de anúncios, sem o prefixo "act_"
  meta_ad_account_id      TEXT CHECK (meta_ad_account_id ~ '^[0-9]+$'),
  -- action_type da Meta contado como conversão (ex.: lead, purchase,
  -- onsite_conversion.messaging_conversation_started_7d)
  meta_conversion_action  TEXT NOT NULL DEFAULT 'lead',
  -- Customer ID do Google Ads, 10 dígitos sem hífen
  google_ads_customer_id  TEXT CHECK (google_ads_customer_id ~ '^[0-9]{10}$'),
  -- ID numérico da propriedade GA4
  ga4_property_id         TEXT CHECK (ga4_property_id ~ '^[0-9]+$'),
  active                  BOOLEAN NOT NULL DEFAULT TRUE,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS clients_name_idx ON clients (lower(name));

CREATE TABLE IF NOT EXISTS reports (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id        INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  period_start     DATE NOT NULL,
  period_end       DATE NOT NULL,
  data             JSONB NOT NULL,
  analysis         JSONB,
  share_token      TEXT NOT NULL UNIQUE,
  share_expires_at TIMESTAMPTZ,
  share_revoked    BOOLEAN NOT NULL DEFAULT FALSE,
  created_by       INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (period_end >= period_start)
);

CREATE INDEX IF NOT EXISTS reports_client_idx ON reports (client_id, created_at DESC);

-- Conexões OAuth (Meta / Google) feitas pela tela de Integrações.
-- O token fica CRIPTOGRAFADO (AES-256-GCM, chave INTEGRATIONS_KEY do .env).
CREATE TABLE IF NOT EXISTS integrations (
  provider         TEXT PRIMARY KEY CHECK (provider IN ('meta', 'google')),
  account_name     TEXT NOT NULL,
  account_id       TEXT NOT NULL,
  token_encrypted  TEXT NOT NULL,
  scopes           TEXT NOT NULL DEFAULT '',
  expires_at       TIMESTAMPTZ,
  connected_by     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  connected_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Permissões individuais (NULL = derivar do papel: admin = todas; user = padrão).
-- Só as contas master (MASTER_ADMINS no .env) alteram permissões.
ALTER TABLE users ADD COLUMN IF NOT EXISTS permissions TEXT[];
-- Cadastro feito pela tela de login: fica pendente até uma conta master aprovar.
ALTER TABLE users ADD COLUMN IF NOT EXISTS pending BOOLEAN NOT NULL DEFAULT FALSE;

-- Conexão de cada cliente com a Sellbot (CRM de vendas). Token CRIPTOGRAFADO com INTEGRATIONS_KEY.
-- global_pipelines: funis somados na visão Global (NULL = todos).
CREATE TABLE IF NOT EXISTS sellbot_connections (
  client_id         INTEGER PRIMARY KEY REFERENCES clients(id) ON DELETE CASCADE,
  token_encrypted   TEXT NOT NULL,
  global_pipelines  TEXT[],
  connected_by      INTEGER REFERENCES users(id) ON DELETE SET NULL,
  connected_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Orcamento mensal definido para cada cliente (por plataforma ou total geral).
-- month = primeiro dia do mes. platform: meta | google | total.
CREATE TABLE IF NOT EXISTS client_budgets (
  client_id  INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  month      DATE NOT NULL,
  platform   TEXT NOT NULL CHECK (platform IN ('meta', 'google', 'total')),
  amount     NUMERIC(14, 2) NOT NULL CHECK (amount >= 0),
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (client_id, month, platform)
);

-- Pontos de atenção comentados na Visão geral. status: open | resolved (concluído) | dismissed (descartado).
CREATE TABLE IF NOT EXISTS attention_comments (
  id          SERIAL PRIMARY KEY,
  client_id   INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  author_id   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  body        TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
  status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'dismissed')),
  closed_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  closed_at   TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS attention_comments_client_idx ON attention_comments (client_id, status);

CREATE TABLE IF NOT EXISTS attention_replies (
  id          SERIAL PRIMARY KEY,
  comment_id  INTEGER NOT NULL REFERENCES attention_comments(id) ON DELETE CASCADE,
  author_id   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  body        TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS attention_replies_comment_idx ON attention_replies (comment_id, created_at);

-- Avisos para quem participa de um comentário (resposta, concluído, descartado).
CREATE TABLE IF NOT EXISTS notifications (
  id          SERIAL PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  comment_id  INTEGER REFERENCES attention_comments(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL CHECK (kind IN ('reply', 'resolved', 'dismissed', 'reopened')),
  actor_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  read_at     TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS notifications_user_idx ON notifications (user_id, read_at, created_at DESC);

-- Modelos de relatório: cards personalizados (métricas escolhidas) + seções exibidas. layout = JSON (ver src/lib/report-template.ts).
CREATE TABLE IF NOT EXISTS report_templates (
  id          SERIAL PRIMARY KEY,
  name        TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  layout      JSONB NOT NULL,
  created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Modelo padrão de cada cliente (NULL = relatório completo).
ALTER TABLE clients ADD COLUMN IF NOT EXISTS report_template_id INTEGER REFERENCES report_templates(id) ON DELETE SET NULL;
-- Cópia do modelo usado na geração (o relatório não muda se o modelo for editado depois).
ALTER TABLE reports ADD COLUMN IF NOT EXISTS template JSONB;

-- Dados da Meta/Google ja consultados (Visao geral e dashboard), compartilhados por todos os acessos.
-- Vencidos (10 min) sao atualizados em segundo plano; refreshing_at = trava de atualizacao.
CREATE TABLE IF NOT EXISTS data_snapshots (
  key            TEXT PRIMARY KEY,
  data           JSONB NOT NULL,
  partial        BOOLEAN NOT NULL DEFAULT FALSE,
  fetched_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  refreshing_at  TIMESTAMPTZ
);
-- Quanto tempo levou montar cada busca (diagnostico de lentidao).
ALTER TABLE data_snapshots ADD COLUMN IF NOT EXISTS build_ms INTEGER;
-- Agendador (a cada 15 min): como refazer a busca (spec) e quando a tela foi usada pela ultima vez (read_at).
ALTER TABLE data_snapshots ADD COLUMN IF NOT EXISTS spec JSONB;
ALTER TABLE data_snapshots ADD COLUMN IF NOT EXISTS read_at TIMESTAMPTZ;

-- Uso das APIs externas por hora (pagina "Uso das APIs", so contas master).
CREATE TABLE IF NOT EXISTS api_usage (
  hour           TIMESTAMPTZ NOT NULL,
  api            TEXT NOT NULL,
  source         TEXT NOT NULL,
  calls          INTEGER NOT NULL DEFAULT 0,
  errors         INTEGER NOT NULL DEFAULT 0,
  throttled      INTEGER NOT NULL DEFAULT 0,
  blocked        INTEGER NOT NULL DEFAULT 0,
  total_ms       BIGINT NOT NULL DEFAULT 0,
  input_tokens   BIGINT NOT NULL DEFAULT 0,
  output_tokens  BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (hour, api, source)
);
-- Ultimo estado de cada API (uso informado pela Meta, ultimo erro, pausa por limite).
CREATE TABLE IF NOT EXISTS api_status (
  api         TEXT PRIMARY KEY,
  info        JSONB NOT NULL DEFAULT '{}',
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Marcas de tarefas feitas uma unica vez (ex.: criar o modelo de relatorio estrategico).
CREATE TABLE IF NOT EXISTS app_flags (
  key         TEXT PRIMARY KEY,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Portal do cliente: contas de acesso dos clientes (separadas dos usuários internos) e o que cada uma pode ver.
CREATE TABLE IF NOT EXISTS portal_accounts (
  id            SERIAL PRIMARY KEY,
  login         TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  company       TEXT,
  password_hash TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'inactive')),
  approved_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  approved_at   TIMESTAMPTZ,
  last_login_at TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS portal_access (
  account_id INTEGER NOT NULL REFERENCES portal_accounts(id) ON DELETE CASCADE,
  client_id  INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  sections   TEXT[] NOT NULL,
  PRIMARY KEY (account_id, client_id)
);
