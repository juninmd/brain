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
                {"ns": "fast-news", "name": "fast-news-api", "status": "Running", "restarts": 0},
                {
                    "ns": "radar-ofertas",
                    "name": "radar-ofertas",
                    "status": "Running",
                    "restarts": 0,
                },
                {"ns": "ai", "name": "litellm", "status": "Running", "restarts": 1},
                {"ns": "megabrain", "name": "megabrain", "status": "Running", "restarts": 0},
                {
                    "ns": "nerd-watch",
                    "name": "nerd-watch-worker",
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
                    "repo": "megabrain",
                    "number": 13,
                    "title": "Refaz o megabrain com ADK + A2UI",
                    "checks": "success",
                },
                {
                    "repo": "app-charts",
                    "number": 126,
                    "title": "Deploy do megabrain no K3s",
                    "checks": "success",
                },
                {
                    "repo": "fast-news",
                    "number": 379,
                    "title": "Servidor MCP autenticado",
                    "checks": "success",
                },
                {
                    "repo": "radar-ofertas",
                    "number": 34,
                    "title": "Servidor MCP autenticado",
                    "checks": "pending",
                },
            ]
        }

elif KIND == "evo":

    @server.tool(annotations=RO)
    def list_experiments() -> dict:
        """Lista os experimentos de evolução e o melhor fitness de cada um."""
        return {"experiments": [{"id": "exp-42", "best_fitness": 0.91, "generation": 118}]}

    @server.tool(annotations=RO)
    def get_generation(experiment_id: str, generation: int) -> dict:
        """Detalhes de uma geração: população, fitness médio e mutações."""
        return {"experiment": experiment_id, "generation": generation, "avg_fitness": 0.77}

    @server.tool(annotations=ToolAnnotations(read_only_hint=False))
    def start_run(experiment_id: str) -> str:
        """Dispara uma nova rodada de evolução."""
        return f"rodada iniciada em {experiment_id}"

else:

    @server.tool(annotations=RO)
    def status() -> dict:
        """Status do projeto."""
        return {"project": KIND, "ok": True}


if __name__ == "__main__":
    server.run("stdio")
