"""`megabrain check`: homologa as integrações de verdade (LiteLLM + cada MCP)."""

from __future__ import annotations

import time

from megabrain.config import Settings
from megabrain.mcp_registry import RegistryError, build_toolset, load_registry


async def check_litellm(settings: Settings) -> tuple[bool, str]:
    import litellm

    start = time.perf_counter()
    try:
        resp = await litellm.acompletion(
            model=f"litellm_proxy/{settings.megabrain_model}",
            api_base=settings.litellm_api_base,
            api_key=settings.litellm_api_key.get_secret_value(),
            messages=[{"role": "user", "content": "Responda só: ok"}],
            max_tokens=16,
            timeout=60,
        )
    except Exception as e:  # relata qualquer falha de rede/auth/modelo
        return False, f"{type(e).__name__}: {str(e)[:200]}"
    ms = (time.perf_counter() - start) * 1000
    served = getattr(resp, "model", "?")
    return True, f"{settings.megabrain_model} respondeu em {ms:.0f} ms (servido por {served})"


async def run_checks(settings: Settings, *, skip_llm: bool = False) -> int:
    failures = 0
    if not skip_llm:
        ok, msg = await check_litellm(settings)
        failures += not ok
        print(f"[{'OK' if ok else 'FALHA'}] litellm: {msg}")

    try:
        specs = load_registry(settings.mcp_servers_file)
    except RegistryError as e:
        print(f"[FALHA] registro MCP: {e}")
        return 1

    for spec in specs:
        if not spec.enabled:
            print(f"[--] {spec.name}: desabilitado (falta token/variável)")
            continue
        try:
            toolset = build_toolset(spec, settings)
            try:
                tools = await toolset.get_tools()
            finally:
                await toolset.close()
        except Exception as e:  # conexão/auth/protocolo
            failures += 1
            print(f"[FALHA] {spec.name} ({spec.mode}): {type(e).__name__}: {str(e)[:200]}")
            continue
        names = ", ".join(sorted(t.name for t in tools)[:12])
        more = "" if len(tools) <= 12 else f" … +{len(tools) - 12}"
        if not tools:
            failures += 1
            print(f"[FALHA] {spec.name}: nenhuma tool exposta em {spec.mode}")
        else:
            print(f"[OK] {spec.name} ({spec.mode}): {len(tools)} tools: {names}{more}")
    return 1 if failures else 0
