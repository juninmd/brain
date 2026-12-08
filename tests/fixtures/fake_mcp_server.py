"""Servidor MCP de teste (stdio): uma tool de leitura anotada e uma de escrita."""

from mcp.server.mcpserver import MCPServer
from mcp.types import ToolAnnotations

server = MCPServer("fake-project")
DELETED: list[str] = []


@server.tool(annotations=ToolAnnotations(read_only_hint=True))
def list_items() -> list[str]:
    """Lista os itens."""
    return ["a", "b"]


@server.tool(annotations=ToolAnnotations(read_only_hint=False, destructive_hint=True))
def delete_item(name: str) -> str:
    """Apaga um item."""
    return f"apagado: {name}"


@server.tool()
def unannotated() -> str:
    """Tool sem anotação (deve ser tratada como escrita)."""
    return "x"


if __name__ == "__main__":
    server.run("stdio")
