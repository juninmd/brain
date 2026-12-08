"""Usuários do megabrain: quem pode entrar e com qual papel.

A lista vem só da configuração (`MEGABRAIN_USERS`, GitOps), nunca da UI:
    MEGABRAIN_USERS="juninmd:admin:Antonio,maria:member:Maria"
Sem ela, vale `ALLOWED_GITHUB_LOGINS` (o primeiro login é admin, os demais membros).

Papéis:
- admin: tudo de um membro + tela de configurações (MCPs), reindexar a base de
  conhecimento, aprovar ações de escrita e ver a auditoria de todos.
- member: conversa, as próprias sessões e a própria memória, busca na base de
  conhecimento. Nunca aprova escrita (ferramentas que pedem aprovação não rodam).

Identidades: o login GitHub é a identidade canônica. `a2a:<login>` (A2A) e
`telegram-<chat_id>` (Telegram do admin principal) são mapeados para o login.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from enum import StrEnum

from megabrain.config import Settings

_LOGIN = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,38})$")


class Role(StrEnum):
    ADMIN = "admin"
    MEMBER = "member"


@dataclass(frozen=True)
class User:
    login: str
    role: Role
    name: str

    @property
    def is_admin(self) -> bool:
        return self.role is Role.ADMIN

    def public(self) -> dict[str, str]:
        return {"login": self.login, "role": self.role.value, "name": self.name}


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


class UserDirectory:
    def __init__(self, users: list[User], *, telegram_chat_id: int | None = None) -> None:
        if users and not any(u.is_admin for u in users):
            raise UserConfigError("MEGABRAIN_USERS precisa de pelo menos um admin")
        self._users = {u.login: u for u in users}
        self.users = list(users)
        admins = [u for u in users if u.is_admin]
        self.primary = admins[0] if admins else None
        self._telegram = f"telegram-{telegram_chat_id}" if telegram_chat_id else None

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
        return cls(users, telegram_chat_id=settings.telegram_chat_id)

    @property
    def logins(self) -> list[str]:
        return list(self._users)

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
