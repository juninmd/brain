# syntax=docker/dockerfile:1.7
# brain — Google ADK + LiteLLM + MCP

# UI web (React + A2UI), build estático servido pelo próprio Brain.
FROM node:24-trixie-slim AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund
COPY web ./
RUN npm run build

FROM python:3.13-slim-trixie AS build
# Sem UV_COMPILE_BYTECODE: os .pyc somavam ~134MB no venv. O Python compila em
# memória no import (a partida fica ~3,5s mais lenta; o startupProbe dá 180s).
ENV UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never UV_PROJECT_ENVIRONMENT=/app/.venv
RUN pip install --no-cache-dir uv==0.11.32
WORKDIR /app
COPY pyproject.toml uv.lock README.md ./
RUN --mount=type=cache,target=/root/.cache/uv uv sync --frozen --no-dev --no-install-project
COPY src ./src
# Tira a UI de admin do proxy do LiteLLM (~20MB de estáticos): o Brain só usa o SDK.
RUN --mount=type=cache,target=/root/.cache/uv uv sync --frozen --no-dev --no-editable \
    && rm -rf /app/.venv/lib/python3.13/site-packages/litellm/proxy/_experimental/out

# kubernetes-mcp-server (binário Go estático), conferido por sha256.
FROM debian:trixie-slim AS kmcp
ARG TARGETARCH
ARG KMCP_VERSION=v0.2.0
ARG KMCP_SHA256_amd64=cac9b4475bc94d2ba40041b9c1fc828459ad8bbc77c8b1d3804f4ed6a3ef2e61
ARG KMCP_SHA256_arm64=72b1c54c4781d291451daac7bde86b1aa3a1a6754563f4e0531e875c593f3705
ADD --chmod=755 https://github.com/containers/kubernetes-mcp-server/releases/download/${KMCP_VERSION}/kubernetes-mcp-server-linux-${TARGETARCH} /kubernetes-mcp-server
RUN set -eu; \
    case "${TARGETARCH}" in amd64) sum="${KMCP_SHA256_amd64}";; arm64) sum="${KMCP_SHA256_arm64}";; *) echo "arch sem checksum"; exit 1;; esac; \
    echo "${sum}  /kubernetes-mcp-server" | sha256sum -c -

# MCPs oficiais de nuvem (ver docs/cloud-mcp.md). Versões fixas; cada um no seu canto.
# AWS: awslabs.aws-api-mcp-server num venv isolado (tem dependências próprias de mcp/boto).
FROM python:3.13-slim-trixie AS awsmcp
ARG AWS_API_MCP_VERSION=1.6.2
RUN pip install --no-cache-dir uv==0.11.32 \
    && uv venv /opt/aws-mcp \
    && uv pip install --no-cache --python /opt/aws-mcp/bin/python "awslabs.aws-api-mcp-server==${AWS_API_MCP_VERSION}"

# Azure: binário autocontido do Azure MCP Server (pacote npm por plataforma; o npm
# confere o hash de integridade do registro).
FROM node:24-trixie-slim AS azmcp
ARG TARGETARCH
ARG AZURE_MCP_VERSION=3.0.2
WORKDIR /az
RUN set -eu; \
    case "${TARGETARCH}" in amd64) plat=linux-x64;; arm64) plat=linux-arm64;; *) echo "arch sem azmcp"; exit 1;; esac; \
    npm install --no-save --ignore-scripts --no-audit --no-fund "@azure/mcp-${plat}@${AZURE_MCP_VERSION}"; \
    cp -r "node_modules/@azure/mcp-${plat}/dist" /azmcp

# Grafana: binário Go estático oficial, conferido por sha256. Baixado com ADD
# (como o kubernetes-mcp-server), sem apt nem curl no estágio.
FROM debian:trixie-slim AS grafanamcp
ARG TARGETARCH
ARG GRAFANA_MCP_VERSION=2.6.0
ARG GRAFANA_MCP_SHA256_amd64=08c3bacc3e2ad38bc2f14400caac06b5dfe52d855f3420120bf35863e0cadda2
ARG GRAFANA_MCP_SHA256_arm64=dba7a1333e1dfbc74e8660cecbb2e1bd4121f15b56825e58dfe3f7d1430cd92a
ADD https://github.com/grafana/mcp-grafana/releases/download/v${GRAFANA_MCP_VERSION}/mcp-grafana_Linux_x86_64.tar.gz /tmp/g-amd64.tgz
ADD https://github.com/grafana/mcp-grafana/releases/download/v${GRAFANA_MCP_VERSION}/mcp-grafana_Linux_arm64.tar.gz /tmp/g-arm64.tgz
RUN set -eu; \
    case "${TARGETARCH}" in \
      amd64) sum="${GRAFANA_MCP_SHA256_amd64}";; \
      arm64) sum="${GRAFANA_MCP_SHA256_arm64}";; \
      *) echo "arch sem checksum"; exit 1;; \
    esac; \
    echo "${sum}  /tmp/g-${TARGETARCH}.tgz" | sha256sum -c -; \
    tar -xzf "/tmp/g-${TARGETARCH}.tgz" -C /usr/local/bin mcp-grafana

# PagerDuty: pacote Python oficial num venv isolado (como o da AWS).
FROM python:3.13-slim-trixie AS pdmcp
ARG PAGERDUTY_MCP_VERSION=1.1.0
RUN pip install --no-cache-dir uv==0.11.32 \
    && uv venv /opt/pagerduty-mcp \
    && uv pip install --no-cache --python /opt/pagerduty-mcp/bin/python "pagerduty-mcp==${PAGERDUTY_MCP_VERSION}"

# Node: ArgoCD e Sentry (pacotes oficiais, travados por package-lock em mcp/node).
FROM node:24-trixie-slim AS nodemcp
WORKDIR /opt/node-mcp
COPY mcp/node/package.json mcp/node/package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev --ignore-scripts --no-audit --no-fund

FROM python:3.13-slim-trixie AS runtime
RUN useradd --uid 10001 --create-home --shell /usr/sbin/nologin brain
WORKDIR /app
COPY --from=build /app/.venv /app/.venv
COPY --from=kmcp /kubernetes-mcp-server /usr/local/bin/kubernetes-mcp-server
COPY --from=awsmcp /opt/aws-mcp /opt/aws-mcp
COPY --from=azmcp /azmcp /opt/azmcp
COPY --from=grafanamcp /usr/local/bin/mcp-grafana /usr/local/bin/mcp-grafana
COPY --from=pdmcp /opt/pagerduty-mcp /opt/pagerduty-mcp
COPY --from=nodemcp /usr/local/bin/node /usr/local/bin/node
COPY --from=nodemcp /opt/node-mcp /opt/node-mcp
RUN ln -s /opt/aws-mcp/bin/awslabs.aws-api-mcp-server /usr/local/bin/aws-api-mcp-server \
    && ln -s /opt/azmcp/azmcp /usr/local/bin/azmcp \
    && ln -s /opt/pagerduty-mcp/bin/pagerduty-mcp /usr/local/bin/pagerduty-mcp \
    && ln -s /opt/node-mcp/node_modules/.bin/argocd-mcp /usr/local/bin/argocd-mcp \
    && ln -s /opt/node-mcp/node_modules/.bin/sentry-mcp /usr/local/bin/sentry-mcp
COPY config ./config
COPY skills ./skills
COPY --from=web /web/dist ./web/dist
RUN mkdir -p /app/data && chown brain:brain /app/data
ENV PATH="/app/.venv/bin:${PATH}" \
    PYTHONUNBUFFERED=1 \
    DOTNET_SYSTEM_GLOBALIZATION_INVARIANT=1 \
    MCP_SERVERS_FILE=/app/config/mcp_servers.yaml \
    MCP_CATALOG_FILE=/app/config/mcp_catalog.yaml \
    PLUGIN_MARKETPLACES_FILE=/app/config/plugin_marketplaces.yaml \
    KUBERNETES_MCP_CONFIG=/app/config/kubernetes-mcp.toml \
    AUDIT_DIR=/app/data/audit \
    KILL_FILE=/app/data/KILL \
    SESSION_DB_URL=sqlite+aiosqlite:////app/data/sessions.db \
    WEBUI_DIR=/app/web/dist \
    CUSTOM_MCP_FILE=/app/data/mcp_servers.custom.yaml \
    SKILLS_DIR=/app/skills \
    CUSTOM_SKILLS_DIR=/app/data/skills \
    PLUGIN_CODE_DIR=/app/data/plugins \
    USER_CREDENTIALS_FILE=/app/data/user_credentials.json
USER 10001
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s CMD python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8080/healthz').status==200 else 1)"
ENTRYPOINT ["brain"]
CMD ["serve", "--web"]
