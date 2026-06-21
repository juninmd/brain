# megabrain — runtime Bun com kubectl + gh (tools do agente)
FROM oven/bun:1.3-debian

# Ferramentas de ops usadas pelos tools (kubectl, gh, git)
RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates curl gnupg git \
 && install -m 0755 -d /etc/apt/keyrings \
 && curl -fsSL https://pkgs.k8s.io/core:/stable:/v1.31/deb/Release.key \
      | gpg --dearmor -o /etc/apt/keyrings/kubernetes.gpg \
 && echo "deb [signed-by=/etc/apt/keyrings/kubernetes.gpg] https://pkgs.k8s.io/core:/stable:/v1.31/deb/ /" \
      > /etc/apt/sources.list.d/kubernetes.list \
 && curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg \
      -o /etc/apt/keyrings/githubcli.gpg \
 && echo "deb [signed-by=/etc/apt/keyrings/githubcli.gpg] https://cli.github.com/packages stable main" \
      > /etc/apt/sources.list.d/github-cli.list \
 && apt-get update && apt-get install -y --no-install-recommends kubectl gh \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json bun.lock* ./
RUN bun install --frozen-lockfile --production || bun install --production
COPY . .

# Roda como nao-root
USER bun
ENV NODE_ENV=production
CMD ["bun", "run", "src/index.ts"]
