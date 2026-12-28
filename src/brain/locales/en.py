"""Inglês: textos do servidor. Quem guarda a regra é `tests/test_i18n.py`."""

TEXTS: dict[str, str] = {
    ("O modelo não respondeu. Mande a mensagem de novo."): (
        "The model didn't reply. Send the message again."
    ),
    (
        "A ferramenta {tool} rodou, mas o modelo não escreveu a resposta. Confira o resultado "
        "antes de pedir de novo."
    ): (
        "The {tool} tool ran, but the model didn't write a reply. Check the result before "
        "asking again."
    ),
    ("A ferramenta {tool} não concluiu a ação, e o modelo não escreveu a resposta."): (
        "The {tool} tool didn't complete the action, and the model didn't write a reply."
    ),
    "⛔ Kill switch ativo: o Brain está parado. Remova o arquivo KILL para religar.": (
        "⛔ Kill switch on: Brain is stopped. Remove the KILL file to turn it back on."
    ),
    "⛔ Limite diário de chamadas ao modelo atingido. Volto amanhã (UTC).": (
        "⛔ Daily limit of model calls reached. I'll be back tomorrow (UTC)."
    ),
    "⛔ Teto de gasto do dia (US$) atingido. Volto amanhã (UTC) ou ajuste o teto.": (
        "⛔ Today's spend cap (US$) reached. I'll be back tomorrow (UTC), or raise the cap."
    ),
    (
        "Você chegou ao seu limite de uso do Brain {period} ({used} de {cap} tokens). Fale com "
        "um admin para aumentar."
    ): (
        "You've reached your Brain usage limit {period} ({used} of {cap} tokens). Ask an "
        "admin to raise it."
    ),
    (
        "O agente {agent} chegou ao limite de hoje ({used} de {cap} tokens). Tente amanhã ou "
        "peça a um admin para aumentar."
    ): (
        "The agent {agent} has reached today's limit ({used} of {cap} tokens). Try tomorrow "
        "or ask an admin to raise it."
    ),
    "de hoje": "for today",
    "do mês": "for this month",
    "Pedido bloqueado pelo hook {name}: {message}": "Request blocked by the {name} hook: {message}",
    # Telegram
    "(sem resposta)": "(no answer)",
    "⚠️ O modelo falhou e não terminei de responder. Tente de novo daqui a alguns minutos.": (
        "⚠️ The model failed and I didn't finish answering. Try again in a few minutes."
    ),
    "Só leio texto, foto, PDF e arquivo de texto.": (
        "I only read text, photos, PDFs and text files."
    ),
    "O limite é de 7 MB por mensagem, somando os arquivos.": (
        "The limit is 7 MB per message, adding up the files."
    ),
    "Não consegui baixar o arquivo do Telegram. Mande de novo.": (
        "I couldn't download the file from Telegram. Send it again."
    ),
    "foto": "photo",
    "Aprovação necessária": "Approval needed",
    "Aprovar": "Approve",
    "Negar": "Deny",
    " (pedido de antes do reinício)": " (requested before the restart)",
    "⛔ Kill switch ligado. Apague o arquivo KILL no volume para religar.": (
        "⛔ Kill switch on. Delete the KILL file in the volume to turn Brain back on."
    ),
    "🆕 Nova conversa iniciada.": "🆕 New conversation started.",
    "Use /lang pt, /lang en ou /lang es.": "Use /lang pt, /lang en or /lang es.",
    "🌐 Avisos e botões agora em português.": "🌐 Notices and buttons are now in English.",
    "LIGADO ⛔": "ON ⛔",
    "desligado": "off",
    "Integrações": "Integrations",
    "nenhuma": "none",
    "Chamadas LLM hoje": "LLM calls today",
    "Esse pedido de aprovação já expirou ou foi respondido.": (
        "That approval request has expired or was already answered."
    ),
    "✅ Aprovado": "✅ Approved",
    "🚫 Negado": "🚫 Denied",
    # Acesso
    "autenticação GitHub necessária": "GitHub authentication required",
    "disponível só para admin": "available to admins only",
    "sessões de outro usuário não são acessíveis": "another user's sessions can't be accessed",
    "pedido grande demais": "request too large",
    "user_id precisa ser o seu login": "user_id must be your login",
    "só admin": "admins only",
    "sem acesso": "no access",
    "login desconhecido": "unknown login",
    "cabeçalho X-Brain-Request ausente": "missing X-Brain-Request header",
    "origem não permitida": "origin not allowed",
    # Agentes
    "versão não encontrada": "version not found",
    "nada removido com esse nome": "nothing removed with that name",
    "agente não encontrado": "agent not found",
    "integrações que não existem: {} (disponíveis: {})": (
        "integrations that don't exist: {} (available: {})"
    ),
    "skills que não existem: {} (disponíveis: {})": "skills that don't exist: {} (available: {})",
    "{} precisa ser uma lista": "{} must be a list",
    "no máximo {} {}": "at most {} {}",
    "{}: item inválido": "{}: invalid item",
    "{}: nome grande demais": "{}: name too long",
    "nome precisa começar com letra e ter só a-z, 0-9 e _ (2 a 31 caracteres)": (
        "the name must start with a letter and have only a-z, 0-9 and _ (2 to 31 characters)"
    ),
    "descreva quando usar o agente (10 caracteres ou mais)": (
        "describe when to use the agent (10 characters or more)"
    ),
    "descrição maior que {} caracteres": "description longer than {} characters",
    "escreva as instruções do agente (20 caracteres ou mais)": (
        "write the agent's instructions (20 characters or more)"
    ),
    "instruções maiores que {} caracteres": "instructions longer than {} characters",
    "as instruções não podem conter a marca de fim do bloco": (
        "the instructions can't contain the end-of-block mark"
    ),
    "nome de modelo inválido (ex.: cloud/auto)": "invalid model name (e.g. cloud/auto)",
    "use 0 (nunca resumir) ou 20.000 tokens ou mais": (
        "use 0 (never summarize) or 20,000 tokens or more"
    ),
    "o texto parece conter um segredo (token, senha ou chave); remova": (
        "the text seems to contain a secret (token, password or key); remove it"
    ),
    "enabled precisa ser true ou false": "enabled must be true or false",
    "já existe um agente chamado {}": "there is already an agent called {}",
    "nome de agente inválido": "invalid agent name",
    "teto de agente inválido": "invalid agent cap",
    # Anexos
    "o PDF está protegido por senha ou danificado": "the PDF is password-protected or damaged",
    "o PDF não tem texto, parece digitalizado; mande as páginas como imagem": (
        "the PDF has no text and looks scanned; send the pages as images"
    ),
    "o PDF demorou demais para abrir": "the PDF took too long to open",
    "o texto não está em UTF-8": "the text is not in UTF-8",
    # Credenciais
    "servidor não aceita credencial por usuário": "this server doesn't accept per-user credentials",
    "você ainda não conectou este servidor": "you haven't connected this server yet",
    "nenhuma credencial sua para este servidor": "you have no credential for this server",
    "endpoint OAuth precisa ser https: {}://{}": "the OAuth endpoint must be https: {}://{}",
    "MCP_SECRETS_KEY não configurada: não dá para guardar credenciais": (
        "MCP_SECRETS_KEY is not set: credentials can't be stored"
    ),
    "o servidor não aceita registro dinâmico: configure client_id/secret no GitOps": (
        "the server doesn't accept dynamic registration: set client_id/secret in GitOps"
    ),
    "registro dinâmico recusado ({})": "dynamic registration refused ({})",
    "este servidor não aceita token pessoal": "this server doesn't accept personal tokens",
    "token inválido": "invalid token",
    "este servidor não aceita OAuth": "this server doesn't accept OAuth",
    (
        "OAuth indisponível: este provedor não tem registro dinâmico e o admin ainda não "
        "definiu {}. Use um token pessoal."
    ): (
        "OAuth unavailable: this provider has no dynamic registration and the admin hasn't "
        "set {} yet. Use a personal token."
    ),
    "autorização expirada ou inválida; comece de novo": (
        "authorization expired or invalid; start again"
    ),
    "esta autorização foi iniciada por outro usuário": (
        "this authorization was started by another user"
    ),
    "o servidor não anuncia OAuth (sem protected resource metadata)": (
        "the server doesn't advertise OAuth (no protected resource metadata)"
    ),
    "metadados do servidor de autorização não encontrados": (
        "authorization server metadata not found"
    ),
    "o servidor de autorização não suporta PKCE S256": (
        "the authorization server doesn't support PKCE S256"
    ),
    "{}: sem credencial para este usuário": "{}: no credential for this user",
    # Avaliações
    "{} parece ter um segredo; tire antes de salvar": (
        "{} seems to contain a secret; remove it before saving"
    ),
    "diga ao menos uma coisa para conferir na resposta": (
        "give at least one thing to check in the answer"
    ),
    "nome: minúsculas, números, - ou _ (2 a 41)": (
        "name: lowercase letters, numbers, - or _ (2 to 41)"
    ),
    "essa avaliação já está rodando": "that eval is already running",
    "espere a avaliação terminar": "wait for the eval to finish",
    "avaliação não encontrada": "eval not found",
    "resposta não encontrada nesta conversa": "answer not found in this conversation",
    "voto não encontrado": "vote not found",
    "já existe uma avaliação chamada {}": "there is already an eval called {}",
    # Hooks
    "{}: '{}' inválido (use letras, números, _, -, . e *)": (
        "{}: '{}' is invalid (use letters, numbers, _, -, . and *)"
    ),
    "nome: comece com letra; use a-z, 0-9, _ e - (2 a 41)": (
        "name: start with a letter; use a-z, 0-9, _ and - (2 to 41)"
    ),
    "momento inválido": "invalid point in the conversation",
    "a ação '{}' não existe para esse momento": "the action '{}' doesn't exist at this point",
    "mensagem maior que {} caracteres": "message longer than {} characters",
    "diga o motivo do bloqueio (aparece para quem pediu)": (
        "give the reason for blocking (shown to the person who asked)"
    ),
    "trecho maior que {} caracteres": "text longer than {} characters",
    "mensagem do usuário não tem agente nem ferramenta: deixe vazio": (
        "a user message has no agent or tool: leave them empty"
    ),
    "diga o trecho da mensagem que dispara o hook": (
        "give the text in the message that triggers the hook"
    ),
    "escolha ao menos um agente, ferramenta ou trecho (senão vale para tudo)": (
        "pick at least one agent, tool or text (otherwise it applies to everything)"
    ),
    "já existe um hook chamado {}": "there is already a hook called {}",
    "hook não encontrado": "hook not found",
    # Conhecimento e memória
    "extensão pgvector ausente no banco": "the pgvector extension is missing from the database",
    "configure GITHUB_TOKEN e KNOWLEDGE_REPOS": "set GITHUB_TOKEN and KNOWLEDGE_REPOS",
    "memória não encontrada": "memory not found",
    "memória não salva": "memory not saved",
    (
        "extensão pgvector ausente no banco da memória (rode CREATE EXTENSION vector como "
        "superusuário)"
    ): (
        "the pgvector extension is missing from the memory database (run CREATE EXTENSION "
        "vector as superuser)"
    ),
    # Servidores MCP e marketplace
    "{} inválido: {}": "{} is invalid: {}",
    "{}: token para auth={} não configurado": "{}: token for auth={} is not set",
    "{}: sem sessão web para este usuário": "{}: no web session for this user",
    "{}: variável não configurada: {}": "{}: variable not set: {}",
    "{}: segredo não configurado": "{}: secret not set",
    "use uma URL https:// completa": "use a full https:// URL",
    "não coloque credenciais na URL; use o campo de segredo": (
        "don't put credentials in the URL; use the secret field"
    ),
    "URL não pode ter fragmento (#)": "the URL can't have a fragment (#)",
    "host não permitido: {}": "host not allowed: {}",
    "IP privado/loopback não permitido; use o DNS do Service": (
        "private/loopback IP not allowed; use the Service DNS"
    ),
    "http:// só dentro do cluster (*.svc.cluster.local); fora, use https": (
        "http:// only inside the cluster (*.svc.cluster.local); outside it, use https"
    ),
    "porta inválida": "invalid port",
    "esquema inválido (ex.: Bearer, Token)": "invalid scheme (e.g. Bearer, Token)",
    "use snake_case: letras minúsculas, números e _ (2 a 31)": (
        "use snake_case: lowercase letters, numbers and _ (2 to 31)"
    ),
    "nome reservado: {}": "reserved name: {}",
    "informe o que o servidor sabe fazer": "say what the server can do",
    "nome de cabeçalho inválido": "invalid header name",
    "MCP_SECRETS_KEY não configurada: não dá para guardar segredos": (
        "MCP_SECRETS_KEY is not set: secrets can't be stored"
    ),
    "já existe um servidor chamado {}": "there is already a server called {}",
    "servidor {} não encontrado": "server {} not found",
    "a URL vem do plugin {}; atualize o plugin": (
        "the URL comes from the {} plugin; update the plugin"
    ),
    "informe o segredo (token ou chave de API)": "enter the secret (token or API key)",
    "offered: informe true ou false": "offered: must be true or false",
    "já está ligado com a credencial do servidor (GitOps)": (
        "already on with the server's credential (GitOps)"
    ),
    "servidor gerenciado pelo GitOps (config/mcp_servers.yaml)": (
        "server managed by GitOps (config/mcp_servers.yaml)"
    ),
    "não dá para renomear; remova e cadastre de novo": (
        "it can't be renamed; remove it and add it again"
    ),
    "faz parte do plugin {}; remova em Plugins": (
        "it belongs to the {} plugin; remove it in Plugins"
    ),
    "servidor não encontrado": "server not found",
    "informe o segredo para testar": "enter the secret to test",
    "segredo salvo não decifra: informe de novo": (
        "the saved secret can't be decrypted: enter it again"
    ),
    "sem resposta em {}s": "no answer in {}s",
    "registro desligado": "registry turned off",
    "registro indisponível: {}": "registry unavailable: {}",
    "falta o /mcp no projeto": "the project has no /mcp yet",
    "precisa de deploy no cluster": "needs a deploy in the cluster",
    "sem endpoint remoto": "no remote endpoint",
    "a URL tem variáveis para preencher": "the URL has variables to fill in",
    "exige cabeçalhos fixos que a tela não envia": (
        "requires fixed headers this screen doesn't send"
    ),
    "só SSE (legado); a tela aceita Streamable HTTP": (
        "SSE only (legacy); this screen accepts Streamable HTTP"
    ),
    "servidor local (stdio): rode no cluster como HTTP e cadastre a URL": (
        "local server (stdio): run it in the cluster over HTTP and add the URL"
    ),
    # Plataforma, guardrails e uso
    "parece conter um segredo (token, chave ou senha); tire do texto": (
        "it seems to contain a secret (token, key or password); take it out of the text"
    ),
    "fuso inválido (ex.: America/Sao_Paulo)": "invalid time zone (e.g. America/Sao_Paulo)",
    "repositório inválido: {} (use dono/nome)": "invalid repository: {} (use owner/name)",
    "cada termo precisa ter de 2 a 80 caracteres": "each term must have 2 to 80 characters",
    "um termo parece segredo; não guarde segredos aqui": (
        "one term looks like a secret; don't store secrets here"
    ),
    "mês inválido (use AAAA-MM)": "invalid month (use YYYY-MM)",
    "sem chave do LiteLLM": "no LiteLLM key",
    "LiteLLM respondeu {}": "LiteLLM answered {}",
    "LiteLLM fora do ar": "LiteLLM is down",
    "banco de configuração fora do ar": "the settings database is down",
    # Plugins: origem
    "origem {} não suportada": "source {} not supported",
    "use um repositório do GitHub no formato dono/repositorio": (
        "use a GitHub repository in the owner/repository format"
    ),
    "branch, tag ou commit inválido": "invalid branch, tag or commit",
    "só plugins hospedados no GitHub": "only plugins hosted on GitHub",
    "use dono/repositorio ou o link do GitHub": "use owner/repository or the GitHub link",
    "entrada sem source": "entry without source",
    "o GitHub respondeu HTTP {}": "GitHub answered HTTP {}",
    "{} não tem um marketplace.json (ou o token não tem acesso)": (
        "{} has no marketplace.json (or the token has no access)"
    ),
    "repositório grande demais": "repository too large",
    "não consegui ler o pacote baixado do GitHub": (
        "couldn't read the package downloaded from GitHub"
    ),
    "o GitHub não devolveu um commit válido": "GitHub didn't return a valid commit",
    "commit inválido": "invalid commit",
    "a pasta {} não existe em {}": "the folder {} doesn't exist in {}",
    "GitHub indisponível: {}": "GitHub unavailable: {}",
    "não achei {} no GitHub (ou o token não tem acesso)": (
        "couldn't find {} on GitHub (or the token has no access)"
    ),
    "{} sem a lista plugins": "{} has no plugins list",
    "{} não está mais em {}": "{} is no longer in {}",
    "não achei o commit {} em {}": "couldn't find commit {} in {}",
    "plugin grande demais; aponte para a pasta dele": "plugin too large; point to its folder",
    "{} não é um JSON válido": "{} is not valid JSON",
    "download grande demais": "download too large",
    "o plugin não tem nada que o Brain possa usar": "the plugin has nothing Brain can use",
    "já existe um plugin {} de {}; remova antes de trocar": (
        "there is already a plugin {} from {}; remove it before switching"
    ),
    "não consegui gravar o plugin": "couldn't save the plugin",
    "um servidor com o mesmo nome acabou de ser criado; revise": (
        "a server with the same name was just created; review again"
    ),
    "plugin não encontrado": "plugin not found",
    "o plugin mudou desde a revisão; revise de novo": (
        "the plugin changed since the review; review it again"
    ),
    # Plugins: leitura do pacote
    "não achei um plugin nessa pasta (falta plugin.json)": (
        "no plugin found in that folder (plugin.json is missing)"
    ),
    "caminho inválido no plugin": "invalid path in the plugin",
    "caminho sai da pasta do plugin": "the path leaves the plugin folder",
    "plugin.json: name inválido (a-z, 0-9, hífen e ponto; até 64)": (
        "plugin.json: invalid name (a-z, 0-9, hyphen and dot; up to 64)"
    ),
    "plugin.json: keywords precisa ser uma lista de textos": (
        "plugin.json: keywords must be a list of strings"
    ),
    "plugin.json: author aceita só name, email e url": (
        "plugin.json: author accepts only name, email and url"
    ),
    "plugin.json: extensions precisa ser um objeto": "plugin.json: extensions must be an object",
    "{} não é texto UTF-8": "{} is not UTF-8 text",
    "{} sem frontmatter": "{} has no frontmatter",
    "frontmatter do {} inválido": "invalid frontmatter in {}",
    "skill sem descrição": "skill without a description",
    "skill sem instruções": "skill without instructions",
    "SKILL.md maior que {} caracteres": "SKILL.md longer than {} characters",
    "nome de skill inválido": "invalid skill name",
    "nome da skill com o prefixo do plugin passa de 64 caracteres": (
        "the skill name with the plugin prefix is over 64 characters"
    ),
    "nome de subagente inválido": "invalid subagent name",
    "nome do subagente com o prefixo do plugin passa de 64 caracteres": (
        "the subagent name with the plugin prefix is over 64 characters"
    ),
    "o pacote marca este agente para uso direto, não como subagente": (
        "the package marks this agent for direct use, not as a subagent"
    ),
    "subagente sem descrição": "subagent without a description",
    "subagente sem instruções": "subagent without instructions",
    "configuração MCP precisa ser um objeto": "the MCP configuration must be an object",
    "mcpServers precisa ser um objeto": "mcpServers must be an object",
    "headers precisa ser um objeto": "headers must be an object",
    "exige cabeçalhos fixos que o Brain não envia": "requires fixed headers Brain doesn't send",
    "extensions precisa ser um objeto": "extensions must be an object",
    "{} aceita só clusterUrl e auth": "{} accepts only clusterUrl and auth",
    "clusterUrl precisa ser um serviço do cluster (*.svc.cluster.local)": (
        "clusterUrl must be a cluster service (*.svc.cluster.local)"
    ),
    "auth da extensão só aceita github_identity": (
        "the extension's auth accepts only github_identity"
    ),
    "configuração inválida": "invalid configuration",
    "só SSE (legado); o Brain usa Streamable HTTP": "SSE only (legacy); Brain uses Streamable HTTP",
    "sem URL": "no URL",
    "plugin sem nome válido": "plugin without a valid name",
    "plugin.json: {} precisa ser texto": "plugin.json: {} must be text",
    "plugin.json precisa ser um objeto": "plugin.json must be an object",
    "{} precisa ser um objeto": "{} must be an object",
    "o ADK recusou a skill: {}": "ADK rejected the skill: {}",
    "type não suportado": "type not supported",
    "campos fora do padrão Agent Plugins": "fields outside the Agent Plugins standard",
    "mcp.json aceita só $schema e mcpServers": "mcp.json accepts only $schema and mcpServers",
    "versão do mcp.json diferente da do plugin.json": (
        "the mcp.json version differs from plugin.json"
    ),
    "não é um TOML válido": "not valid TOML",
    "limite de {} subagentes por plugin": "limit of {} subagents per plugin",
    "limite de {} skills por plugin": "limit of {} skills per plugin",
    "limite de {} servidores por plugin": "limit of {} servers per plugin",
    "nome repetido no plugin": "duplicate name in the plugin",
    "aponte para a pasta dos subagentes": "point to the subagents folder",
    "arquivo não encontrado ou formato não suportado": "file not found or format not supported",
    "nenhum subagente nesse caminho": "no subagent at that path",
    "scripts de skill nunca rodam": "skill scripts never run",
    "binário ou acima do limite": "binary or over the limit",
    "extensão de um cliente; daqui o Brain só usa os subagentes": (
        "client extension; Brain only uses its subagents"
    ),
    "comandos de barra não existem no Brain; só skills": (
        "slash commands don't exist in Brain; only skills"
    ),
    "servidores de linguagem não se aplicam aqui": "language servers don't apply here",
    "estilos de saída não se aplicam aqui": "output styles don't apply here",
    "workflows executam código": "workflows run code",
    "executáveis não rodam no Brain": "executables don't run in Brain",
    # Rotinas e conversas
    "horário inválido (use HH:MM)": "invalid time (use HH:MM)",
    "escolha ao menos um dia (0 = segunda ... 6 = domingo)": (
        "pick at least one day (0 = Monday ... 6 = Sunday)"
    ),
    "dê um nome à rotina": "give the routine a name",
    "escreva a pergunta da rotina": "write the routine's question",
    "rotina não encontrada": "routine not found",
    "rotinas desligadas nesta instalação": "routines are off in this installation",
    "limite de {} rotinas": "limit of {} routines",
    "já está rodando": "already running",
    "quem criou a rotina não é mais admin": "whoever created the routine is no longer an admin",
    "o nome precisa ter de 1 a {} caracteres": "the name must have 1 to {} characters",
    "conversa não encontrada": "conversation not found",
    "espere a resposta em andamento terminar": "wait for the current answer to finish",
    "mensagem não encontrada nesta conversa": "message not found in this conversation",
    "a conversa está sendo atualizada, tente de novo": (
        "the conversation is being updated, try again"
    ),
    "só admin vê a conversa de outra pessoa": "only an admin can see someone else's conversation",
    "pessoa não encontrada": "person not found",
    # Skills
    "name precisa ser kebab-case (a-z, 0-9 e hífens)": (
        "name must be kebab-case (a-z, 0-9 and hyphens)"
    ),
    (
        "campos não permitidos em skills da tela: {} (skills não ganham ferramentas nem permissões)"
    ): "fields not allowed in skills created here: {} (skills get no tools or permissions)",
    "a skill precisa de instruções depois do frontmatter": (
        "the skill needs instructions after the frontmatter"
    ),
    "SKILL.md inválido: {}": "invalid SKILL.md: {}",
    "já existe uma skill do GitOps com esse nome; mude pelo repositório": (
        "there is already a GitOps skill with that name; change it in the repository"
    ),
    "já existe uma skill do plugin {} com esse nome": (
        "there is already a skill from the {} plugin with that name"
    ),
    "a skill {} já existe": "the skill {} already exists",
    "skills do GitOps só saem pelo repositório (dá para desabilitar)": (
        "GitOps skills can only be removed in the repository (you can turn them off)"
    ),
    "vem do plugin {}; desligue aqui ou remova o plugin": (
        "comes from the {} plugin; turn it off here or remove the plugin"
    ),
    "não dá para renomear uma skill; crie outra": "a skill can't be renamed; create another",
    "name não bate com o cadastro": "name doesn't match the saved one",
    "skill não encontrada": "skill not found",
    # Integrações e marketplace (config/*.yaml)
    (
        "GitHub: repositórios, código, issues, pull requests, Actions/CI e alertas de "
        "segurança. Use para qualquer pergunta sobre os projetos e o código."
    ): (
        "GitHub: repositories, code, issues, pull requests, Actions/CI and security alerts. "
        "Use for any question about the projects and the code."
    ),
    (
        "Cluster Kubernetes onde o Brain roda (somente leitura): pods, deployments, eventos, "
        "logs, namespaces, nós e consumo. Secrets são negados."
    ): (
        "Kubernetes cluster where Brain runs (read-only): pods, deployments, events, logs, "
        "namespaces, nodes and usage. Secrets are denied."
    ),
    (
        "AWS (somente leitura): EC2, EKS, ECS, Lambda, S3, RDS, IAM, CloudWatch "
        "métricas/logs/alarmes, Cost Explorer e qualquer API de leitura da AWS."
    ): (
        "AWS (read-only): EC2, EKS, ECS, Lambda, S3, RDS, IAM, CloudWatch "
        "metrics/logs/alarms, Cost Explorer and any AWS read API."
    ),
    (
        "Azure (somente leitura): assinaturas, resource groups, AKS, Storage, Azure Monitor "
        "(métricas, logs, activity log) e Resource Health."
    ): (
        "Azure (read-only): subscriptions, resource groups, AKS, Storage, Azure Monitor "
        "(metrics, logs, activity log) and Resource Health."
    ),
    "Google Cloud GKE (somente leitura): clusters, node pools, versões e operações do GKE.": (
        "Google Cloud GKE (read-only): GKE clusters, node pools, versions and operations."
    ),
    "Google Cloud Compute Engine (somente leitura): VMs, discos, redes, firewalls e zonas.": (
        "Google Cloud Compute Engine (read-only): VMs, disks, networks, firewalls and zones."
    ),
    (
        "Google Cloud Logging (somente leitura): consulta de logs de qualquer serviço do projeto."
    ): "Google Cloud Logging (read-only): query logs from any service in the project.",
    (
        "Google Cloud Monitoring (somente leitura): métricas, alertas, uptime checks e incidentes."
    ): "Google Cloud Monitoring (read-only): metrics, alerts, uptime checks and incidents.",
    (
        "Grafana (oficial, somente leitura): dashboards, consultas PromQL no Prometheus, LogQL "
        "no Loki, traces no Tempo, alertas, incidentes e on-call do Grafana."
    ): (
        "Grafana (official, read-only): dashboards, PromQL queries on Prometheus, LogQL on "
        "Loki, traces on Tempo, alerts, incidents and Grafana on-call."
    ),
    (
        "Argo CD do cluster (somente leitura): Applications, status de sync e saúde, drift, "
        "árvore de recursos, eventos e logs dos workloads gerenciados."
    ): (
        "The cluster's Argo CD (read-only): Applications, sync and health status, drift, "
        "resource tree, events and logs of the managed workloads."
    ),
    (
        "Datadog (oficial, somente leitura): métricas, logs, traces/APM, monitores, "
        "incidentes, dashboards, hosts e serviços."
    ): (
        "Datadog (official, read-only): metrics, logs, traces/APM, monitors, incidents, "
        "dashboards, hosts and services."
    ),
    (
        "Sentry (oficial, somente leitura): issues, erros, stack traces, eventos, traces, "
        "releases e alertas dos projetos."
    ): (
        "Sentry (official, read-only): project issues, errors, stack traces, events, traces, "
        "releases and alerts."
    ),
    (
        "PagerDuty (oficial, somente leitura): incidentes, quem está de plantão, escalas, "
        "serviços, políticas de escalonamento e métricas de incidentes."
    ): (
        "PagerDuty (official, read-only): incidents, who is on call, schedules, services, "
        "escalation policies and incident metrics."
    ),
    (
        "Azion Observe (oficial): métricas, eventos e logs da edge da Azion (somente as tools "
        "de leitura)."
    ): (
        "Azion Observe (official): metrics, events and logs from the Azion edge (read tools only)."
    ),
    (
        "GitLab (oficial, somente leitura): projetos, merge requests, issues, pipelines CI, "
        "repositório, wikis e alertas de segurança."
    ): (
        "GitLab (official, read-only): projects, merge requests, issues, CI pipelines, "
        "repository, wikis and security alerts."
    ),
    (
        "Atlassian (oficial, somente leitura): páginas e espaços do Confluence, issues e "
        "projetos do Jira, e busca no Rovo."
    ): (
        "Atlassian (official, read-only): Confluence pages and spaces, Jira issues and "
        "projects, and Rovo search."
    ),
    "Documentação oficial da Azion: produtos, API, CLI, Terraform e exemplos de código.": (
        "Azion's official documentation: products, API, CLI, Terraform and code examples."
    ),
    "Documentação e exemplos atualizados de bibliotecas e frameworks, por versão.": (
        "Up-to-date documentation and examples for libraries and frameworks, by version."
    ),
    "opcional: chave da Context7 para limites maiores": "optional: Context7 key for higher limits",
    "Grafana (oficial)": "Grafana (official)",
    "Dashboards, PromQL (Prometheus), LogQL (Loki), traces, alertas e on-call do Grafana.": (
        "Grafana dashboards, PromQL (Prometheus), LogQL (Loki), traces, alerts and on-call."
    ),
    "liga com o token de service account no Secret": (
        "turns on with the service account token in the Secret"
    ),
    (
        "Já incluso na imagem com --disable-write. Precisa de um Grafana (o seu ou o Grafana "
        "Cloud): crie uma service account Viewer e defina GRAFANA_URL e "
        "GRAFANA_SERVICE_ACCOUNT_TOKEN."
    ): (
        "Already in the image with --disable-write. It needs a Grafana (yours or Grafana "
        "Cloud): create a Viewer service account and set GRAFANA_URL and "
        "GRAFANA_SERVICE_ACCOUNT_TOKEN."
    ),
    "Status de sync, saúde, drift, árvore de recursos e eventos das Applications.": (
        "Sync status, health, drift, resource tree and events of the Applications."
    ),
    "liga com o token da conta brain no Secret": (
        "turns on with the brain account token in the Secret"
    ),
    (
        "Já incluso na imagem com MCP_READ_ONLY=true e lista explícita de tools de leitura. A "
        "conta `brain` (role portal-ro, só get) precisa existir no Argo CD; gere o token "
        "com `argocd account generate-token --account brain` e defina ARGOCD_API_TOKEN."
    ): (
        "Already in the image with MCP_READ_ONLY=true and an explicit list of read tools. "
        "The `brain` account (role portal-ro, get only) must exist in Argo CD; generate "
        "the token with `argocd account generate-token --account brain` and set "
        "ARGOCD_API_TOKEN."
    ),
    "Datadog (oficial)": "Datadog (official)",
    "Métricas, logs, APM, monitores, incidentes e dashboards do Datadog.": (
        "Datadog metrics, logs, APM, monitors, incidents and dashboards."
    ),
    "liga com API key + application key no Secret": (
        "turns on with API key + application key in the Secret"
    ),
    (
        "Já configurado. Use uma service account com papel só de leitura (mcp_read, sem "
        "mcp_write) e defina DATADOG_API_KEY e DATADOG_APP_KEY. Outro site (EU/US5): "
        "DATADOG_MCP_URL."
    ): (
        "Already configured. Use a service account with a read-only role (mcp_read, without "
        "mcp_write) and set DATADOG_API_KEY and DATADOG_APP_KEY. Another site (EU/US5): "
        "DATADOG_MCP_URL."
    ),
    "Sentry (oficial)": "Sentry (official)",
    "Issues, erros, stack traces, traces, releases e alertas do Sentry.": (
        "Sentry issues, errors, stack traces, traces, releases and alerts."
    ),
    "liga com o auth token no Secret": "turns on with the auth token in the Secret",
    (
        "Já incluso na imagem. Crie um User Auth Token com escopos de leitura (org:read, "
        "project:read, event:read) e defina SENTRY_AUTH_TOKEN."
    ): (
        "Already in the image. Create a User Auth Token with read scopes (org:read, "
        "project:read, event:read) and set SENTRY_AUTH_TOKEN."
    ),
    "PagerDuty (oficial)": "PagerDuty (official)",
    "Incidentes, plantão, escalas, serviços e métricas de incidentes.": (
        "Incidents, on-call, schedules, services and incident metrics."
    ),
    "liga com a API key no Secret": "turns on with the API key in the Secret",
    (
        "Já incluso na imagem, sem --enable-write-tools (só leitura). Crie uma User API key de "
        "um usuário com papel Observer/Read-only e defina PAGERDUTY_USER_API_KEY."
    ): (
        "Already in the image, without --enable-write-tools (read-only). Create a User API "
        "key for a user with the Observer/Read-only role and set PAGERDUTY_USER_API_KEY."
    ),
    "Azion (oficial)": "Azion (official)",
    "Documentação da Azion e observabilidade da edge (métricas, eventos e logs).": (
        "Azion documentation and edge observability (metrics, events and logs)."
    ),
    "liga com o personal token no Secret": "turns on with the personal token in the Secret",
    (
        "Já configurado (docs + observe; build/secure/storage ficam de fora porque alteram a "
        "conta). Crie um personal token de um usuário só leitura e defina AZION_TOKEN."
    ): (
        "Already configured (docs + observe; build/secure/storage are left out because they "
        "change the account). Create a personal token for a read-only user and set "
        "AZION_TOKEN."
    ),
    "GitLab (oficial)": "GitLab (official)",
    "Projetos, merge requests, issues, pipelines, repositório e wikis do GitLab.": (
        "GitLab projects, merge requests, issues, pipelines, repository and wikis."
    ),
    "liga com o token no Secret": "turns on with the token in the Secret",
    (
        "Já configurado (GitLab 19.5+). Crie um fine-grained personal access token com o "
        "recurso MCP (Execute) e leitura do que ele vai consultar, e defina GITLAB_TOKEN "
        "(outra instância: GITLAB_MCP_URL)."
    ): (
        "Already configured (GitLab 19.5+). Create a fine-grained personal access token with "
        "the MCP resource (Execute) and read access to what it will query, and set "
        "GITLAB_TOKEN (another instance: GITLAB_MCP_URL)."
    ),
    "Confluence e Jira (Atlassian, oficial)": "Confluence and Jira (Atlassian, official)",
    "Páginas do Confluence, issues do Jira e busca do Rovo.": (
        "Confluence pages, Jira issues and Rovo search."
    ),
    "liga com o API token no Secret": "turns on with the API token in the Secret",
    (
        "Já configurado. O admin precisa liberar o Rovo MCP com API token. Crie um API token "
        'com escopos só de leitura e defina ATLASSIAN_BASIC_AUTH com `echo -n "email:token" '
        "| base64`."
    ): (
        "Already configured. The admin must allow Rovo MCP with an API token. Create an API "
        "token with read-only scopes and set ATLASSIAN_BASIC_AUTH with `echo -n "
        '"email:token" | base64`.'
    ),
    "SearXNG (busca na web)": "SearXNG (web search)",
    "Busca na web pela sua instância SearXNG, sem API paga.": (
        "Web search through your SearXNG instance, with no paid API."
    ),
    (
        "Deploy ao lado do searxng com SEARXNG_URL apontando para o Service dele e transporte "
        "HTTP. Depois cadastre a URL do Service."
    ): (
        "Deploy it next to searxng with SEARXNG_URL pointing to its Service and HTTP "
        "transport. Then add the Service URL."
    ),
    "AWS (oficial)": "AWS (official)",
    "Qualquer API de leitura da AWS: EC2, EKS, S3, RDS, Lambda, IAM, CloudWatch, custos.": (
        "Any AWS read API: EC2, EKS, S3, RDS, Lambda, IAM, CloudWatch, costs."
    ),
    "liga com a credencial AWS no Secret": "turns on with the AWS credential in the Secret",
    (
        "Já incluso na imagem, com READ_OPERATIONS_ONLY=true. Crie um usuário IAM só com a "
        "policy ReadOnlyAccess e defina AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY e AWS_REGION "
        "no Secret do Brain."
    ): (
        "Already in the image, with READ_OPERATIONS_ONLY=true. Create an IAM user with only "
        "the ReadOnlyAccess policy and set AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY and "
        "AWS_REGION in Brain's Secret."
    ),
    "Microsoft Azure (oficial)": "Microsoft Azure (official)",
    (
        "Assinaturas, resource groups, AKS, Storage, Azure Monitor (métricas e logs) e "
        "Resource Health."
    ): (
        "Subscriptions, resource groups, AKS, Storage, Azure Monitor (metrics and logs) and "
        "Resource Health."
    ),
    "liga com a service principal no Secret": "turns on with the service principal in the Secret",
    (
        "Já incluso na imagem com --read-only. Crie uma service principal com o papel Reader "
        "(az ad sp create-for-rbac --role Reader) e grave tenant, client id, client secret e "
        "subscription id no Secret do Brain."
    ): (
        "Already in the image with --read-only. Create a service principal with the Reader "
        "role (az ad sp create-for-rbac --role Reader) and store tenant, client id, client "
        "secret and subscription id in Brain's Secret."
    ),
    "Google Cloud (oficial)": "Google Cloud (official)",
    (
        "Servidores MCP gerenciados do Google: GKE, Compute Engine, Cloud Logging e Cloud "
        "Monitoring."
    ): ("Google's managed MCP servers: GKE, Compute Engine, Cloud Logging and Cloud Monitoring."),
    "liga com a service account no Secret": "turns on with the service account in the Secret",
    (
        "Já configurado no Brain. Crie uma service account com roles/viewer, "
        "roles/logging.viewer, roles/monitoring.viewer e roles/mcp.toolUser, gere a chave JSON "
        "e defina GCP_SERVICE_ACCOUNT_JSON no Secret do Brain."
    ): (
        "Already configured in Brain. Create a service account with roles/viewer, "
        "roles/logging.viewer, roles/monitoring.viewer and roles/mcp.toolUser, generate the "
        "JSON key and set GCP_SERVICE_ACCOUNT_JSON in Brain's Secret."
    ),
    "Claude Code (oficial)": "Claude Code (official)",
    "Diretório mantido pela Anthropic, com plugins próprios e de parceiros.": (
        "Directory maintained by Anthropic, with its own and partner plugins."
    ),
    "Skills e servidores MCP da AWS para arquitetura, serverless e deploy.": (
        "AWS skills and MCP servers for architecture, serverless and deploy."
    ),
    "público": "public",
    "observabilidade": "observability",
    "oficial": "official",
    "somente leitura": "read-only",
    "incidentes": "incidents",
    "código": "code",
    "conhecimento": "knowledge",
    "busca": "search",
    "nuvem": "cloud",
    "documentação": "documentation",
    "outros": "others",
    "registro": "registry",
    # Skills do GitOps (skills/*/SKILL.md)
    (
        "Use quando pedirem um resumo dos PRs abertos, o que está esperando revisão ou merge, "
        "ou o que precisa de atenção nos seus repositórios."
    ): (
        "Use when asked for a summary of open PRs, what is waiting for review or merge, or "
        "what needs attention in your repositories."
    ),
    (
        "Use quando um app do cluster K3s estiver fora do ar, com pods reiniciando, em "
        "CrashLoopBackOff, com deploy travado ou quando perguntarem por que um deploy falhou."
    ): (
        "Use when an app in the K3s cluster is down, has pods restarting, is in "
        "CrashLoopBackOff, has a stuck deploy, or when asked why a deploy failed."
    ),
    # Plugins: hooks e servidores locais
    "Pedido bloqueado pelo plugin {name}: {message}": (
        "Request blocked by the {name} plugin: {message}"
    ),
    "este servidor não consegue isolar o código do plugin; nada roda": (
        "this server can't isolate the plugin's code, so none of it runs"
    ),
    "servidor local (stdio) só no padrão Agent Plugins (mcp.json)": (
        "local servers (stdio) only in the Agent Plugins standard (mcp.json)"
    ),
    "command precisa ser um programa só, sem espaços": (
        "command must be a single program, without spaces"
    ),
    "command precisa ser um nome de programa ou começar com ./": (
        "command must be a program name or start with ./"
    ),
    "command {} não existe no pacote": ("command {} doesn't exist in the package"),
    "{} precisa ser uma lista de textos (até {})": ("{} must be a list of strings (up to {})"),
    "cwd precisa ser texto": ("cwd must be text"),
    "cwd precisa ficar dentro do plugin": ("cwd must stay inside the plugin"),
    "env precisa ser um objeto de textos": ("env must be an object of strings"),
    "env não pode definir PLUGIN_ROOT nem PLUGIN_DATA": (
        "env can't set PLUGIN_ROOT or PLUGIN_DATA"
    ),
    "nome de servidor inválido": ("invalid server name"),
    "cada hook aceita só command, args e extensions": (
        "each hook accepts only command, args and extensions"
    ),
    "cada evento precisa de uma lista de comandos": ("each event needs a list of commands"),
    "hooks.json aceita só $schema e hooks": ("hooks.json accepts only $schema and hooks"),
    "hooks precisa ser um objeto": ("hooks must be an object"),
    "versão do hooks.json diferente da do plugin.json": (
        "the hooks.json version differs from plugin.json"
    ),
    "limite de {} hooks por plugin": ("limit of {} hooks per plugin"),
    "evento desconhecido": ("unknown event"),
    "hooks são do Agent Plugins 1.1; este pacote é 1.0": (
        "hooks belong to Agent Plugins 1.1; this package is 1.0"
    ),
    "pacote acima de {} MB; o código dele não roda": ("package over {} MB; its code doesn't run"),
    "campo fora do padrão Agent Plugins": ("field outside the Agent Plugins standard"),
    "hooks fora do padrão; o Brain roda só o hooks.json do Agent Plugins 1.1": (
        "non-standard hooks; Brain only runs the Agent Plugins 1.1 hooks.json"
    ),
}
