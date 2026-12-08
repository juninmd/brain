# Checklist: app novo no app-charts

- [ ] `argocd/<app>-app.yaml` + entrada em `argocd/kustomization.yaml` (app-of-apps)
- [ ] Pasta `<app>/` com `kustomization.yaml`, `deployment.yaml`, `service.yaml`
- [ ] `resources.requests` e `resources.limits` em todo container (obrigatório)
- [ ] Sem `securityContext` customizado (regra do repositório)
- [ ] HTTPS pelo `wildcard-tls` no Ingress `<app>.antonio-code.duckdns.org`
- [ ] Segredos: chaves `<app>_<ENV_KEY>` no `sops-master-secret` + `ExternalSecret` usando o
      `ClusterSecretStore` `sops-age-store`
- [ ] Banco: Postgres compartilhado em `postgres.databases`, um job PostSync cria role e DB
- [ ] CronJobs seguem as regras de CronJob do AGENTS.md (concurrencyPolicy, histórico, limites)
- [ ] Imagem em `ghcr.io/juninmd/<app>` com pull secret global
- [ ] Workflows do repo do app usam `juninmd/base-actions/...@main`
