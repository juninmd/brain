"""Arquivos da UI web: comprimidos na rede e guardados pelo navegador entre uma visita e outra."""

from __future__ import annotations

import os
from pathlib import Path

from starlette.middleware.gzip import GZipMiddleware
from starlette.responses import Response
from starlette.staticfiles import StaticFiles
from starlette.types import ASGIApp, Scope

# O Vite põe um hash do conteúdo no nome do que vai para assets/: mudou o arquivo, mudou o nome.
# "private": a UI fica atrás de login, então nenhum proxy no meio do caminho guarda cópia.
_ASSETS = "private, max-age=31536000, immutable"
# O index.html aponta para esses nomes. Guardado sem conferir, abriria uma versão que já saiu do ar.
_REST = "private, no-cache"


class _WebUI(StaticFiles):
    def file_response(
        self,
        full_path: str | os.PathLike[str],
        stat_result: os.stat_result,
        scope: Scope,
        status_code: int = 200,
    ) -> Response:
        response = super().file_response(full_path, stat_result, scope, status_code)
        assets = self.get_path(scope).startswith("assets" + os.sep)
        response.headers["cache-control"] = _ASSETS if assets else _REST
        return response


def web_ui(directory: Path) -> ASGIApp:
    # Só os arquivos da UI, que são iguais para todo mundo: comprimir resposta da API junto com
    # texto de fora abriria espaço para ataques que medem o tamanho (BREACH).
    return GZipMiddleware(_WebUI(directory=directory, html=True), compresslevel=6)
