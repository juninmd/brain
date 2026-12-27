"""Segredos fora da conversa: o formulário seguro e a limpeza do que alguém digitou mesmo assim.

- `open_secret_form` só diz à tela **qual** integração precisa de credencial. O valor vai do
  navegador direto para `/api/credentials` (cifrado, por login) e nunca volta: nem o modelo, nem
  a sessão, nem a auditoria o veem.
- `redact_chat` tira da mensagem o que parece segredo antes de ela ser gravada ou lida pelo
  modelo. A tela já segura o envio (`web/src/secretScan.ts`, mesmos exemplos em
  `web/src/secretSamples.json`); aqui é a garantia para Telegram, A2A e API.
"""

from __future__ import annotations

import re
from typing import Any

from google.adk.tools.function_tool import FunctionTool
from google.adk.tools.tool_context import ToolContext

from brain.a2ui_support import STATE_KEY
from brain.config import Settings
from brain.mcp_registry import ServerSpec
from brain.memory import REDACTED, redact_tokens

SECRET_FORM_INSTRUCTION = f"""
Segredos (tokens, senhas, chaves de API) nunca passam pela conversa:
- Nunca peça que a pessoa digite ou cole um segredo aqui. Se ela quiser conectar ou trocar a
  credencial de uma integração, chame `open_secret_form` com o nome dela: a tela mostra um
  formulário seguro, e o valor não chega a você.
- Se a mensagem tiver "{REDACTED}", o valor foi descartado antes de chegar a você e não foi
  guardado. Diga isso, sugira trocar o segredo se ele foi enviado por outro aplicativo e, se for de
  uma integração, chame `open_secret_form`.
- Nunca monte um painel com campo para segredo (`TextField`): use só `open_secret_form`.
"""

# `senha: x`, `a senha do banco é x`, `API_KEY=x`, `"token": "x"`. O valor precisa de letra e
# número, para não apagar texto comum ("token: 4096", "senha é obrigatória"); chamada de função,
# variável e link também ficam. Os limites de tamanho mantêm o custo linear numa mensagem enorme.
_LABELED = re.compile(
    r"(password|passwd|passphrase|pass|pwd|senha|contraseña|secret|segredo|secreto|token"
    r"|(?:api|app|access|secret)[ _\-]?key|chave)"
    r"((?:\s[\w\-]{1,20}){0,3}?(?:\\?[\"'`])?(?:\s{0,5}[:=]|\s{1,5}(?:é|is|es)\b\s?:?)\s{0,5}"
    r"(?:bearer\s{1,5})?\\?[\"'`]?)"
    r"(?!\[segredo|https?://|\{\{|<|[A-Za-z]{1,60}\(|[A-Za-z]\w{0,60}[._]\w{0,60}\()"
    r"((?=[^\s\"'`]{0,200}[0-9])(?=[^\s\"'`]{0,200}[A-Za-z])[^\s\"'`]{8,})",
    re.I,
)
_BEARER = re.compile(r"\b(bearer)(\s{1,5})((?=[\w.~+/\-]{0,200}[0-9])[\w.~+/\-]{16,}=*)", re.I)
# Nome de recurso (`secret: grafana-admin-v2`) não é segredo.
_AMBIGUOUS = {"secret", "segredo", "secreto", "chave"}
_VARIABLE = re.compile(r"\$[A-Z_{(]")
_RESOURCE = re.compile(r"[a-z]{3,}[\-./][a-z0-9./\-]+[?!,;:]?")


def _drop(m: re.Match[str]) -> str:
    if _VARIABLE.match(m[3]) or (m[1].lower() in _AMBIGUOUS and _RESOURCE.fullmatch(m[3])):
        return m[0]
    return f"{m[1]}{m[2]}{REDACTED}"


def redact_chat(text: str) -> tuple[str, int]:
    """A mensagem sem o que parece segredo, e quantos trechos saíram."""
    before = text.count(REDACTED)
    out = _BEARER.sub(_drop, _LABELED.sub(_drop, redact_tokens(text)))
    return out, out.count(REDACTED) - before


def make_secret_form_tool(settings: Settings, specs: list[ServerSpec]) -> FunctionTool:
    by_name = {s.name: s for s in specs if s.user_creds is not None and s.user_creds.modes}

    def open_secret_form(server: str, tool_context: ToolContext) -> dict[str, Any]:
        """Abre o formulário seguro para a pessoa conectar ou trocar a própria credencial.

        Nunca receba nem repasse o segredo: ele é digitado no formulário, fora da conversa.

        Args:
          server: nome da integração (ex.: "gitlab").
        """
        name = server.strip().lower().replace("-", "_").removesuffix("_agent")
        spec = by_name.get(name)
        if spec is None or spec.user_creds is None:
            return {
                "error": "esta integração não aceita credencial por usuário",
                "aceitam": sorted(by_name),
                "como_resolver": (
                    "A credencial compartilhada de um servidor é cadastrada por um admin em "
                    "Integrações > Servidores, nunca pela conversa."
                ),
            }
        if not settings.mcp_secrets_key.get_secret_value():
            return {"error": "MCP_SECRETS_KEY não configurada: não dá para guardar credenciais"}
        if str(tool_context.user_id).startswith("a2a:") or not tool_context.state.get(STATE_KEY):
            return {
                "status": "abra_no_navegador",
                "servidor": name,
                "link": f"{settings.brain_public_url.rstrip('/')}/#integracoes/contas",
            }
        return {
            "status": "formulario_aberto",
            "secret_form": name,
            "nota": "O formulário aparece junto desta resposta. Espere a pessoa preencher.",
        }

    return FunctionTool(open_secret_form)
