"""Configuração validada no boot. Segredos vêm só do ambiente (nunca do git)."""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Annotated, Any

from dotenv import load_dotenv
from pydantic import AliasChoices, Field, SecretStr, field_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

_REPO_ROOT = Path(__file__).resolve().parents[2]


def _renamed(name: str, default: str) -> Any:
    """Variável `BRAIN_*` que também aceita o nome antigo, `MEGABRAIN_*` (o novo vence)."""
    return Field(default, validation_alias=AliasChoices(name, f"mega{name}"))


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore", env_ignore_empty=True)

    # --- LiteLLM do cluster (único caminho para modelos; regra do app-charts) ---
    litellm_base_url: str = "http://litellm.ai.svc.cluster.local:4000"
    litellm_api_key: SecretStr = SecretStr("")
    # Modelo lógico do LiteLLM. `cloud/auto` deixa provider/fallback com o proxy.
    brain_model: str = _renamed("brain_model", "cloud/auto")
    brain_model_long: str = _renamed("brain_model_long", "cloud/auto-long")
    # Modelo usado quando a conversa tem imagem anexada. Vazio = o mesmo de sempre, que só
    # serve se todos os modelos por trás dele enxergarem imagem.
    brain_model_vision: str = _renamed("brain_model_vision", "")

    # --- GitHub ---
    # Token usado no MCP oficial do GitHub (fine-grained, só leitura por padrão).
    github_token: SecretStr = SecretStr("")
    # Token só de identidade (sem permissões de repo) apresentado aos servidores
    # MCP dos projetos. Eles validam em GET /user e checam a allowlist de logins.
    mcp_github_identity_token: SecretStr = SecretStr("")
    # Logins GitHub autorizados a falar com a API do Brain.
    allowed_github_logins: Annotated[list[str], NoDecode] = Field(default_factory=list)
    # Usuários e papéis: "login:papel:Nome,..." (papel = admin | member). Vazio = usa
    # ALLOWED_GITHUB_LOGINS, com o primeiro login como admin. Ver users.py.
    brain_users: str = _renamed("brain_users", "")
    # Grupos por e-mail verificado no GitHub: "nome=papel:email,@dominio;..." (users.py).
    brain_groups: str = _renamed("brain_groups", "")

    # --- MCP ---
    mcp_servers_file: Path = _REPO_ROOT / "config" / "mcp_servers.yaml"
    kubernetes_mcp_config: Path = _REPO_ROOT / "config" / "kubernetes-mcp.toml"
    mcp_timeout_seconds: float = 30.0
    # Arquivo ANTIGO dos MCPs cadastrados pela tela: se existir, é importado uma vez para
    # o banco de configuração (CONFIG_DB_URL) e deixa de ser usado.
    custom_mcp_file: Path = Path("./data/mcp_servers.custom.yaml")
    # Marketplace: catálogo curado (GitOps) + busca no registro oficial de MCP.
    mcp_catalog_file: Path = _REPO_ROOT / "config" / "mcp_catalog.yaml"
    mcp_registry_enabled: bool = True
    # Chave Fernet que cifra os segredos desses servidores. Sem ela, a tela só aceita
    # servidores sem segredo próprio (auth none ou github_identity).
    mcp_secrets_key: SecretStr = SecretStr("")
    # Credenciais de MCP por usuário (token pessoal ou OAuth do MCP), cifradas com a
    # mesma MCP_SECRETS_KEY e isoladas por login, no banco de configuração. O arquivo
    # abaixo é o formato ANTIGO: se existir, é importado uma vez. Ver docs/user-credentials.md.
    user_credentials_file: Path = Path("./data/user_credentials.json")
    # URL pública do brain: o redirect do OAuth volta para
    # <brain_public_url>/api/credentials/oauth/callback.
    brain_public_url: str = _renamed("brain_public_url", "http://localhost:8080")
    # Só para testes/desenvolvimento local: aceita servidor de autorização em
    # http://127.0.0.1. Em produção o OAuth exige https.
    mcp_oauth_allow_loopback: bool = False
    # Google Cloud (MCP gerenciado): chave JSON de uma service account só leitura.
    # AWS e Azure não passam por aqui: as credenciais vão direto ao subprocesso MCP
    # via env_passthrough (ver config/mcp_servers.yaml).
    gcp_service_account_json: SecretStr = SecretStr("")

    # --- Skills (agentskills.io, ver skills.py) ---
    skills_enabled: bool = True
    # Agente principal com ferramentas para listar, criar, editar e conversar com agentes da tela.
    custom_agents_tools_enabled: bool = True
    # Skills revisadas em PR (uma pasta por skill, com SKILL.md).
    skills_dir: Path = _REPO_ROOT / "skills"
    # Skills cadastradas pela tela de configurações (só admin). No cluster: PVC.
    custom_skills_dir: Path = Path("./data/skills")

    # --- Agent plugins (agent-plugins.org, ver plugins.py) ---
    # Marketplaces sugeridos na tela Plugins (a tela aceita qualquer repositório do GitHub).
    plugin_marketplaces_file: Path = _REPO_ROOT / "config" / "plugin_marketplaces.yaml"
    # Pacote aberto e pasta de dados (PLUGIN_DATA) dos plugins que rodam código. No cluster: PVC.
    plugin_code_dir: Path = Path("./data/plugins")
    # Tempo de cada comando de hook; passou disso, conta como falha e a conversa segue.
    plugin_hook_timeout_seconds: float = 10.0

    # --- Segurança / operação ---
    audit_dir: Path = Path("./data/audit")
    kill_file: Path = Path("./data/KILL")
    # Build da UI web (Vite). Se o diretório não existir, a UI não é servida.
    webui_dir: Path = Path("./web/dist")
    max_llm_calls_per_run: int = 40
    # Acima disso (tokens de entrada), as mensagens antigas de uma conversa viram um resumo para
    # o modelo (ver compaction.py). 0 = nunca: a conversa vai sempre inteira.
    context_summary_tokens: int = 80_000
    daily_llm_call_cap: int = 2000
    # Teto de gasto por dia (US$), lido do LiteLLM (`/key/info` da chave do Brain).
    # 0 = sem teto em dólar (vale só o de chamadas).
    daily_spend_cap_usd: float = 0.0
    # Rotinas agendadas (briefings e vigias, tela Rotinas). Desligado = nenhuma roda.
    routines_enabled: bool = True
    session_db_url: str = "sqlite+aiosqlite:///./data/sessions.db"
    # Banco de configuração (MCPs cadastrados, credenciais por usuário, ajustes da
    # plataforma). Vazio = o mesmo de MEMORY_DB_URL. Ver config_db.py.
    config_db_url: SecretStr = SecretStr("")

    # --- Identidade da instalação (padrões; a tela Configurações sobrescreve no banco) ---
    # Nome de quem usa o Brain (pessoa, time ou empresa), usado nos prompts.
    brain_owner_name: str = _renamed("brain_owner_name", "")
    # Contexto extra para o coordenador (owner padrão no GitHub, projetos, convenções).
    brain_agent_context: str = _renamed("brain_agent_context", "")
    # Fuso padrão de `current_time`.
    brain_timezone: str = _renamed("brain_timezone", "America/Sao_Paulo")

    # --- Memória de longo prazo (ver memory.py) ---
    memory_enabled: bool = True
    # No cluster: postgresql+asyncpg://...  (Postgres com pgvector). Local: SQLite.
    memory_db_url: SecretStr = SecretStr("sqlite+aiosqlite:///./data/memory.db")
    # Modelo de embedding no LiteLLM. Vazio = só busca textual.
    memory_embedding_model: str = "local/nomic-embed"
    memory_embedding_dim: int = 768
    memory_search_limit: int = 6
    memory_min_similarity: float = 0.5

    # --- Base de conhecimento / RAG (ver knowledge.py) ---
    knowledge_enabled: bool = True
    # Vazio = mesmo banco da memória (MEMORY_DB_URL).
    knowledge_db_url: SecretStr = SecretStr("")
    # Repositórios cuja documentação é indexada (README, AGENTS.md, docs/**).
    # Padrão vazio; a lista de verdade fica no banco (tela Configurações).
    knowledge_repos: Annotated[list[str], NoDecode] = Field(default_factory=list)
    # Reindexação incremental em segundo plano (horas). 0 = só manual pela tela.
    knowledge_refresh_hours: float = 12.0
    knowledge_search_limit: int = 5
    knowledge_min_similarity: float = 0.55

    # --- A2A (Agent2Agent) ---
    # Expõe /a2a/brain (JSON-RPC) + Agent Card, atrás da mesma auth GitHub.
    a2a_enabled: bool = False
    # URL que vai no Agent Card (por onde outros agentes chegam).
    # Vazio = <BRAIN_PUBLIC_URL>/a2a/brain.
    a2a_public_url: str = ""

    # --- Servidor MCP ---
    # Expõe /mcp para Claude Code, Codex e outros clientes, com a mesma auth GitHub. Só leitura.
    mcp_server_enabled: bool = False

    # --- Telegram (opcional) ---
    telegram_bot_token: SecretStr = SecretStr("")
    telegram_chat_id: int | None = None

    @field_validator("allowed_github_logins", mode="before")
    @classmethod
    def _split_logins(cls, v: object) -> object:
        if isinstance(v, str):
            return [s.strip().lower() for s in v.split(",") if s.strip()]
        if isinstance(v, list):
            return [str(s).strip().lower() for s in v if str(s).strip()]
        return v

    @field_validator("knowledge_repos", mode="before")
    @classmethod
    def _split_repos(cls, v: object) -> object:
        if isinstance(v, str):
            return [s.strip() for s in v.split(",") if s.strip()]
        return v

    @property
    def knowledge_url(self) -> str:
        return self.knowledge_db_url.get_secret_value() or self.memory_db_url.get_secret_value()

    @property
    def litellm_api_base(self) -> str:
        """Base OpenAI-compatible (`.../v1`), aceitando URL com ou sem `/v1`."""
        base = self.litellm_base_url.rstrip("/")
        return base if base.endswith("/v1") else f"{base}/v1"


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    # `Settings` lê o `.env` para os campos daqui, mas o registro MCP (`${VAR}` em
    # mcp_servers.yaml), `env_passthrough` e `secret_headers` consultam `os.environ`.
    # Carregar no boot faz o `.env` documentado no README valer também para eles.
    load_dotenv(".env", override=False)
    return Settings()
