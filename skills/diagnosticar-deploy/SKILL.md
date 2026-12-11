---
name: diagnosticar-deploy
description: Use quando um app do cluster K3s estiver fora do ar, com pods reiniciando, em CrashLoopBackOff, com deploy travado ou quando perguntarem por que um deploy falhou.
---

# Diagnosticar um deploy com problema

Objetivo: achar a causa provável e dizer o que fazer, **sem mudar nada** no cluster.

1. **Sintoma atual** (cluster_agent): pods do namespace do app, status, restarts e idade.
   Diferencie o que está acontecendo agora do histórico.
2. **Eventos recentes** do namespace: `FailedScheduling`, `ImagePullBackOff`, `OOMKilled`,
   `Unhealthy` (probes), `FailedMount`.
3. **Logs** do container que falha (últimas ~100 linhas, e do container anterior se houver
   restart). Procure a primeira exceção, não a última.
4. **O que mudou** (github_agent): últimos commits e o último run de CI do repositório do app
   e do repositório GitOps da instalação (veja o contexto da instalação). Compare o horário com o início do problema.
5. **Conclua** em até 6 linhas:
   - causa provável (com a evidência: evento, linha de log ou commit);
   - impacto (o app está fora? parcial?);
   - correção sugerida (PR no repo do app, ajuste no app-charts, segredo faltando no SOPS...).

Regras:
- Somente leitura. Se a correção exigir uma ação (restart, rollback, scale), descreva e diga
  que precisa da aprovação de um admin.
- Segredos são inacessíveis por design: se o erro for de variável/segredo ausente, aponte o
  nome da chave esperada no ExternalSecret, nunca um valor.
