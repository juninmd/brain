"""CLI do megabrain.

megabrain serve [--web] [--host H] [--port P]   API ADK (+ Dev UI) com auth GitHub
megabrain check [--skip-llm]                     homologação: LiteLLM + cada servidor MCP
megabrain audit-verify                           valida a hash-chain da auditoria
"""

from __future__ import annotations

import argparse
import asyncio
import logging
import sys

from megabrain.audit import verify
from megabrain.config import get_settings


def _serve(args: argparse.Namespace) -> int:
    import uvicorn

    from megabrain.agent import app
    from megabrain.server import create_server

    settings = get_settings()
    if not settings.litellm_api_key.get_secret_value():
        print("LITELLM_API_KEY não configurada", file=sys.stderr)
        return 2
    api = create_server(settings, app, web=args.web)
    uvicorn.run(api, host=args.host, port=args.port, proxy_headers=False, log_level="info")
    return 0


def _check(args: argparse.Namespace) -> int:
    from megabrain.homologation import run_checks

    return asyncio.run(run_checks(get_settings(), skip_llm=args.skip_llm))


def _audit_verify(_: argparse.Namespace) -> int:
    settings = get_settings()
    ok, n, msg = verify(settings.audit_dir / "audit.jsonl")
    print(f"{'OK' if ok else 'FALHA'}: {n} eventos verificados ({msg})")
    return 0 if ok else 1


def main(argv: list[str] | None = None) -> int:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    parser = argparse.ArgumentParser(prog="megabrain")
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
    args = parser.parse_args(argv)
    return int(args.func(args))


if __name__ == "__main__":
    raise SystemExit(main())
