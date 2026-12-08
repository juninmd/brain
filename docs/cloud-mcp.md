# Nuvens públicas via MCP (AWS, Azure, Google Cloud)

O megabrain usa os servidores MCP **oficiais** de cada provedor. Todos já estão em
[`config/mcp_servers.yaml`](../config/mcp_servers.yaml) (`kind: cloud`) e ligam
sozinhos quando a credencial existe. Sem credencial, ficam desligados.

## Modelo de segurança: duas camadas de somente leitura

| Camada | AWS | Azure | Google Cloud |
|---|---|---|---|
| Servidor MCP | `awslabs.aws-api-mcp-server` com `READ_OPERATIONS_ONLY=true`: recusa qualquer operação fora da lista oficial de leitura e marca `call_aws` com `readOnlyHint=true` | Azure MCP Server com `--read-only`: só registra tools de leitura (todas com `readOnlyHint=true`) | Servidores MCP gerenciados do Google; só tools com `readOnlyHint=true` passam pelo filtro do megabrain |
| Identidade na nuvem | Usuário IAM só com `ReadOnlyAccess` (ou `ViewOnlyAccess`) | Service principal com papel `Reader` | Service account com `roles/viewer`, `roles/logging.viewer`, `roles/monitoring.viewer` e `roles/mcp.toolUser` |
| megabrain | `mode: read_only` (fail-closed: tool sem anotação some) | idem | idem |

Escrita nunca está ligada. Para ligar no futuro: trocar o modo do servidor no YAML
para `confirm_writes` (cada escrita vira um card de aprovação do admin) **e** dar
permissão de escrita à identidade. As duas mudanças passam por PR.

Outros cuidados:
- Credenciais ficam só no Secret do cluster (ExternalSecret). AWS e Azure recebem
  as variáveis por `env_passthrough` (o subprocesso não herda o resto do ambiente).
  O campo `env` do YAML só aceita valores literais, sem `${VAR}`.
- Google: a chave JSON nunca sai do processo. Só um access token de 1 hora vai no
  cabeçalho, apenas para `https://*.googleapis.com` (o registro recusa outra URL), e
  é renovado sozinho (`cloud_auth.py`).
- Azure: o namespace `appservice` fica de fora porque `get-appsettings` devolve app
  settings, que costumam ter segredos.
- O servidor AWS baixa a lista de operações de leitura em
  `servicereference.us-east-1.amazonaws.com` ao iniciar: o pod precisa de saída HTTPS.
- Telemetria dos servidores desligada (`AWS_API_MCP_TELEMETRY=false`,
  `AZURE_MCP_COLLECT_TELEMETRY=false`).

## Como ligar cada um

Grave as chaves no `sops-master-secret` (app-charts) com o prefixo `megabrain_` e
rode o sync. O ExternalSecret do megabrain já as mapeia como opcionais.

### AWS
```bash
aws iam create-user --user-name megabrain-readonly
aws iam attach-user-policy --user-name megabrain-readonly \
  --policy-arn arn:aws:iam::aws:policy/ReadOnlyAccess
aws iam create-access-key --user-name megabrain-readonly
```
Chaves: `megabrain_aws_access_key_id`, `megabrain_aws_secret_access_key`,
`megabrain_aws_region` (ex.: `us-east-1`).

> A AWS recomenda migrar, no futuro, para o AWS MCP Server gerenciado
> (`https://aws-mcp.us-east-1.api.aws/mcp` via `mcp-proxy-for-aws`). Hoje ele expõe
> `run_script` (Python arbitrário) sem anotação de leitura, então não cabe no modelo
> somente leitura do megabrain sem aprovação a cada chamada. Reavaliar quando houver.

### Azure
```bash
az ad sp create-for-rbac --name megabrain-readonly --role Reader \
  --scopes /subscriptions/<SUBSCRIPTION_ID>
```
Chaves: `megabrain_azure_tenant_id`, `megabrain_azure_client_id`,
`megabrain_azure_client_secret`, `megabrain_azure_subscription_id`.

### Google Cloud
```bash
gcloud iam service-accounts create megabrain-readonly
for r in roles/viewer roles/logging.viewer roles/monitoring.viewer roles/mcp.toolUser; do
  gcloud projects add-iam-policy-binding <PROJECT_ID> \
    --member=serviceAccount:megabrain-readonly@<PROJECT_ID>.iam.gserviceaccount.com --role=$r
done
gcloud iam service-accounts keys create key.json \
  --iam-account=megabrain-readonly@<PROJECT_ID>.iam.gserviceaccount.com
```
As APIs dos produtos (container, compute, logging, monitoring) precisam estar
habilitadas no projeto. Chave: `megabrain_gcp_service_account_json` (o conteúdo do
`key.json`). Apague o `key.json` local depois.
