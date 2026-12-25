"""Ponto de entrada que o ADK (`adk web`, `adk api_server`, get_fast_api_app) carrega."""

from brain.config import get_settings
from brain.factory import build_app
from brain.platform_settings import effective_settings

app = build_app(effective_settings(get_settings()))
root_agent = app.root_agent
