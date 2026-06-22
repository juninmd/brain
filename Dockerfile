# megabrain — runtime Bun com kubectl + gh (tools do agente)
FROM oven/bun:1.3-debian

# Ferramentas de ops usadas pelos tools (kubectl, gh, git, gitleaks)
# gh via apt (repo assina OK); kubectl via binario direto (o apt repo do k8s usa
# assinatura OpenPGP v3 que o Debian trixie rejeita por politica desde 2026-02-01).
RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates curl gnupg git \
 && install -m 0755 -d /etc/apt/keyrings \
 && curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg \
      -o /etc/apt/keyrings/githubcli.gpg \
 && echo "deb [signed-by=/etc/apt/keyrings/githubcli.gpg] https://cli.github.com/packages stable main" \
      > /etc/apt/sources.list.d/github-cli.list \
 && apt-get update && apt-get install -y --no-install-recommends gh \
 && KUBECTL_VER=v1.34.0 \
 && curl -fsSL "https://dl.k8s.io/release/${KUBECTL_VER}/bin/linux/amd64/kubectl" -o /usr/local/bin/kubectl \
 && chmod +x /usr/local/bin/kubectl \
 && GITLEAKS_VER=8.30.1 \
 && curl -fsSL "https://github.com/gitleaks/gitleaks/releases/download/v${GITLEAKS_VER}/gitleaks_${GITLEAKS_VER}_linux_x64.tar.gz" -o /tmp/gitleaks.tar.gz \
 && tar -xzf /tmp/gitleaks.tar.gz -C /usr/local/bin/ gitleaks \
 && chmod +x /usr/local/bin/gitleaks \
 && rm -f /tmp/gitleaks.tar.gz \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json bun.lock* ./
RUN bun install --frozen-lockfile --production || bun install --production
COPY . .

# Roda como nao-root
USER bun
ENV NODE_ENV=production
CMD ["bun", "run", "src/index.ts"]
