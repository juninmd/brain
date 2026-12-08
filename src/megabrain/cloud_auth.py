"""Credenciais de nuvem para servidores MCP remotos.

Google Cloud: os servidores MCP gerenciados (`https://<serviço>.googleapis.com/mcp`)
aceitam um access token OAuth. Ele vale ~1 hora, então não dá para gravar no
cabeçalho uma vez só: emitimos a partir da service account em
`GCP_SERVICE_ACCOUNT_JSON` (Secret do cluster) e renovamos antes de expirar.

A chave da service account nunca sai deste processo: só o access token de curta
duração vai no cabeçalho Authorization, e só por HTTPS para *.googleapis.com.
"""

from __future__ import annotations

import json
import threading
from typing import Any

from megabrain.config import Settings

GCP_SCOPES = ("https://www.googleapis.com/auth/cloud-platform",)


class CloudAuthError(RuntimeError):
    """Credencial de nuvem ausente ou inválida."""


class GcpTokenProvider:
    def __init__(self, service_account_info: dict[str, Any]) -> None:
        from google.oauth2 import service_account

        if service_account_info.get("type") != "service_account":
            raise CloudAuthError("GCP_SERVICE_ACCOUNT_JSON precisa ser chave de service account")
        self._creds = service_account.Credentials.from_service_account_info(  # type: ignore[no-untyped-call]
            service_account_info, scopes=list(GCP_SCOPES)
        )
        self._lock = threading.Lock()

    @property
    def project_id(self) -> str:
        return str(getattr(self._creds, "project_id", "") or "")

    def token(self) -> str:
        from google.auth.transport.requests import Request

        with self._lock:
            # `valid` já considera a margem de expiração da google-auth.
            if not self._creds.valid:
                try:
                    self._creds.refresh(Request())
                except Exception as e:  # rede/permissão: não vaza detalhes da chave
                    raise CloudAuthError(f"falha ao renovar token GCP: {type(e).__name__}") from e
            return str(self._creds.token)

    def header_provider(self, _readonly_context: Any = None) -> dict[str, str]:
        return {"Authorization": f"Bearer {self.token()}"}


_cache: dict[str, GcpTokenProvider] = {}
_cache_lock = threading.Lock()


def gcp_token_provider(settings: Settings) -> GcpTokenProvider:
    raw = settings.gcp_service_account_json.get_secret_value().strip()
    if not raw:
        raise CloudAuthError("GCP_SERVICE_ACCOUNT_JSON não configurado")
    with _cache_lock:
        provider = _cache.get(raw)
        if provider is None:
            try:
                info = json.loads(raw)
            except json.JSONDecodeError as e:
                raise CloudAuthError("GCP_SERVICE_ACCOUNT_JSON não é JSON válido") from e
            provider = GcpTokenProvider(info)
            _cache.clear()  # só guardamos a chave atual
            _cache[raw] = provider
        return provider
