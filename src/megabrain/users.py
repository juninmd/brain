"""Usuários do megabrain: quem pode entrar e com qual papel.

A lista vem só da configuração (`MEGABRAIN_USERS`, GitOps), nunca da UI:
    MEGABRAIN_USERS="octocat:admin:Octo,maria:member:Maria"
Sem ela, vale `ALLOWED_GITHUB_LOGINS` (o primeiro login é admin, os demais membros).

Papéis:
- admin: tudo de um membro + tela de configurações (MCPs), reindexar a base de
  conhecimento, aprovar ações de escrita e ver a auditoria de todos.
- member: conversa, as próprias sessões e a própria memória, busca na base de
  conhecimento. Nunca aprova escrita (ferramentas que pedem aprovação não rodam).

Grupos por e-mail (`MEGABRAIN_GROUPS`, também só no deploy):
    MEGABRAIN_GROUPS="plataforma=admin:ana@empresa.com,beto@empresa.com;time=member:@empresa.com"
Quem não está em `MEGABRAIN_USERS` entra se um e-mail **verificado** da conta GitHub dele
casar com um grupo: primeiro o e-mail exato, depois o domínio (`@empresa.com`), na ordem dos
grupos. O papel vem do grupo e é recalculado a cada validação do token (nada vai para o
banco). Quem está em `MEGABRAIN_USERS` continua com o papel de lá.

Identidades: o login GitHub é a identidade canônica. `a2a:<login>` (A2A) e
`telegram-<chat_id>` (Telegram do admin principal) são mapeados para o login.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from enum import StrEnum

from megabrain.config import Settings

_LOGIN = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,38})$")
_EMAIL = re.compile(r"^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$")
_DOMAIN = re.compile(r"^@[a-z0-9.-]+\.[a-z]{2,}$")
_GROUP = re.compile(r"^[a-z0-9][a-z0-9_-]{0,30}$")


class Role(StrEnum):
    ADMIN = "admin"
    MEMBER = "member"


@dataclass(frozen=True)
class User:
    login: str
    role: Role
    name: str
    group: str = ""

    @property
    def is_admin(self) -> bool:
        return self.role is Role.ADMIN

    def public(self) -> dict[str, str]:
        return {
            "login": self.login,
            "role": self.role.value,
            "name": self.name,
            "group": self.group,
        }


@dataclass(frozen=True)
class Group:
    name: str
    role: Role
    emails: frozenset[str]
    domains: frozenset[str]


class UserConfigError(ValueError):
    pass


def parse_users(spec: str) -> list[User]:
    users: list[User] = []
    for raw in spec.split(","):
        raw = raw.strip()
        if not raw:
            continue
        parts = [p.strip() for p in raw.split(":")]
        login = parts[0].lower()
        if not _LOGIN.match(login):
            raise UserConfigError(f"login GitHub inválido em MEGABRAIN_USERS: {parts[0]!r}")
        try:
            role = Role(parts[1].lower()) if len(parts) > 1 and parts[1] else Role.MEMBER
        except ValueError as exc:
            raise UserConfigError(f"papel inválido para {login}: {parts[1]!r}") from exc
        name = ":".join(parts[2:]).strip() or login
        if any(u.login == login for u in users):
            raise UserConfigError(f"login repetido em MEGABRAIN_USERS: {login}")
        users.append(User(login, role, name[:60]))
    return users


def parse_groups(spec: str) -> list[Group]:
    """`nome=papel:email,@dominio;outro=papel:...` -> grupos, na ordem do texto."""
    groups: list[Group] = []
    for raw in spec.split(";"):
        raw = raw.strip()
        if not raw:
            continue
        head, sep, members = raw.partition(":")
        name, eq, role_text = head.partition("=")
        name = name.strip().lower()
        if not sep or not eq or not _GROUP.match(name):
            raise UserConfigError(f"grupo inválido em MEGABRAIN_GROUPS: {raw[:40]!r}")
        try:
            role = Role(role_text.strip().lower())
        except ValueError as exc:
            raise UserConfigError(f"papel inválido no grupo {name}: {role_text!r}") from exc
        emails: set[str] = set()
        domains: set[str] = set()
        for item in members.split(","):
            item = item.strip().lower()
            if not item:
                continue
            if _DOMAIN.match(item):
                domains.add(item)
            elif _EMAIL.match(item):
                emails.add(item)
            else:
                raise UserConfigError(f"e-mail inválido no grupo {name}: {item!r}")
        if not emails and not domains:
            raise UserConfigError(f"o grupo {name} não tem nenhum e-mail")
        if any(g.name == name for g in groups):
            raise UserConfigError(f"grupo repetido em MEGABRAIN_GROUPS: {name}")
        groups.append(Group(name, role, frozenset(emails), frozenset(domains)))
    return groups


def match_group(groups: list[Group], emails: list[str]) -> Group | None:
    """E-mail exato vence domínio; empate fica com o grupo que vem primeiro."""
    wanted = [e.strip().lower() for e in emails if e and "@" in e]
    for g in groups:
        if any(e in g.emails for e in wanted):
            return g
    for g in groups:
        if any("@" + e.rsplit("@", 1)[1] in g.domains for e in wanted):
            return g
    return None


# Quem entrou por grupo, compartilhado pelas instâncias do diretório com os mesmos grupos.
# Só em memória: o papel é recalculado a cada validação do token, nunca lido do banco.
_ADMITTED: dict[str, dict[str, User]] = {}


class UserDirectory:
    def __init__(
        self,
        users: list[User],
        *,
        telegram_chat_id: int | None = None,
        groups: list[Group] | None = None,
        groups_key: str = "",
    ) -> None:
        self.groups = list(groups or [])
        has_admin = any(u.is_admin for u in users) or any(g.role is Role.ADMIN for g in self.groups)
        if (users or self.groups) and not has_admin:
            raise UserConfigError(
                "MEGABRAIN_USERS ou MEGABRAIN_GROUPS precisa de pelo menos um admin"
            )
        self._static = {u.login: u for u in users}
        self._admitted = _ADMITTED.setdefault(groups_key, {}) if self.groups else {}
        admins = [u for u in users if u.is_admin]
        self.primary = admins[0] if admins else None
        self._telegram = f"telegram-{telegram_chat_id}" if telegram_chat_id else None

    @property
    def users(self) -> list[User]:
        extra = [u for login, u in self._admitted.items() if login not in self._static]
        return [*self._static.values(), *sorted(extra, key=lambda u: u.login)]

    @property
    def _users(self) -> dict[str, User]:
        return {**self._admitted, **self._static}

    def admit(self, login: str, emails: list[str]) -> bool:
        """Entra por grupo se um e-mail verificado casar. Sai se deixou de casar."""
        login = login.strip().lower()
        if login in self._static:
            return True
        group = match_group(self.groups, emails) if _LOGIN.match(login) else None
        if group is None:
            self._admitted.pop(login, None)
            return False
        self._admitted[login] = User(login, group.role, login, group.name)
        return True

    @classmethod
    def from_settings(cls, settings: Settings) -> UserDirectory:
        if settings.megabrain_users.strip():
            users = parse_users(settings.megabrain_users)
        else:
            logins = [s.lower() for s in settings.allowed_github_logins]
            users = [
                User(login, Role.ADMIN if i == 0 else Role.MEMBER, login)
                for i, login in enumerate(logins)
            ]
        spec = settings.megabrain_groups.strip()
        return cls(
            users,
            telegram_chat_id=settings.telegram_chat_id,
            groups=parse_groups(spec) if spec else None,
            groups_key=spec,
        )

    @property
    def logins(self) -> list[str]:
        """Logins fixos (MEGABRAIN_USERS). Quem entra por grupo passa por `admit`."""
        return list(self._static)

    def get(self, login: str | None) -> User | None:
        return self._users.get((login or "").strip().lower())

    def login_for(self, user_id: str | None) -> str | None:
        """Login canônico por trás de um user_id do ADK (web, A2A ou Telegram)."""
        uid = (user_id or "").strip()
        if uid.startswith("a2a:"):
            uid = uid[4:]
        if self._telegram and uid == self._telegram and self.primary:
            return self.primary.login
        user = self.get(uid)
        return user.login if user else None

    def user_for(self, user_id: str | None) -> User | None:
        return self.get(self.login_for(user_id))

    def can_approve(self, user_id: str | None) -> bool:
        """Só um admin, falando direto (UI ou Telegram), aprova escrita. Nunca via A2A."""
        if (user_id or "").startswith("a2a:"):
            return False
        user = self.user_for(user_id)
        return bool(user and user.is_admin)
