"""Ponto de entrada que o ADK (`adk web`, `adk api_server`, get_fast_api_app) carrega."""

from megabrain.config import get_settings
from megabrain.factory import build_app
from megabrain.platform_settings import effective_settings

app = build_app(effective_settings(get_settings()))
root_agent = app.root_agent
