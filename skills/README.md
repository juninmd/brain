# Skills do megabrain

Cada pasta é uma [Agent Skill](https://agentskills.io): `SKILL.md` com frontmatter (`name`,
`description`) e instruções, e opcionalmente `references/` e `assets/`. O agente vê o catálogo
(nome + descrição) e carrega o corpo com `load_skill` só quando a tarefa combina.

Regras:
- `name` em kebab-case, igual ao nome da pasta. A `description` diz **quando** usar.
- `scripts/` é ignorado: o megabrain nunca executa scripts de skill.
- `adk_additional_tools`, `adk_inject_state` e `allowed-tools` são removidos: uma skill não dá
  ferramentas nem permissões novas.
- Skills criadas pela tela de configurações (só admin) ficam em `CUSTOM_SKILLS_DIR`, fora do Git.
