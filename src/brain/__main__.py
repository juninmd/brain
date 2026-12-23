"""CLI do Brain.

brain serve [--web] [--host H] [--port P]   API ADK (+ Dev UI) com auth GitHub
brain check [--skip-llm]                     homologação: LiteLLM + cada servidor MCP
brain audit-verify                           valida a hash-chain da auditoria
brain mcp list                               MCPs cadastrados no banco (sem segredos)
brain mcp import ARQUIVO|-                   cadastra/atualiza MCPs no banco a partir de
                                             um YAML (mesmos campos da tela Integrações)
"""

from __future__ import annotations

import argparse
import asyncio
import logging
import sys
from pathlib import Path

from brain.audit import verify
from brain.config import get_settings


def _serve(args: argparse.Namespace) -> int:
    import uvicorn

    from brain.rename import migrate_from_megabrain
    from brain.runtime import AppRuntime
    from brain.server import create_server

    settings = get_settings()
    if not settings.litellm_api_key.get_secret_value():
        print("LITELLM_API_KEY não configurada", file=sys.stderr)
        return 2
    # Antes de abrir os bancos: leva os dados do nome antigo (megabrain) para o novo.
    migrate_from_megabrain(settings)
    # Runtime completo: ajustes do banco, memória, base de conhecimento e recarga a quente.
    api = create_server(settings, AppRuntime(settings), web=args.web)
    uvicorn.run(api, host=args.host, port=args.port, proxy_headers=False, log_level="info")
    return 0


def _check(args: argparse.Namespace) -> int:
    from brain.homologation import run_checks

    return asyncio.run(run_checks(get_settings(), skip_llm=args.skip_llm))


def _audit_verify(_: argparse.Namespace) -> int:
    settings = get_settings()
    ok, n, msg = verify(settings.audit_dir / "audit.jsonl")
    print(f"{'OK' if ok else 'FALHA'}: {n} eventos verificados ({msg})")
    return 0 if ok else 1


def _mcp_list(_: argparse.Namespace) -> int:
    from brain.mcp_store import McpStore

    items = McpStore(get_settings()).load()
    if not items:
        print(
            "Nenhum servidor MCP no banco. Cadastre na tela Integrações ou com `brain mcp import`."
        )
    for item in items:
        state = "ligado" if item.enabled else "desligado"
        print(f"{item.name:24} {item.mode.value:15} {item.auth:16} {state:9} {item.url}")
    return 0


def _mcp_import(args: argparse.Namespace) -> int:
    """YAML: `servers: [{name, description, url, auth, mode, secret_env?, ...}]`.

    O segredo nunca vai no arquivo: `secret_env: VAR` lê da variável de ambiente.
    Tudo passa pela mesma validação da tela (URL, auth, read-only por padrão) e pela auditoria.
    """
    import os
    from urllib.parse import urlsplit

    import yaml
    from pydantic import ValidationError

    from brain.audit import AuditLog
    from brain.mcp_store import McpStore, ServerInput, StoreError

    settings = get_settings()
    text = sys.stdin.read() if args.file == "-" else Path(args.file).read_text(encoding="utf-8")
    data = yaml.safe_load(text) or {}
    store = McpStore(settings)
    audit = AuditLog(settings.audit_dir)
    existing = {s.name for s in store.load()}
    failures = 0
    for raw in data.get("servers") or []:
        raw = dict(raw)
        if "secret" in raw:
            print(
                f"{raw.get('name')}: use secret_env (nunca o segredo no arquivo)", file=sys.stderr
            )
            failures += 1
            continue
        secret_env = raw.pop("secret_env", None)
        if secret_env:
            raw["secret"] = os.environ.get(str(secret_env), "")
        try:
            item_in = ServerInput.model_validate(raw)
            create = item_in.name not in existing
            item = store.upsert(item_in, login=args.login, create=create)
        except (ValidationError, StoreError) as e:
            print(f"{raw.get('name')}: {e}", file=sys.stderr)
            failures += 1
            continue
        audit.append(
            "mcp_config",
            action="create" if create else "update",
            by=args.login,
            name=item.name,
            host=urlsplit(item.url).hostname,
            mode=item.mode.value,
            auth=item.auth,
            enabled=item.enabled,
            secret_changed=bool(secret_env),
            via="cli",
        )
        print(f"{'criado' if create else 'atualizado'}: {item.name}")
    return 1 if failures else 0


def main(argv: list[str] | None = None) -> int:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    parser = argparse.ArgumentParser(prog="brain")
    sub = parser.add_subparsers(dest="cmd", required=True)
    serve = sub.add_parser("serve")
    serve.add_argument("--web", action="store_true", help="liga a Dev UI do ADK")
    serve.add_argument("--host", default="0.0.0.0")  # noqa: S104 - container
    serve.add_argument("--port", type=int, default=8080)
    serve.set_defaults(func=_serve)
    check = sub.add_parser("check")
    check.add_argument("--skip-llm", action="store_true")
    check.set_defaults(func=_check)
    sub.add_parser("audit-verify").set_defaults(func=_audit_verify)
    mcp = sub.add_parser("mcp").add_subparsers(dest="mcp_cmd", required=True)
    mcp.add_parser("list").set_defaults(func=_mcp_list)
    imp = mcp.add_parser("import")
    imp.add_argument("file", help="YAML com `servers:` ou - para ler da entrada padrão")
    imp.add_argument("--login", default="cli", help="quem aparece na auditoria")
    imp.set_defaults(func=_mcp_import)
    args = parser.parse_args(argv)
    return int(args.func(args))


if __name__ == "__main__":
    raise SystemExit(main())
