"""Espanhol: textos do servidor. Quem guarda a regra é `tests/test_i18n.py`."""

TEXTS: dict[str, str] = {
    ("O modelo não respondeu. Mande a mensagem de novo."): (
        "El modelo no respondió. Envía el mensaje de nuevo."
    ),
    (
        "A ferramenta {tool} rodou, mas o modelo não escreveu a resposta. Confira o resultado "
        "antes de pedir de novo."
    ): (
        "La herramienta {tool} se ejecutó, pero el modelo no escribió la respuesta. Revisa el "
        "resultado antes de pedirlo de nuevo."
    ),
    ("A ferramenta {tool} não concluiu a ação, e o modelo não escreveu a resposta."): (
        "La herramienta {tool} no completó la acción y el modelo no escribió la respuesta."
    ),
    "⛔ Kill switch ativo: o Brain está parado. Remova o arquivo KILL para religar.": (
        "⛔ Kill switch activo: Brain está detenido. Elimina el archivo KILL para reactivarlo."
    ),
    "⛔ Limite diário de chamadas ao modelo atingido. Volto amanhã (UTC).": (
        "⛔ Se alcanzó el límite diario de llamadas al modelo. Vuelvo mañana (UTC)."
    ),
    "⛔ Teto de gasto do dia (US$) atingido. Volto amanhã (UTC) ou ajuste o teto.": (
        "⛔ Se alcanzó el tope de gasto del día (US$). Vuelvo mañana (UTC) o ajusta el tope."
    ),
    (
        "Você chegou ao seu limite de uso do Brain {period} ({used} de {cap} tokens). Fale com "
        "um admin para aumentar."
    ): (
        "Llegaste a tu límite de uso de Brain {period} ({used} de {cap} tokens). Pide a un "
        "admin que lo aumente."
    ),
    (
        "O agente {agent} chegou ao limite de hoje ({used} de {cap} tokens). Tente amanhã ou "
        "peça a um admin para aumentar."
    ): (
        "El agente {agent} llegó al límite de hoy ({used} de {cap} tokens). Prueba mañana o "
        "pide a un admin que lo aumente."
    ),
    "de hoje": "de hoy",
    "do mês": "del mes",
    "Pedido bloqueado pelo hook {name}: {message}": (
        "Pedido bloqueado por el hook {name}: {message}"
    ),
    # Telegram
    "(sem resposta)": "(sin respuesta)",
    "⚠️ O modelo falhou e não terminei de responder. Tente de novo daqui a alguns minutos.": (
        "⚠️ El modelo falló y no terminé de responder. Inténtalo de nuevo en unos minutos."
    ),
    "Só leio texto, foto, PDF e arquivo de texto.": (
        "Solo leo texto, fotos, PDF y archivos de texto."
    ),
    "O limite é de 7 MB por mensagem, somando os arquivos.": (
        "El límite es de 7 MB por mensaje, sumando los archivos."
    ),
    "Não consegui baixar o arquivo do Telegram. Mande de novo.": (
        "No pude descargar el archivo de Telegram. Envíalo de nuevo."
    ),
    "foto": "foto",
    "Aprovação necessária": "Aprobación necesaria",
    "Aprovar": "Aprobar",
    "Negar": "Denegar",
    " (pedido de antes do reinício)": " (pedido de antes del reinicio)",
    "⛔ Kill switch ligado. Apague o arquivo KILL no volume para religar.": (
        "⛔ Kill switch activado. Borra el archivo KILL en el volumen para reactivar Brain."
    ),
    "🆕 Nova conversa iniciada.": "🆕 Nueva conversación iniciada.",
    "Use /lang pt, /lang en ou /lang es.": "Usa /lang pt, /lang en o /lang es.",
    "🌐 Avisos e botões agora em português.": "🌐 Avisos y botones ahora en español.",
    "LIGADO ⛔": "ACTIVADO ⛔",
    "desligado": "desactivado",
    "Integrações": "Integraciones",
    "nenhuma": "ninguna",
    "Chamadas LLM hoje": "Llamadas LLM hoy",
    "Esse pedido de aprovação já expirou ou foi respondido.": (
        "Ese pedido de aprobación ya expiró o fue respondido."
    ),
    "✅ Aprovado": "✅ Aprobado",
    "🚫 Negado": "🚫 Denegado",
    # Acesso
    "autenticação GitHub necessária": "se requiere autenticación de GitHub",
    "disponível só para admin": "disponible solo para admin",
    "sessões de outro usuário não são acessíveis": "las sesiones de otro usuario no son accesibles",
    "pedido grande demais": "pedido demasiado grande",
    "user_id precisa ser o seu login": "user_id debe ser tu login",
    "só admin": "solo admin",
    "sem acesso": "sin acceso",
    "login desconhecido": "login desconocido",
    "cabeçalho X-Brain-Request ausente": "falta el encabezado X-Brain-Request",
    "origem não permitida": "origen no permitido",
    # Agentes
    "versão não encontrada": "versión no encontrada",
    "nada removido com esse nome": "nada eliminado con ese nombre",
    "agente não encontrado": "agente no encontrado",
    "integrações que não existem: {} (disponíveis: {})": (
        "integraciones que no existen: {} (disponibles: {})"
    ),
    "skills que não existem: {} (disponíveis: {})": "skills que no existen: {} (disponibles: {})",
    "{} precisa ser uma lista": "{} debe ser una lista",
    "no máximo {} {}": "como máximo {} {}",
    "{}: item inválido": "{}: elemento inválido",
    "{}: nome grande demais": "{}: nombre demasiado largo",
    "nome precisa começar com letra e ter só a-z, 0-9 e _ (2 a 31 caracteres)": (
        "el nombre debe empezar con letra y tener solo a-z, 0-9 y _ (2 a 31 caracteres)"
    ),
    "descreva quando usar o agente (10 caracteres ou mais)": (
        "describe cuándo usar el agente (10 caracteres o más)"
    ),
    "descrição maior que {} caracteres": "descripción de más de {} caracteres",
    "escreva as instruções do agente (20 caracteres ou mais)": (
        "escribe las instrucciones del agente (20 caracteres o más)"
    ),
    "instruções maiores que {} caracteres": "instrucciones de más de {} caracteres",
    "as instruções não podem conter a marca de fim do bloco": (
        "las instrucciones no pueden contener la marca de fin de bloque"
    ),
    "nome de modelo inválido (ex.: cloud/auto)": "nombre de modelo inválido (ej.: cloud/auto)",
    "use 0 (nunca resumir) ou 20.000 tokens ou mais": (
        "usa 0 (nunca resumir) o 20.000 tokens o más"
    ),
    "o texto parece conter um segredo (token, senha ou chave); remova": (
        "el texto parece contener un secreto (token, contraseña o clave); quítalo"
    ),
    "enabled precisa ser true ou false": "enabled debe ser true o false",
    "já existe um agente chamado {}": "ya existe un agente llamado {}",
    "nome de agente inválido": "nombre de agente inválido",
    "teto de agente inválido": "tope de agente inválido",
    # Anexos
    "o PDF está protegido por senha ou danificado": "el PDF está protegido con contraseña o dañado",
    "o PDF não tem texto, parece digitalizado; mande as páginas como imagem": (
        "el PDF no tiene texto, parece escaneado; envía las páginas como imagen"
    ),
    "o PDF demorou demais para abrir": "el PDF tardó demasiado en abrirse",
    "o texto não está em UTF-8": "el texto no está en UTF-8",
    # Credenciais
    "servidor não aceita credencial por usuário": "el servidor no acepta credenciales por usuario",
    "você ainda não conectou este servidor": "todavía no conectaste este servidor",
    "nenhuma credencial sua para este servidor": "no tienes ninguna credencial para este servidor",
    "endpoint OAuth precisa ser https: {}://{}": "el endpoint OAuth debe ser https: {}://{}",
    "MCP_SECRETS_KEY não configurada: não dá para guardar credenciais": (
        "MCP_SECRETS_KEY sin configurar: no se pueden guardar credenciales"
    ),
    "o servidor não aceita registro dinâmico: configure client_id/secret no GitOps": (
        "el servidor no acepta registro dinámico: configura client_id/secret en GitOps"
    ),
    "registro dinâmico recusado ({})": "registro dinámico rechazado ({})",
    "este servidor não aceita token pessoal": "este servidor no acepta token personal",
    "token inválido": "token inválido",
    "este servidor não aceita OAuth": "este servidor no acepta OAuth",
    (
        "OAuth indisponível: este provedor não tem registro dinâmico e o admin ainda não "
        "definiu {}. Use um token pessoal."
    ): (
        "OAuth no disponible: este proveedor no tiene registro dinámico y el admin todavía "
        "no definió {}. Usa un token personal."
    ),
    "autorização expirada ou inválida; comece de novo": (
        "autorización expirada o inválida; empieza de nuevo"
    ),
    "esta autorização foi iniciada por outro usuário": "esta autorización la inició otro usuario",
    "o servidor não anuncia OAuth (sem protected resource metadata)": (
        "el servidor no anuncia OAuth (sin protected resource metadata)"
    ),
    "metadados do servidor de autorização não encontrados": (
        "no se encontraron los metadatos del servidor de autorización"
    ),
    "o servidor de autorização não suporta PKCE S256": (
        "el servidor de autorización no soporta PKCE S256"
    ),
    "{}: sem credencial para este usuário": "{}: sin credencial para este usuario",
    # Avaliações
    "{} parece ter um segredo; tire antes de salvar": (
        "{} parece tener un secreto; quítalo antes de guardar"
    ),
    "diga ao menos uma coisa para conferir na resposta": (
        "indica al menos una cosa para comprobar en la respuesta"
    ),
    "nome: minúsculas, números, - ou _ (2 a 41)": "nombre: minúsculas, números, - o _ (2 a 41)",
    "essa avaliação já está rodando": "esa evaluación ya se está ejecutando",
    "espere a avaliação terminar": "espera a que termine la evaluación",
    "avaliação não encontrada": "evaluación no encontrada",
    "resposta não encontrada nesta conversa": "respuesta no encontrada en esta conversación",
    "voto não encontrado": "voto no encontrado",
    "já existe uma avaliação chamada {}": "ya existe una evaluación llamada {}",
    # Hooks
    "{}: '{}' inválido (use letras, números, _, -, . e *)": (
        "{}: '{}' inválido (usa letras, números, _, -, . y *)"
    ),
    "nome: comece com letra; use a-z, 0-9, _ e - (2 a 41)": (
        "nombre: empieza con letra; usa a-z, 0-9, _ y - (2 a 41)"
    ),
    "momento inválido": "momento inválido",
    "a ação '{}' não existe para esse momento": "la acción '{}' no existe para ese momento",
    "mensagem maior que {} caracteres": "mensaje de más de {} caracteres",
    "diga o motivo do bloqueio (aparece para quem pediu)": (
        "di el motivo del bloqueo (lo ve quien hizo el pedido)"
    ),
    "trecho maior que {} caracteres": "fragmento de más de {} caracteres",
    "mensagem do usuário não tem agente nem ferramenta: deixe vazio": (
        "el mensaje del usuario no tiene agente ni herramienta: déjalo vacío"
    ),
    "diga o trecho da mensagem que dispara o hook": (
        "di el fragmento del mensaje que dispara el hook"
    ),
    "escolha ao menos um agente, ferramenta ou trecho (senão vale para tudo)": (
        "elige al menos un agente, herramienta o fragmento (si no, vale para todo)"
    ),
    "já existe um hook chamado {}": "ya existe un hook llamado {}",
    "hook não encontrado": "hook no encontrado",
    # Conhecimento e memória
    "extensão pgvector ausente no banco": "falta la extensión pgvector en la base de datos",
    "configure GITHUB_TOKEN e KNOWLEDGE_REPOS": "configura GITHUB_TOKEN y KNOWLEDGE_REPOS",
    "memória não encontrada": "memoria no encontrada",
    "memória não salva": "memoria no guardada",
    (
        "extensão pgvector ausente no banco da memória (rode CREATE EXTENSION vector como "
        "superusuário)"
    ): (
        "falta la extensión pgvector en la base de la memoria (ejecuta CREATE EXTENSION "
        "vector como superusuario)"
    ),
    # Servidores MCP e marketplace
    "{} inválido: {}": "{} inválido: {}",
    "{}: token para auth={} não configurado": "{}: token para auth={} sin configurar",
    "{}: sem sessão web para este usuário": "{}: sin sesión web para este usuario",
    "{}: variável não configurada: {}": "{}: variable sin configurar: {}",
    "{}: segredo não configurado": "{}: secreto sin configurar",
    "use uma URL https:// completa": "usa una URL https:// completa",
    "não coloque credenciais na URL; use o campo de segredo": (
        "no pongas credenciales en la URL; usa el campo de secreto"
    ),
    "URL não pode ter fragmento (#)": "la URL no puede tener fragmento (#)",
    "host não permitido: {}": "host no permitido: {}",
    "IP privado/loopback não permitido; use o DNS do Service": (
        "IP privada/loopback no permitida; usa el DNS del Service"
    ),
    "http:// só dentro do cluster (*.svc.cluster.local); fora, use https": (
        "http:// solo dentro del clúster (*.svc.cluster.local); fuera, usa https"
    ),
    "porta inválida": "puerto inválido",
    "esquema inválido (ex.: Bearer, Token)": "esquema inválido (ej.: Bearer, Token)",
    "use snake_case: letras minúsculas, números e _ (2 a 31)": (
        "usa snake_case: letras minúsculas, números y _ (2 a 31)"
    ),
    "nome reservado: {}": "nombre reservado: {}",
    "informe o que o servidor sabe fazer": "indica lo que sabe hacer el servidor",
    "nome de cabeçalho inválido": "nombre de encabezado inválido",
    "MCP_SECRETS_KEY não configurada: não dá para guardar segredos": (
        "MCP_SECRETS_KEY sin configurar: no se pueden guardar secretos"
    ),
    "já existe um servidor chamado {}": "ya existe un servidor llamado {}",
    "servidor {} não encontrado": "servidor {} no encontrado",
    "a URL vem do plugin {}; atualize o plugin": "la URL viene del plugin {}; actualiza el plugin",
    "informe o segredo (token ou chave de API)": "indica el secreto (token o clave de API)",
    "offered: informe true ou false": "offered: indica true o false",
    "já está ligado com a credencial do servidor (GitOps)": (
        "ya está activo con la credencial del servidor (GitOps)"
    ),
    "servidor gerenciado pelo GitOps (config/mcp_servers.yaml)": (
        "servidor gestionado por GitOps (config/mcp_servers.yaml)"
    ),
    "não dá para renomear; remova e cadastre de novo": (
        "no se puede renombrar; elimínalo y agrégalo de nuevo"
    ),
    "faz parte do plugin {}; remova em Plugins": "es parte del plugin {}; elimínalo en Plugins",
    "servidor não encontrado": "servidor no encontrado",
    "informe o segredo para testar": "indica el secreto para probar",
    "segredo salvo não decifra: informe de novo": (
        "el secreto guardado no se puede descifrar: indícalo de nuevo"
    ),
    "sem resposta em {}s": "sin respuesta en {}s",
    "registro desligado": "registro desactivado",
    "registro indisponível: {}": "registro no disponible: {}",
    "falta o /mcp no projeto": "falta el /mcp en el proyecto",
    "precisa de deploy no cluster": "necesita un deploy en el clúster",
    "sem endpoint remoto": "sin endpoint remoto",
    "a URL tem variáveis para preencher": "la URL tiene variables por completar",
    "exige cabeçalhos fixos que a tela não envia": (
        "exige encabezados fijos que la pantalla no envía"
    ),
    "só SSE (legado); a tela aceita Streamable HTTP": (
        "solo SSE (legado); la pantalla acepta Streamable HTTP"
    ),
    "servidor local (stdio): rode no cluster como HTTP e cadastre a URL": (
        "servidor local (stdio): ejecútalo en el clúster como HTTP y agrega la URL"
    ),
    # Plataforma, guardrails e uso
    "parece conter um segredo (token, chave ou senha); tire do texto": (
        "parece contener un secreto (token, clave o contraseña); quítalo del texto"
    ),
    "fuso inválido (ex.: America/Sao_Paulo)": "zona horaria inválida (ej.: America/Sao_Paulo)",
    "repositório inválido: {} (use dono/nome)": "repositorio inválido: {} (usa owner/nombre)",
    "cada termo precisa ter de 2 a 80 caracteres": "cada término debe tener de 2 a 80 caracteres",
    "um termo parece segredo; não guarde segredos aqui": (
        "un término parece un secreto; no guardes secretos aquí"
    ),
    "mês inválido (use AAAA-MM)": "mes inválido (usa AAAA-MM)",
    "sem chave do LiteLLM": "sin clave de LiteLLM",
    "LiteLLM respondeu {}": "LiteLLM respondió {}",
    "LiteLLM fora do ar": "LiteLLM fuera de servicio",
    "banco de configuração fora do ar": "la base de configuración está fuera de servicio",
    # Plugins: origem
    "origem {} não suportada": "origen {} no soportado",
    "use um repositório do GitHub no formato dono/repositorio": (
        "usa un repositorio de GitHub en el formato owner/repositorio"
    ),
    "branch, tag ou commit inválido": "branch, tag o commit inválido",
    "só plugins hospedados no GitHub": "solo plugins alojados en GitHub",
    "use dono/repositorio ou o link do GitHub": "usa owner/repositorio o el enlace de GitHub",
    "entrada sem source": "entrada sin source",
    "o GitHub respondeu HTTP {}": "GitHub respondió HTTP {}",
    "{} não tem um marketplace.json (ou o token não tem acesso)": (
        "{} no tiene un marketplace.json (o el token no tiene acceso)"
    ),
    "repositório grande demais": "repositorio demasiado grande",
    "não consegui ler o pacote baixado do GitHub": "no pude leer el paquete descargado de GitHub",
    "o GitHub não devolveu um commit válido": "GitHub no devolvió un commit válido",
    "commit inválido": "commit inválido",
    "a pasta {} não existe em {}": "la carpeta {} no existe en {}",
    "GitHub indisponível: {}": "GitHub no disponible: {}",
    "não achei {} no GitHub (ou o token não tem acesso)": (
        "no encontré {} en GitHub (o el token no tiene acceso)"
    ),
    "{} sem a lista plugins": "{} sin la lista plugins",
    "{} não está mais em {}": "{} ya no está en {}",
    "não achei o commit {} em {}": "no encontré el commit {} en {}",
    "plugin grande demais; aponte para a pasta dele": (
        "plugin demasiado grande; apunta a su carpeta"
    ),
    "{} não é um JSON válido": "{} no es un JSON válido",
    "download grande demais": "descarga demasiado grande",
    "o plugin não tem nada que o Brain possa usar": "el plugin no tiene nada que Brain pueda usar",
    "já existe um plugin {} de {}; remova antes de trocar": (
        "ya existe un plugin {} de {}; elimínalo antes de cambiar"
    ),
    "não consegui gravar o plugin": "no pude guardar el plugin",
    "um servidor com o mesmo nome acabou de ser criado; revise": (
        "se acaba de crear un servidor con el mismo nombre; revisa"
    ),
    "plugin não encontrado": "plugin no encontrado",
    "o plugin mudou desde a revisão; revise de novo": (
        "el plugin cambió desde la revisión; revísalo de nuevo"
    ),
    # Plugins: leitura do pacote
    "não achei um plugin nessa pasta (falta plugin.json)": (
        "no encontré un plugin en esa carpeta (falta plugin.json)"
    ),
    "caminho inválido no plugin": "ruta inválida en el plugin",
    "caminho sai da pasta do plugin": "la ruta sale de la carpeta del plugin",
    "plugin.json: name inválido (a-z, 0-9, hífen e ponto; até 64)": (
        "plugin.json: name inválido (a-z, 0-9, guion y punto; hasta 64)"
    ),
    "plugin.json: keywords precisa ser uma lista de textos": (
        "plugin.json: keywords debe ser una lista de textos"
    ),
    "plugin.json: author aceita só name, email e url": (
        "plugin.json: author acepta solo name, email y url"
    ),
    "plugin.json: extensions precisa ser um objeto": "plugin.json: extensions debe ser un objeto",
    "{} não é texto UTF-8": "{} no es texto UTF-8",
    "{} sem frontmatter": "{} sin frontmatter",
    "frontmatter do {} inválido": "frontmatter de {} inválido",
    "skill sem descrição": "skill sin descripción",
    "skill sem instruções": "skill sin instrucciones",
    "SKILL.md maior que {} caracteres": "SKILL.md de más de {} caracteres",
    "nome de skill inválido": "nombre de skill inválido",
    "nome da skill com o prefixo do plugin passa de 64 caracteres": (
        "el nombre de la skill con el prefijo del plugin supera los 64 caracteres"
    ),
    "nome de subagente inválido": "nombre de subagente inválido",
    "nome do subagente com o prefixo do plugin passa de 64 caracteres": (
        "el nombre del subagente con el prefijo del plugin supera los 64 caracteres"
    ),
    "o pacote marca este agente para uso direto, não como subagente": (
        "el paquete marca este agente para uso directo, no como subagente"
    ),
    "subagente sem descrição": "subagente sin descripción",
    "subagente sem instruções": "subagente sin instrucciones",
    "configuração MCP precisa ser um objeto": "la configuración MCP debe ser un objeto",
    "mcpServers precisa ser um objeto": "mcpServers debe ser un objeto",
    "headers precisa ser um objeto": "headers debe ser un objeto",
    "exige cabeçalhos fixos que o Brain não envia": "exige encabezados fijos que Brain no envía",
    "extensions precisa ser um objeto": "extensions debe ser un objeto",
    "{} aceita só clusterUrl e auth": "{} acepta solo clusterUrl y auth",
    "clusterUrl precisa ser um serviço do cluster (*.svc.cluster.local)": (
        "clusterUrl debe ser un servicio del clúster (*.svc.cluster.local)"
    ),
    "auth da extensão só aceita github_identity": (
        "auth de la extensión solo acepta github_identity"
    ),
    "configuração inválida": "configuración inválida",
    "só SSE (legado); o Brain usa Streamable HTTP": "solo SSE (legado); Brain usa Streamable HTTP",
    "sem URL": "sin URL",
    "plugin sem nome válido": "plugin sin nombre válido",
    "plugin.json: {} precisa ser texto": "plugin.json: {} debe ser texto",
    "plugin.json precisa ser um objeto": "plugin.json debe ser un objeto",
    "{} precisa ser um objeto": "{} debe ser un objeto",
    "o ADK recusou a skill: {}": "ADK rechazó la skill: {}",
    "type não suportado": "type no soportado",
    "campos fora do padrão Agent Plugins": "campos fuera del estándar Agent Plugins",
    "mcp.json aceita só $schema e mcpServers": "mcp.json acepta solo $schema y mcpServers",
    "versão do mcp.json diferente da do plugin.json": (
        "la versión de mcp.json es distinta de la de plugin.json"
    ),
    "não é um TOML válido": "no es un TOML válido",
    "limite de {} subagentes por plugin": "límite de {} subagentes por plugin",
    "limite de {} skills por plugin": "límite de {} skills por plugin",
    "limite de {} servidores por plugin": "límite de {} servidores por plugin",
    "nome repetido no plugin": "nombre repetido en el plugin",
    "aponte para a pasta dos subagentes": "apunta a la carpeta de los subagentes",
    "arquivo não encontrado ou formato não suportado": (
        "archivo no encontrado o formato no soportado"
    ),
    "nenhum subagente nesse caminho": "ningún subagente en esa ruta",
    "scripts de skill nunca rodam": "los scripts de skills nunca se ejecutan",
    "binário ou acima do limite": "binario o por encima del límite",
    "extensão de um cliente; daqui o Brain só usa os subagentes": (
        "extensión de un cliente; de aquí Brain solo usa los subagentes"
    ),
    "comandos de barra não existem no Brain; só skills": (
        "los comandos de barra no existen en Brain; solo skills"
    ),
    "servidores de linguagem não se aplicam aqui": "los servidores de lenguaje no aplican aquí",
    "estilos de saída não se aplicam aqui": "los estilos de salida no aplican aquí",
    "workflows executam código": "los workflows ejecutan código",
    "executáveis não rodam no Brain": "los ejecutables no se ejecutan en Brain",
    # Rotinas e conversas
    "horário inválido (use HH:MM)": "hora inválida (usa HH:MM)",
    "escolha ao menos um dia (0 = segunda ... 6 = domingo)": (
        "elige al menos un día (0 = lunes ... 6 = domingo)"
    ),
    "dê um nome à rotina": "ponle un nombre a la rutina",
    "escreva a pergunta da rotina": "escribe la pregunta de la rutina",
    "rotina não encontrada": "rutina no encontrada",
    "rotinas desligadas nesta instalação": "las rutinas están desactivadas en esta instalación",
    "limite de {} rotinas": "límite de {} rutinas",
    "já está rodando": "ya se está ejecutando",
    "quem criou a rotina não é mais admin": "quien creó la rutina ya no es admin",
    "o nome precisa ter de 1 a {} caracteres": "el nombre debe tener de 1 a {} caracteres",
    "conversa não encontrada": "conversación no encontrada",
    "espere a resposta em andamento terminar": "espera a que termine la respuesta en curso",
    "mensagem não encontrada nesta conversa": "mensaje no encontrado en esta conversación",
    "a conversa está sendo atualizada, tente de novo": (
        "la conversación se está actualizando, inténtalo de nuevo"
    ),
    "só admin vê a conversa de outra pessoa": "solo un admin ve la conversación de otra persona",
    "pessoa não encontrada": "persona no encontrada",
    # Skills
    "name precisa ser kebab-case (a-z, 0-9 e hífens)": (
        "name debe ser kebab-case (a-z, 0-9 y guiones)"
    ),
    (
        "campos não permitidos em skills da tela: {} (skills não ganham ferramentas nem permissões)"
    ): (
        "campos no permitidos en skills de la pantalla: {} (las skills no reciben "
        "herramientas ni permisos)"
    ),
    "a skill precisa de instruções depois do frontmatter": (
        "la skill necesita instrucciones después del frontmatter"
    ),
    "SKILL.md inválido: {}": "SKILL.md inválido: {}",
    "já existe uma skill do GitOps com esse nome; mude pelo repositório": (
        "ya existe una skill de GitOps con ese nombre; cámbiala en el repositorio"
    ),
    "já existe uma skill do plugin {} com esse nome": (
        "ya existe una skill del plugin {} con ese nombre"
    ),
    "a skill {} já existe": "la skill {} ya existe",
    "skills do GitOps só saem pelo repositório (dá para desabilitar)": (
        "las skills de GitOps solo se quitan en el repositorio (puedes desactivarlas)"
    ),
    "vem do plugin {}; desligue aqui ou remova o plugin": (
        "viene del plugin {}; desactívala aquí o elimina el plugin"
    ),
    "não dá para renomear uma skill; crie outra": "no se puede renombrar una skill; crea otra",
    "name não bate com o cadastro": "name no coincide con el registro",
    "skill não encontrada": "skill no encontrada",
    # Integrações e marketplace (config/*.yaml)
    (
        "GitHub: repositórios, código, issues, pull requests, Actions/CI e alertas de "
        "segurança. Use para qualquer pergunta sobre os projetos e o código."
    ): (
        "GitHub: repositorios, código, issues, pull requests, Actions/CI y alertas de "
        "seguridad. Úsalo para cualquier pregunta sobre los proyectos y el código."
    ),
    (
        "Cluster Kubernetes onde o Brain roda (somente leitura): pods, deployments, eventos, "
        "logs, namespaces, nós e consumo. Secrets são negados."
    ): (
        "Clúster Kubernetes donde corre Brain (solo lectura): pods, deployments, eventos, "
        "logs, namespaces, nodos y consumo. Los Secrets están denegados."
    ),
    (
        "AWS (somente leitura): EC2, EKS, ECS, Lambda, S3, RDS, IAM, CloudWatch "
        "métricas/logs/alarmes, Cost Explorer e qualquer API de leitura da AWS."
    ): (
        "AWS (solo lectura): EC2, EKS, ECS, Lambda, S3, RDS, IAM, CloudWatch "
        "métricas/logs/alarmas, Cost Explorer y cualquier API de lectura de AWS."
    ),
    (
        "Azure (somente leitura): assinaturas, resource groups, AKS, Storage, Azure Monitor "
        "(métricas, logs, activity log) e Resource Health."
    ): (
        "Azure (solo lectura): suscripciones, resource groups, AKS, Storage, Azure Monitor "
        "(métricas, logs, activity log) y Resource Health."
    ),
    "Google Cloud GKE (somente leitura): clusters, node pools, versões e operações do GKE.": (
        "Google Cloud GKE (solo lectura): clústeres, node pools, versiones y operaciones de GKE."
    ),
    "Google Cloud Compute Engine (somente leitura): VMs, discos, redes, firewalls e zonas.": (
        "Google Cloud Compute Engine (solo lectura): VMs, discos, redes, firewalls y zonas."
    ),
    ("Google Cloud Logging (somente leitura): consulta de logs de qualquer serviço do projeto."): (
        "Google Cloud Logging (solo lectura): consulta de logs de cualquier servicio del proyecto."
    ),
    ("Google Cloud Monitoring (somente leitura): métricas, alertas, uptime checks e incidentes."): (
        "Google Cloud Monitoring (solo lectura): métricas, alertas, uptime checks e incidentes."
    ),
    (
        "Grafana (oficial, somente leitura): dashboards, consultas PromQL no Prometheus, LogQL "
        "no Loki, traces no Tempo, alertas, incidentes e on-call do Grafana."
    ): (
        "Grafana (oficial, solo lectura): dashboards, consultas PromQL en Prometheus, LogQL "
        "en Loki, traces en Tempo, alertas, incidentes y on-call de Grafana."
    ),
    (
        "Argo CD do cluster (somente leitura): Applications, status de sync e saúde, drift, "
        "árvore de recursos, eventos e logs dos workloads gerenciados."
    ): (
        "Argo CD del clúster (solo lectura): Applications, estado de sync y salud, drift, "
        "árbol de recursos, eventos y logs de los workloads gestionados."
    ),
    (
        "Datadog (oficial, somente leitura): métricas, logs, traces/APM, monitores, "
        "incidentes, dashboards, hosts e serviços."
    ): (
        "Datadog (oficial, solo lectura): métricas, logs, traces/APM, monitores, incidentes, "
        "dashboards, hosts y servicios."
    ),
    (
        "Sentry (oficial, somente leitura): issues, erros, stack traces, eventos, traces, "
        "releases e alertas dos projetos."
    ): (
        "Sentry (oficial, solo lectura): issues, errores, stack traces, eventos, traces, "
        "releases y alertas de los proyectos."
    ),
    (
        "PagerDuty (oficial, somente leitura): incidentes, quem está de plantão, escalas, "
        "serviços, políticas de escalonamento e métricas de incidentes."
    ): (
        "PagerDuty (oficial, solo lectura): incidentes, quién está de guardia, turnos, "
        "servicios, políticas de escalamiento y métricas de incidentes."
    ),
    (
        "Azion Observe (oficial): métricas, eventos e logs da edge da Azion (somente as tools "
        "de leitura)."
    ): (
        "Azion Observe (oficial): métricas, eventos y logs del edge de Azion (solo las tools "
        "de lectura)."
    ),
    (
        "GitLab (oficial, somente leitura): projetos, merge requests, issues, pipelines CI, "
        "repositório, wikis e alertas de segurança."
    ): (
        "GitLab (oficial, solo lectura): proyectos, merge requests, issues, pipelines CI, "
        "repositorio, wikis y alertas de seguridad."
    ),
    (
        "Atlassian (oficial, somente leitura): páginas e espaços do Confluence, issues e "
        "projetos do Jira, e busca no Rovo."
    ): (
        "Atlassian (oficial, solo lectura): páginas y espacios de Confluence, issues y "
        "proyectos de Jira, y búsqueda en Rovo."
    ),
    "Documentação oficial da Azion: produtos, API, CLI, Terraform e exemplos de código.": (
        "Documentación oficial de Azion: productos, API, CLI, Terraform y ejemplos de código."
    ),
    "Documentação e exemplos atualizados de bibliotecas e frameworks, por versão.": (
        "Documentación y ejemplos actualizados de bibliotecas y frameworks, por versión."
    ),
    "opcional: chave da Context7 para limites maiores": (
        "opcional: clave de Context7 para límites mayores"
    ),
    "Grafana (oficial)": "Grafana (oficial)",
    "Dashboards, PromQL (Prometheus), LogQL (Loki), traces, alertas e on-call do Grafana.": (
        "Dashboards, PromQL (Prometheus), LogQL (Loki), traces, alertas y on-call de Grafana."
    ),
    "liga com o token de service account no Secret": (
        "se activa con el token de service account en el Secret"
    ),
    (
        "Já incluso na imagem com --disable-write. Precisa de um Grafana (o seu ou o Grafana "
        "Cloud): crie uma service account Viewer e defina GRAFANA_URL e "
        "GRAFANA_SERVICE_ACCOUNT_TOKEN."
    ): (
        "Ya incluido en la imagen con --disable-write. Necesita un Grafana (el tuyo o "
        "Grafana Cloud): crea una service account Viewer y define GRAFANA_URL y "
        "GRAFANA_SERVICE_ACCOUNT_TOKEN."
    ),
    "Status de sync, saúde, drift, árvore de recursos e eventos das Applications.": (
        "Estado de sync, salud, drift, árbol de recursos y eventos de las Applications."
    ),
    "liga com o token da conta brain no Secret": (
        "se activa con el token de la cuenta brain en el Secret"
    ),
    (
        "Já incluso na imagem com MCP_READ_ONLY=true e lista explícita de tools de leitura. A "
        "conta `brain` (role portal-ro, só get) precisa existir no Argo CD; gere o token "
        "com `argocd account generate-token --account brain` e defina ARGOCD_API_TOKEN."
    ): (
        "Ya incluido en la imagen con MCP_READ_ONLY=true y una lista explícita de tools de "
        "lectura. La cuenta `brain` (role portal-ro, solo get) debe existir en Argo CD; "
        "genera el token con `argocd account generate-token --account brain` y define "
        "ARGOCD_API_TOKEN."
    ),
    "Datadog (oficial)": "Datadog (oficial)",
    "Métricas, logs, APM, monitores, incidentes e dashboards do Datadog.": (
        "Métricas, logs, APM, monitores, incidentes y dashboards de Datadog."
    ),
    "liga com API key + application key no Secret": (
        "se activa con API key + application key en el Secret"
    ),
    (
        "Já configurado. Use uma service account com papel só de leitura (mcp_read, sem "
        "mcp_write) e defina DATADOG_API_KEY e DATADOG_APP_KEY. Outro site (EU/US5): "
        "DATADOG_MCP_URL."
    ): (
        "Ya configurado. Usa una service account con rol de solo lectura (mcp_read, sin "
        "mcp_write) y define DATADOG_API_KEY y DATADOG_APP_KEY. Otro sitio (EU/US5): "
        "DATADOG_MCP_URL."
    ),
    "Sentry (oficial)": "Sentry (oficial)",
    "Issues, erros, stack traces, traces, releases e alertas do Sentry.": (
        "Issues, errores, stack traces, traces, releases y alertas de Sentry."
    ),
    "liga com o auth token no Secret": "se activa con el auth token en el Secret",
    (
        "Já incluso na imagem. Crie um User Auth Token com escopos de leitura (org:read, "
        "project:read, event:read) e defina SENTRY_AUTH_TOKEN."
    ): (
        "Ya incluido en la imagen. Crea un User Auth Token con scopes de lectura (org:read, "
        "project:read, event:read) y define SENTRY_AUTH_TOKEN."
    ),
    "PagerDuty (oficial)": "PagerDuty (oficial)",
    "Incidentes, plantão, escalas, serviços e métricas de incidentes.": (
        "Incidentes, guardias, turnos, servicios y métricas de incidentes."
    ),
    "liga com a API key no Secret": "se activa con la API key en el Secret",
    (
        "Já incluso na imagem, sem --enable-write-tools (só leitura). Crie uma User API key de "
        "um usuário com papel Observer/Read-only e defina PAGERDUTY_USER_API_KEY."
    ): (
        "Ya incluido en la imagen, sin --enable-write-tools (solo lectura). Crea una User "
        "API key de un usuario con rol Observer/Read-only y define PAGERDUTY_USER_API_KEY."
    ),
    "Azion (oficial)": "Azion (oficial)",
    "Documentação da Azion e observabilidade da edge (métricas, eventos e logs).": (
        "Documentación de Azion y observabilidad del edge (métricas, eventos y logs)."
    ),
    "liga com o personal token no Secret": "se activa con el personal token en el Secret",
    (
        "Já configurado (docs + observe; build/secure/storage ficam de fora porque alteram a "
        "conta). Crie um personal token de um usuário só leitura e defina AZION_TOKEN."
    ): (
        "Ya configurado (docs + observe; build/secure/storage quedan fuera porque modifican "
        "la cuenta). Crea un personal token de un usuario de solo lectura y define "
        "AZION_TOKEN."
    ),
    "GitLab (oficial)": "GitLab (oficial)",
    "Projetos, merge requests, issues, pipelines, repositório e wikis do GitLab.": (
        "Proyectos, merge requests, issues, pipelines, repositorio y wikis de GitLab."
    ),
    "liga com o token no Secret": "se activa con el token en el Secret",
    (
        "Já configurado (GitLab 19.5+). Crie um fine-grained personal access token com o "
        "recurso MCP (Execute) e leitura do que ele vai consultar, e defina GITLAB_TOKEN "
        "(outra instância: GITLAB_MCP_URL)."
    ): (
        "Ya configurado (GitLab 19.5+). Crea un fine-grained personal access token con el "
        "recurso MCP (Execute) y lectura de lo que va a consultar, y define GITLAB_TOKEN "
        "(otra instancia: GITLAB_MCP_URL)."
    ),
    "Confluence e Jira (Atlassian, oficial)": "Confluence y Jira (Atlassian, oficial)",
    "Páginas do Confluence, issues do Jira e busca do Rovo.": (
        "Páginas de Confluence, issues de Jira y búsqueda de Rovo."
    ),
    "liga com o API token no Secret": "se activa con el API token en el Secret",
    (
        "Já configurado. O admin precisa liberar o Rovo MCP com API token. Crie um API token "
        'com escopos só de leitura e defina ATLASSIAN_BASIC_AUTH com `echo -n "email:token" '
        "| base64`."
    ): (
        "Ya configurado. El admin debe habilitar Rovo MCP con API token. Crea un API token "
        "con scopes de solo lectura y define ATLASSIAN_BASIC_AUTH con `echo -n "
        '"email:token" | base64`.'
    ),
    "SearXNG (busca na web)": "SearXNG (búsqueda web)",
    "Busca na web pela sua instância SearXNG, sem API paga.": (
        "Búsqueda web con tu instancia SearXNG, sin API de pago."
    ),
    (
        "Deploy ao lado do searxng com SEARXNG_URL apontando para o Service dele e transporte "
        "HTTP. Depois cadastre a URL do Service."
    ): (
        "Haz el deploy junto a searxng con SEARXNG_URL apuntando a su Service y transporte "
        "HTTP. Después agrega la URL del Service."
    ),
    "AWS (oficial)": "AWS (oficial)",
    "Qualquer API de leitura da AWS: EC2, EKS, S3, RDS, Lambda, IAM, CloudWatch, custos.": (
        "Cualquier API de lectura de AWS: EC2, EKS, S3, RDS, Lambda, IAM, CloudWatch, costos."
    ),
    "liga com a credencial AWS no Secret": "se activa con la credencial de AWS en el Secret",
    (
        "Já incluso na imagem, com READ_OPERATIONS_ONLY=true. Crie um usuário IAM só com a "
        "policy ReadOnlyAccess e defina AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY e AWS_REGION "
        "no Secret do Brain."
    ): (
        "Ya incluido en la imagen, con READ_OPERATIONS_ONLY=true. Crea un usuario IAM solo "
        "con la policy ReadOnlyAccess y define AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY y "
        "AWS_REGION en el Secret de Brain."
    ),
    "Microsoft Azure (oficial)": "Microsoft Azure (oficial)",
    (
        "Assinaturas, resource groups, AKS, Storage, Azure Monitor (métricas e logs) e "
        "Resource Health."
    ): (
        "Suscripciones, resource groups, AKS, Storage, Azure Monitor (métricas y logs) y "
        "Resource Health."
    ),
    "liga com a service principal no Secret": "se activa con la service principal en el Secret",
    (
        "Já incluso na imagem com --read-only. Crie uma service principal com o papel Reader "
        "(az ad sp create-for-rbac --role Reader) e grave tenant, client id, client secret e "
        "subscription id no Secret do Brain."
    ): (
        "Ya incluido en la imagen con --read-only. Crea una service principal con el rol "
        "Reader (az ad sp create-for-rbac --role Reader) y guarda tenant, client id, client "
        "secret y subscription id en el Secret de Brain."
    ),
    "Google Cloud (oficial)": "Google Cloud (oficial)",
    (
        "Servidores MCP gerenciados do Google: GKE, Compute Engine, Cloud Logging e Cloud "
        "Monitoring."
    ): (
        "Servidores MCP gestionados de Google: GKE, Compute Engine, Cloud Logging y Cloud "
        "Monitoring."
    ),
    "liga com a service account no Secret": "se activa con la service account en el Secret",
    (
        "Já configurado no Brain. Crie uma service account com roles/viewer, "
        "roles/logging.viewer, roles/monitoring.viewer e roles/mcp.toolUser, gere a chave JSON "
        "e defina GCP_SERVICE_ACCOUNT_JSON no Secret do Brain."
    ): (
        "Ya configurado en Brain. Crea una service account con roles/viewer, "
        "roles/logging.viewer, roles/monitoring.viewer y roles/mcp.toolUser, genera la clave "
        "JSON y define GCP_SERVICE_ACCOUNT_JSON en el Secret de Brain."
    ),
    "Claude Code (oficial)": "Claude Code (oficial)",
    "Diretório mantido pela Anthropic, com plugins próprios e de parceiros.": (
        "Directorio mantenido por Anthropic, con plugins propios y de socios."
    ),
    "Skills e servidores MCP da AWS para arquitetura, serverless e deploy.": (
        "Skills y servidores MCP de AWS para arquitectura, serverless y deploy."
    ),
    "público": "público",
    "observabilidade": "observabilidad",
    "oficial": "oficial",
    "somente leitura": "solo lectura",
    "incidentes": "incidentes",
    "código": "código",
    "conhecimento": "conocimiento",
    "busca": "búsqueda",
    "nuvem": "nube",
    "documentação": "documentación",
    "outros": "otros",
    "registro": "registro",
    # Skills do GitOps (skills/*/SKILL.md)
    (
        "Use quando pedirem um resumo dos PRs abertos, o que está esperando revisão ou merge, "
        "ou o que precisa de atenção nos seus repositórios."
    ): (
        "Úsala cuando pidan un resumen de los PRs abiertos, lo que espera revisión o merge, "
        "o lo que necesita atención en tus repositorios."
    ),
    (
        "Use quando um app do cluster K3s estiver fora do ar, com pods reiniciando, em "
        "CrashLoopBackOff, com deploy travado ou quando perguntarem por que um deploy falhou."
    ): (
        "Úsala cuando una app del clúster K3s esté caída, con pods reiniciando, en "
        "CrashLoopBackOff, con un deploy trabado o cuando pregunten por qué falló un deploy."
    ),
    # Plugins: hooks e servidores locais
    "Pedido bloqueado pelo plugin {name}: {message}": (
        "Solicitud bloqueada por el plugin {name}: {message}"
    ),
    "este servidor não consegue isolar o código do plugin; nada roda": (
        "este servidor no puede aislar el código del plugin; no se ejecuta nada"
    ),
    "servidor local (stdio) só no padrão Agent Plugins (mcp.json)": (
        "servidor local (stdio) solo en el estándar Agent Plugins (mcp.json)"
    ),
    "command precisa ser um programa só, sem espaços": (
        "command debe ser un solo programa, sin espacios"
    ),
    "command precisa ser um nome de programa ou começar com ./": (
        "command debe ser un nombre de programa o empezar con ./"
    ),
    "command {} não existe no pacote": ("command {} no existe en el paquete"),
    "{} precisa ser uma lista de textos (até {})": ("{} debe ser una lista de textos (hasta {})"),
    "cwd precisa ser texto": ("cwd debe ser texto"),
    "cwd precisa ficar dentro do plugin": ("cwd debe quedar dentro del plugin"),
    "env precisa ser um objeto de textos": ("env debe ser un objeto de textos"),
    "env não pode definir PLUGIN_ROOT nem PLUGIN_DATA": (
        "env no puede definir PLUGIN_ROOT ni PLUGIN_DATA"
    ),
    "nome de servidor inválido": ("nombre de servidor inválido"),
    "cada hook aceita só command, args e extensions": (
        "cada hook acepta solo command, args y extensions"
    ),
    "cada evento precisa de uma lista de comandos": ("cada evento necesita una lista de comandos"),
    "hooks.json aceita só $schema e hooks": ("hooks.json acepta solo $schema y hooks"),
    "hooks precisa ser um objeto": ("hooks debe ser un objeto"),
    "versão do hooks.json diferente da do plugin.json": (
        "la versión de hooks.json es distinta de la de plugin.json"
    ),
    "limite de {} hooks por plugin": ("límite de {} hooks por plugin"),
    "evento desconhecido": ("evento desconocido"),
    "hooks são do Agent Plugins 1.1; este pacote é 1.0": (
        "los hooks son de Agent Plugins 1.1; este paquete es 1.0"
    ),
    "pacote acima de {} MB; o código dele não roda": (
        "paquete de más de {} MB; su código no se ejecuta"
    ),
    "campo fora do padrão Agent Plugins": ("campo fuera del estándar Agent Plugins"),
    "hooks fora do padrão; o Brain roda só o hooks.json do Agent Plugins 1.1": (
        "hooks fuera del estándar; Brain solo ejecuta el hooks.json de Agent Plugins 1.1"
    ),
}
