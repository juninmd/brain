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
"""

_VALUE = r"[^\s\"'`()<>{}\[\],;]"
# `senha: x`, `API_KEY=x`, `a senha é x`. O valor precisa de letra e número, para não apagar
# texto comum ("token: 4096", "senha é obrigatória") nem código (`token=get_token()`).
# Os limites de tamanho mantêm o custo linear numa mensagem enorme.
_LABELED = re.compile(
    r"(?i)(?<![A-Za-z0-9])"
    r"(password|passwd|senha|contraseña|secret|segredo|secreto|token"
    r"|(?:api|app|access|secret)[ _\-]?key|chave)"
    r"(\s*[:=]\s*|\s+(?:é|is|es)\s*:?\s*)([\"'`]?)"
    rf"(?!\$|https?://)(?={_VALUE}{{0,200}}[0-9])(?={_VALUE}{{0,200}}[A-Za-z]){_VALUE}{{8,512}}(?!{_VALUE}|[(\[{{])"
)


def redact_chat(text: str) -> tuple[str, int]:
    """A mensagem sem o que parece segredo, e quantos trechos saíram."""
    before = text.count(REDACTED)
    out = _LABELED.sub(lambda m: f"{m[1]}{m[2]}{m[3]}{REDACTED}", redact_tokens(text))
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
