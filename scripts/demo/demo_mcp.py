"""MCP de demonstração (stdio) com dados fictícios de cluster e GitHub. Só para screenshots/dev."""

import sys

from mcp.server.mcpserver import MCPServer
from mcp.types import ToolAnnotations

KIND = sys.argv[1] if len(sys.argv) > 1 else "cluster"
server = MCPServer(f"demo-{KIND}")
RO = ToolAnnotations(read_only_hint=True)

if KIND == "cluster":

    @server.tool(annotations=RO)
    def pods_list(namespace: str = "") -> dict:
        """Lista pods com status e reinícios."""
        return {
            "node": {"name": "k3s-main", "cpu": 0.41, "memory": 0.68},
            "pods": [
                {"ns": "meu-blog", "name": "meu-blog-api", "status": "Running", "restarts": 0},
                {
                    "ns": "loja-exemplo",
                    "name": "loja-exemplo",
                    "status": "Running",
                    "restarts": 0,
                },
                {"ns": "ai", "name": "litellm", "status": "Running", "restarts": 1},
                {"ns": "brain", "name": "brain", "status": "Running", "restarts": 0},
                {
                    "ns": "fila",
                    "name": "fila-worker",
                    "status": "CrashLoopBackOff",
                    "restarts": 7,
                },
            ],
        }

    @server.tool(annotations=ToolAnnotations(read_only_hint=False, destructive_hint=True))
    def restart_deployment(namespace: str, name: str) -> str:
        """Reinicia um deployment (rollout restart)."""
        return f"rollout restart de {namespace}/{name} disparado"

elif KIND == "github":

    @server.tool(annotations=RO)
    def list_pull_requests(owner: str = "juninmd") -> dict:
        """PRs abertos aguardando o dono."""
        return {
            "prs": [
                {
                    "repo": "brain",
                    "number": 13,
                    "title": "Refaz o Brain com ADK + A2UI",
                    "checks": "success",
                },
                {
                    "repo": "app-charts",
                    "number": 126,
                    "title": "Deploy do Brain no K3s",
                    "checks": "success",
                },
                {
                    "repo": "meu-blog",
                    "number": 379,
                    "title": "Servidor MCP autenticado",
                    "checks": "success",
                },
                {
                    "repo": "loja-exemplo",
                    "number": 34,
                    "title": "Servidor MCP autenticado",
                    "checks": "pending",
                },
            ]
        }

elif KIND == "gitlab":

    @server.tool(annotations=RO)
    def merge_requests_list() -> str:
        """Merge requests abertos da conta conectada."""
        return "2 merge requests abertos: loja/api!41 e loja/web!18, os dois com pipeline verde."

elif KIND == "estoque":

    @server.tool(annotations=RO)
    def list_products() -> dict:
        """Lista os produtos e o saldo de cada um."""
        return {"products": [{"id": "sku-42", "name": "Caneca", "stock": 118}]}

    @server.tool(annotations=RO)
    def get_movements(product_id: str) -> dict:
        """Últimas entradas e saídas de um produto."""
        return {"product": product_id, "movements": [{"type": "saida", "quantity": 3}]}

    @server.tool(annotations=ToolAnnotations(read_only_hint=False))
    def adjust_stock(product_id: str, quantity: int) -> str:
        """Ajusta o saldo de um produto."""
        return f"saldo de {product_id} ajustado para {quantity}"

else:

    @server.tool(annotations=RO)
    def status() -> dict:
        """Status do projeto."""
        return {"project": KIND, "ok": True}


if __name__ == "__main__":
    server.run("stdio")
