"""Cerca do kernel para o código dos agent plugins (hooks e servidores MCP stdio).

Roda como processo à parte: `python -I -S plugin_sandbox.py '<json>'`. Ele se tranca e só então
vira o comando do plugin (`execve`), então a cerca vale para o comando e para tudo o que ele
abrir. Só usa a biblioteca padrão, porque o processo não enxerga o ambiente do Brain.

O que o comando pode fazer:
- **Ler:** o próprio pacote, o sistema (`/usr`, bibliotecas, certificados). Nada de `/app`,
  `/proc`, `/var/run/secrets` ou `/tmp`: nem o banco, nem o ambiente do Brain, nem o token do
  Kubernetes.
- **Gravar:** só a pasta de dados dele (`PLUGIN_DATA`).
- **Rede:** nenhuma nos hooks. Um servidor MCP pode usar a rede.
- Não sinaliza nem depura outros processos, não ganha privilégios e tem teto de memória, CPU,
  arquivos e processos.

Usa Landlock (arquivos, sinais) e seccomp (rede e sinais), que não pedem root nem configuração
no pod. **Se o kernel não tiver os dois, o comando não roda** (sai com `UNAVAILABLE`).
"""

from __future__ import annotations

import ctypes
import errno
import json
import os
import platform
import resource
import struct
import sys
from typing import Any

UNAVAILABLE = 125  # código de saída: sem cerca, sem execução
SYSTEM_PATH = "/usr/local/bin:/usr/bin:/bin"

# Leitura e execução; o que não existir na imagem é pulado.
_READABLE = (
    "/usr",
    "/bin",
    "/sbin",
    "/lib",
    "/lib64",
    "/etc/ssl",
    "/etc/ca-certificates",
    "/etc/alternatives",
    "/etc/ld.so.cache",
    "/etc/localtime",
    "/etc/nsswitch.conf",
    "/etc/passwd",
    "/etc/group",
)
_NETWORK_FILES = ("/etc/resolv.conf", "/etc/hosts", "/etc/gai.conf", "/etc/services")
_DEVICES = ("/dev/null", "/dev/zero", "/dev/random", "/dev/urandom")

# --- Landlock (linux/landlock.h); os números das chamadas são iguais em x86_64 e arm64.
_SYS_CREATE_RULESET, _SYS_ADD_RULE, _SYS_RESTRICT_SELF = 444, 445, 446
_FS_EXECUTE, _FS_WRITE_FILE, _FS_READ_FILE, _FS_READ_DIR = 1, 2, 4, 8
_FS_TRUNCATE, _FS_IOCTL_DEV = 1 << 14, 1 << 15
_FS_BY_ABI = {1: (1 << 13) - 1, 2: 1 << 13, 3: _FS_TRUNCATE, 5: _FS_IOCTL_DEV}
_FS_FILE_ONLY = _FS_EXECUTE | _FS_WRITE_FILE | _FS_READ_FILE | _FS_TRUNCATE | _FS_IOCTL_DEV
_SCOPE_ALL = 3  # soquetes abstratos e sinais só dentro da cerca (ABI 6)

# --- seccomp: chamadas que mudam de número por arquitetura.
_ARCHES: dict[str, tuple[int, dict[str, int]]] = {
    "x86_64": (
        0xC000003E,
        {
            "socket": 41,
            "chmod": 90,
            "fchmodat": 268,
            "setsid": 112,
            "setpgid": 109,
            "kill": 62,
            "tkill": 200,
            "tgkill": 234,
            "rt_sigqueueinfo": 129,
            "rt_tgsigqueueinfo": 297,
        },
    ),
    "aarch64": (
        0xC00000B7,
        {
            "socket": 198,
            "fchmodat": 53,
            "setsid": 157,
            "setpgid": 154,
            "kill": 129,
            "tkill": 130,
            "tgkill": 131,
            "rt_sigqueueinfo": 138,
            "rt_tgsigqueueinfo": 240,
        },
    ),
}
_IO_URING_SETUP, _PIDFD_SEND_SIGNAL, _FCHMODAT2 = 425, 424, 452
_SIGNALS = ("kill", "tkill", "tgkill", "rt_sigqueueinfo", "rt_tgsigqueueinfo")
_PR_SET_NO_NEW_PRIVS, _PR_SET_SECCOMP, _SECCOMP_FILTER = 38, 22, 2
_RET_ALLOW, _RET_ERRNO, _RET_KILL = 0x7FFF0000, 0x00050000, 0x80000000


class SandboxError(RuntimeError):
    """O kernel não deu a cerca pedida."""


def _libc() -> ctypes.CDLL:
    return ctypes.CDLL(None, use_errno=True)


def _check(result: int, what: str) -> int:
    if result < 0:
        raise SandboxError(f"{what}: {os.strerror(ctypes.get_errno())}")
    return result


def _syscall(number: int, *args: Any) -> int:
    call = _libc().syscall
    call.restype = ctypes.c_long
    return int(call(ctypes.c_long(number), *args))


def landlock_abi() -> int:
    """Versão do Landlock no kernel; 0 = não tem."""
    if not sys.platform.startswith("linux"):
        return 0
    try:
        return max(_syscall(_SYS_CREATE_RULESET, None, ctypes.c_size_t(0), ctypes.c_uint32(1)), 0)
    except (AttributeError, OSError):
        return 0


def available() -> bool:
    return landlock_abi() >= 1 and platform.machine() in _ARCHES


def _allow(ruleset: int, path: str, access: int) -> None:
    try:
        fd = os.open(path, os.O_PATH | os.O_CLOEXEC)
    except FileNotFoundError:
        return
    try:
        if not os.path.isdir(path):
            access &= _FS_FILE_ONLY
        rule = ctypes.create_string_buffer(struct.pack("=Qi", access, fd))
        _check(
            _syscall(
                _SYS_ADD_RULE, ctypes.c_int(ruleset), ctypes.c_int(1), rule, ctypes.c_uint32(0)
            ),
            f"landlock {path}",
        )
    finally:
        os.close(fd)


def _landlock(root: str, data: str, *, network: bool, abi: int) -> None:
    every = 0
    for since, rights in _FS_BY_ABI.items():
        if abi >= since:
            every |= rights
    attr = struct.pack("=Q", every)
    if abi >= 6:
        attr = struct.pack("=QQQ", every, 0, _SCOPE_ALL)
    ruleset = _check(
        _syscall(
            _SYS_CREATE_RULESET,
            ctypes.create_string_buffer(attr, len(attr)),
            ctypes.c_size_t(len(attr)),
            ctypes.c_uint32(0),
        ),
        "landlock",
    )
    read = _FS_EXECUTE | _FS_READ_FILE | _FS_READ_DIR
    for path in (*_READABLE, *(_NETWORK_FILES if network else ()), root):
        _allow(ruleset, path, read)
    for path in _DEVICES:
        _allow(ruleset, path, (_FS_READ_FILE | _FS_WRITE_FILE | _FS_TRUNCATE) & every)
    _allow(ruleset, data, every & ~(_FS_EXECUTE | _FS_IOCTL_DEV))
    _check(
        _syscall(_SYS_RESTRICT_SELF, ctypes.c_int(ruleset), ctypes.c_uint32(0)), "landlock restrict"
    )
    os.close(ruleset)


def _seccomp(*, network: bool, hook: bool, signals_scoped: bool) -> None:
    """Nega com EPERM: rede e nova sessão nos hooks; sinais, se o Landlock não os cobre."""
    arch, numbers = _ARCHES[platform.machine()]
    # O io_uring abriria soquetes por fora do filtro; o Landlock não cobre trocar permissão de
    # arquivo, e o Brain roda com o mesmo usuário.
    denied = [
        _IO_URING_SETUP,
        _FCHMODAT2,
        *(numbers[n] for n in ("chmod", "fchmodat") if n in numbers),
    ]
    if not network:
        denied.append(numbers["socket"])
    if hook:  # não escapa do grupo de processos que o Brain encerra
        denied += [numbers["setsid"], numbers["setpgid"]]
    if not signals_scoped:
        denied += [_PIDFD_SEND_SIGNAL, *(numbers[s] for s in _SIGNALS)]

    load, jump_eq, jump_ge, ret = 0x20, 0x15, 0x35, 0x06
    code = [
        (load, 0, 0, 4),  # arquitetura
        (jump_eq, 1, 0, arch),
        (ret, 0, 0, _RET_KILL),
        (load, 0, 0, 0),  # número da chamada
    ]
    if arch == _ARCHES["x86_64"][0]:  # ABI x32: mesmos poderes com outros números
        code += [(jump_ge, 0, 1, 0x40000000), (ret, 0, 0, _RET_KILL)]
    for number in denied:
        code += [(jump_eq, 0, 1, number), (ret, 0, 0, _RET_ERRNO | errno.EPERM)]
    code.append((ret, 0, 0, _RET_ALLOW))
    raw = b"".join(struct.pack("=HBBI", *line) for line in code)
    filters = ctypes.create_string_buffer(raw, len(raw))
    program = ctypes.create_string_buffer(struct.pack("@HP", len(code), ctypes.addressof(filters)))
    prctl = _libc().prctl
    prctl.argtypes = [ctypes.c_int, ctypes.c_ulong, ctypes.c_void_p, ctypes.c_ulong, ctypes.c_ulong]
    _check(prctl(_PR_SET_SECCOMP, _SECCOMP_FILTER, ctypes.addressof(program), 0, 0), "seccomp")


def _limits(*, hook: bool) -> None:
    mega = 1024 * 1024
    wanted = {
        resource.RLIMIT_CORE: 0,
        resource.RLIMIT_DATA: (512 if hook else 1024) * mega,
        resource.RLIMIT_FSIZE: 64 * mega,
        resource.RLIMIT_NOFILE: 256,
        resource.RLIMIT_NPROC: 1024,  # conta por usuário, com as threads do próprio Brain
    }
    if hook:
        wanted[resource.RLIMIT_CPU] = 30
    for kind, value in wanted.items():
        hard = resource.getrlimit(kind)[1]
        value = value if hard == resource.RLIM_INFINITY else min(value, hard)
        resource.setrlimit(kind, (value, value))


def lock_down(root: str, data: str, *, network: bool, hook: bool) -> None:
    abi = landlock_abi()
    if abi < 1 or platform.machine() not in _ARCHES:
        raise SandboxError("este kernel não tem Landlock")
    _limits(hook=hook)
    prctl = _libc().prctl
    prctl.argtypes = [ctypes.c_int] + [ctypes.c_ulong] * 4
    _check(prctl(_PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0), "no_new_privs")
    _landlock(root, data, network=network, abi=abi)
    _seccomp(network=network, hook=hook, signals_scoped=abi >= 6)


def main(raw: str) -> int:
    job = json.loads(raw)
    try:
        lock_down(job["root"], job["data"], network=job["network"], hook=job["hook"])
    except (SandboxError, OSError, ValueError) as e:
        print(f"cerca indisponível, comando não executado: {e}", file=sys.stderr)
        return UNAVAILABLE
    command, env = job["command"], job["env"]
    try:
        os.chdir(job["cwd"])
        if "/" in command:
            os.execve(command, [command, *job["args"]], env)  # noqa: S606
        os.execvpe(command, [command, *job["args"]], env)  # noqa: S606
    except OSError as e:
        print(f"não consegui abrir {command}: {e.strerror}", file=sys.stderr)
        return 127


if __name__ == "__main__":
    sys.exit(main(sys.argv[1]))
