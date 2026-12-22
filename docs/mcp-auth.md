# Contrato de autenticação dos servidores MCP dos projetos

Todo projeto que expõe MCP para o megabrain segue o mesmo contrato:

1. **Transporte:** Streamable HTTP em `POST/GET/DELETE /mcp` no mesmo Service do app
   (sem Ingress novo: o megabrain fala pelo DNS interno `*.svc.cluster.local`).
2. **Credencial:** `Authorization: Bearer <token GitHub>`.
   O megabrain usa `MCP_GITHUB_IDENTITY_TOKEN`, um PAT fine-grained **sem nenhuma permissão de
   repositório**. Se vazar, ele só prova identidade; não lê nem escreve nada.
   Sem esse token, o megabrain repassa o token do **login web de quem está falando** (o
   oauth2-proxy pede só `user:email read:org`). Ele só é usado se o GitHub informar, em
   `X-OAuth-Scopes`, apenas escopos de identidade (`read:user`, `user:email`, `read:org`); um PAT
   com `repo` nunca é repassado. Fica só em memória, por login, e expira em 12 h (renova a cada
   acesso à UI). Fora da UI web (Telegram, A2A) o especialista responde pedindo para abrir a UI.
3. **Validação:** o servidor chama `GET https://api.github.com/user` com o token e aceita só se
   `login` (case-insensitive) estiver em `MCP_ALLOWED_GITHUB_LOGINS` (lista separada por vírgula).
   - cache do resultado por **hash** do token (nunca o token): 5 min se aceito, 1 min se negado;
   - erro de rede ou resposta != 200 = **negado** (fail-closed);
   - resposta 401 com `WWW-Authenticate: Bearer`.
4. **Desligado por padrão:** sem `MCP_ALLOWED_GITHUB_LOGINS` configurado o endpoint responde 404.
5. **Somente leitura:** as tools de leitura levam `annotations.readOnlyHint = true`. O megabrain
   esconde do modelo qualquer tool sem essa anotação, a menos que o servidor esteja em
   `confirm_writes` (aí ela exige aprovação humana).
6. **Sem dados sensíveis:** nada de segredos, tokens ou dados pessoais nas respostas.

## Publicar o servidor como agent plugin

O repositório do projeto é o próprio plugin: dois arquivos na raiz, no padrão
[Agent Plugins](https://agent-plugins.org), e as instruções no README dele. Nada do projeto fica
neste repositório.

`plugin.json`:

```json
{
  "$schema": "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json",
  "name": "meu-app",
  "version": "1.0.0",
  "description": "O que o servidor sabe responder (o coordenador usa isto para delegar)."
}
```

`mcp.json`:

```json
{
  "$schema": "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json",
  "mcpServers": {
    "meu-app": {
      "type": "streamable-http",
      "url": "https://meu-app.example.com/mcp",
      "extensions": {
        "io.github.juninmd.brain": {
          "clusterUrl": "http://meu-app.meu-ns.svc.cluster.local:3000/mcp",
          "auth": "github_identity"
        }
      }
    }
  }
}
```

- `url` é o endereço público, usado por qualquer outro cliente (o padrão exige https).
- A extensão `io.github.juninmd.brain` só é lida aqui: troca a `url` pelo Service do cluster e
  liga a credencial do item 2. `clusterUrl` só aceita `*.svc.cluster.local`, para a identidade
  GitHub nunca sair do cluster. Sem a extensão, cada pessoa conecta a própria conta.
- Instale em **Plugins** com `dono/repositorio`. Se o mesmo servidor já estiver cadastrado à mão
  (mesmo nome, endereço e autenticação), o plugin assume o cadastro e mantém a configuração.
- Repositório com muitos arquivos grandes: marque o que não é do plugin com `export-ignore` no
  `.gitattributes`, porque o download é o do repositório inteiro (limite de 60 MB compactado).
