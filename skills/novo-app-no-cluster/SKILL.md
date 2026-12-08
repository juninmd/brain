---
name: novo-app-no-cluster
description: Use quando pedirem para planejar ou revisar o deploy de um app novo no cluster K3s (manifests no juninmd/app-charts, ArgoCD, segredos via SOPS e ExternalSecret).
---

# Planejar um app novo no cluster

1. Leia a checklist em `references/checklist.md` (use `load_skill_resource`).
2. Consulte o `AGENTS.md` do `juninmd/app-charts` (github_agent ou a base de conhecimento) para
   confirmar as regras atuais. A checklist pode estar desatualizada; o repositório vale mais.
3. Monte o plano: os arquivos que o PR vai criar, as chaves de segredo no padrão
   `<app>_<ENV_KEY>` e o que o Antonio precisa fazer à mão (adicionar segredos e rodar o sync).
4. Se o app usar IA, ele usa o LiteLLM do cluster com a própria virtual key e o modelo
   `cloud/auto`. Nunca use a master key.

Entregue só o plano e a lista de arquivos. Abrir o PR é uma ação de escrita e precisa de
aprovação.
