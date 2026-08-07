import { describe, it, expect } from "vitest";
import { addedLines, auditDiff, formatDiffFindings, formatPrList, stripGeneratedFiles, diffFiles, parseReview, anchorReview, filesTable, pointsTable, stripPrPrefix, findingsTable, changeMap, fileChurn } from "../src/tools/pr-review.ts";
import type { PrSummary } from "../src/tools/github.ts";

const DIFF = `diff --git a/src/api.ts b/src/api.ts
index 1111111..2222222 100644
--- a/src/api.ts
+++ b/src/api.ts
@@ -10,6 +10,9 @@ export function boot() {
   const cfg = load();
-  const old = 1;
+  const apiKey = "sk-live-abcdef123456";
+  console.log("booting", cfg);
+  const x: any = cfg;
   return cfg;
 }
diff --git a/deploy/run.sh b/deploy/run.sh
--- a/deploy/run.sh
+++ b/deploy/run.sh
@@ -1,2 +1,3 @@
 set -e
+curl --insecure https://example.com # TODO: fix
`;

describe("addedLines — parser de diff unificado", () => {
  it("atribui arquivo e numero de linha novo corretamente", () => {
    const lines = addedLines(DIFF);
    expect(lines).toEqual([
      { file: "src/api.ts", line: 11, text: `  const apiKey = "sk-live-abcdef123456";` },
      { file: "src/api.ts", line: 12, text: `  console.log("booting", cfg);` },
      { file: "src/api.ts", line: 13, text: "  const x: any = cfg;" },
      { file: "deploy/run.sh", line: 2, text: "curl --insecure https://example.com # TODO: fix" },
    ]);
  });

  it("linha removida nao avanca a numeracao do arquivo novo", () => {
    const d = `--- a/f.ts\n+++ b/f.ts\n@@ -1,3 +1,3 @@\n ok\n-antigo\n+novo\n`;
    expect(addedLines(d)).toEqual([{ file: "f.ts", line: 2, text: "novo" }]);
  });

  it("ignora conteudo antes de um header de arquivo", () => {
    expect(addedLines("+solto\n@@ -1 +1 @@\n+ainda solto")).toEqual([]);
  });

  it("diff vazio devolve lista vazia", () => {
    expect(addedLines("")).toEqual([]);
  });
});

describe("auditDiff — linter heuristico do PR", () => {
  it("flagueia segredo, console.log, any, TLS off e TODO", () => {
    const rules = auditDiff(DIFF).map((f) => f.rule);
    expect(rules).toContain("hardcoded-secret");
    expect(rules).toContain("console-log");
    expect(rules).toContain("any-type");
    expect(rules).toContain("tls-disabled");
    expect(rules).toContain("todo-left");
  });

  it("ancora o achado no arquivo e linha corretos", () => {
    const secret = auditDiff(DIFF).find((f) => f.rule === "hardcoded-secret")!;
    expect(secret.file).toBe("src/api.ts");
    expect(secret.line).toBe(11);
    expect(secret.severity).toBe("warn");
  });

  it("nao aplica regras de TS/JS em arquivos que nao sao codigo", () => {
    const d = `--- a/notas.md\n+++ b/notas.md\n@@ -1 +1,2 @@\n x\n+console.log("doc") e um exemplo: any\n`;
    const rules = auditDiff(d).map((f) => f.rule);
    expect(rules).not.toContain("console-log");
    expect(rules).not.toContain("any-type");
  });

  it("nao acusa nada em diff limpo", () => {
    const clean = `--- a/src/soma.ts\n+++ b/src/soma.ts\n@@ -1,2 +1,4 @@\n export function soma(a: number, b: number): number {\n+  if (!Number.isFinite(a)) throw new Error("a invalido");\n   return a + b;\n }\n`;
    expect(auditDiff(clean)).toEqual([]);
  });

  it("nao acusa segredo em arquivo de teste (fixture, nao credencial)", () => {
    const d = `--- a/core/__tests__/auth.test.js\n+++ b/core/__tests__/auth.test.js\n@@ -1 +1,2 @@\n x\n+  const token = "abcdefgh1234";\n`;
    expect(auditDiff(d).map((f) => f.rule)).not.toContain("hardcoded-secret");
  });

  it("segue acusando segredo em codigo de producao", () => {
    const d = `--- a/src/auth.js\n+++ b/src/auth.js\n@@ -1 +1,2 @@\n x\n+  const token = "abcdefgh1234";\n`;
    expect(auditDiff(d).map((f) => f.rule)).toContain("hardcoded-secret");
  });

  it("detecta catch vazio, debugger e teste skipado", () => {
    const d = `--- a/src/x.ts\n+++ b/src/x.ts\n@@ -1 +1,4 @@\n x\n+try { go(); } catch (e) {}\n+debugger\n+it.only("caso", () => {});\n`;
    const rules = auditDiff(d).map((f) => f.rule);
    expect(rules).toContain("empty-catch");
    expect(rules).toContain("debugger");
    expect(rules).toContain("skipped-test");
  });
});

describe("stripGeneratedFiles — tira ruido gerado do que vai ao LLM", () => {
  const withLock = `diff --git a/src/api.ts b/src/api.ts
--- a/src/api.ts
+++ b/src/api.ts
@@ -1 +1,2 @@
 x
+const y = 1;
diff --git a/package-lock.json b/package-lock.json
--- a/package-lock.json
+++ b/package-lock.json
@@ -1 +1,2 @@
 {
+  "lockfileVersion": 3,
diff --git a/dist/bundle.js b/dist/bundle.js
--- a/dist/bundle.js
+++ b/dist/bundle.js
@@ -1 +1,2 @@
 a
+b
`;

  it("remove lock file e artefato de build, mantendo o codigo", () => {
    const { diff, skipped } = stripGeneratedFiles(withLock);
    expect(diff).toContain("src/api.ts");
    expect(diff).not.toContain("package-lock.json");
    expect(diff).not.toContain("dist/bundle.js");
    expect(skipped).toEqual(["package-lock.json", "dist/bundle.js"]);
  });

  it("preserva diff sem arquivo gerado", () => {
    const { diff, skipped } = stripGeneratedFiles(DIFF);
    expect(diff).toBe(DIFF);
    expect(skipped).toEqual([]);
  });

  it("o linter heuristico continua enxergando o diff completo", () => {
    // guarda: filtrar o LLM nao pode cegar a deteccao de segredo em arquivo gerado
    const d = `diff --git a/dist/app.js b/dist/app.js\n--- a/dist/app.js\n+++ b/dist/app.js\n@@ -1 +1,2 @@\n x\n+const token = "abcdefghijkl";\n`;
    expect(auditDiff(d).map((f) => f.rule)).toContain("hardcoded-secret");
    expect(stripGeneratedFiles(d).diff).toBe("");
  });
});

const REVIEW_JSON = {
  veredito: "O PR adiciona validacao de entrada, mas deixa um segredo no codigo.",
  risco: "alto",
  arquivos: [
    { arquivo: "src/api.ts", mudanca: "carrega config e loga o boot", atencao: "segredo hardcoded" },
    { arquivo: "deploy/run.sh", mudanca: "chama o endpoint de health", atencao: "" },
  ],
  pontos: [
    { local: "deploy/run.sh:2", gravidade: "media", problema: "TLS desabilitado", sugestao: "remova --insecure" },
    { local: "src/api.ts:11", gravidade: "alta", problema: "segredo no codigo", sugestao: "mova para env" },
  ],
  elogio: "Boa cobertura do caminho feliz.",
};

describe("parseReview — saida estruturada do LLM", () => {
  it("aceita JSON cru", () => {
    const r = parseReview(JSON.stringify(REVIEW_JSON))!;
    expect(r.risco).toBe("alto");
    expect(r.pontos).toHaveLength(2);
  });

  it("aceita JSON embrulhado em cerca de codigo e prosa (comportamento real do modelo)", () => {
    const raw = "Claro! Segue a revisao:\n```json\n" + JSON.stringify(REVIEW_JSON) + "\n```\nEspero ter ajudado.";
    expect(parseReview(raw)?.veredito).toBe(REVIEW_JSON.veredito);
  });

  it("preenche campos opcionais ausentes", () => {
    const r = parseReview('{"veredito":"muda so o readme, entra sem risco","risco":"baixo"}')!;
    expect(r.arquivos).toEqual([]);
    expect(r.pontos).toEqual([]);
    expect(r.elogio).toBe("");
  });

  it("rejeita texto sem JSON, JSON quebrado e schema invalido", () => {
    expect(parseReview("nao consegui revisar este PR")).toBeNull();
    expect(parseReview('{"veredito": "x", ')).toBeNull();
    expect(parseReview('{"veredito":"curto demais nao, mas risco invalido","risco":"critico"}')).toBeNull();
    expect(parseReview('{"name":"revisar_pull_request","parameters":{"diff":"..."}}')).toBeNull();
  });
});

describe("anchorReview — corta alucinacao fora do diff", () => {
  const files = diffFiles(DIFF);

  it("lista os arquivos do diff", () => {
    expect(files).toEqual(["src/api.ts", "deploy/run.sh"]);
  });

  it("remove linha de tabela e ponto sobre arquivo inexistente", () => {
    const r = parseReview(JSON.stringify({
      ...REVIEW_JSON,
      arquivos: [...REVIEW_JSON.arquivos, { arquivo: "src/inventado.ts", mudanca: "nada", atencao: "" }],
      pontos: [...REVIEW_JSON.pontos, { local: "src/fantasma.ts:3", gravidade: "alta", problema: "x", sugestao: "y" }],
    }))!;
    const a = anchorReview(r, files);
    expect(a.arquivos.map((x) => x.arquivo)).toEqual(["src/api.ts", "deploy/run.sh"]);
    expect(a.pontos.map((p) => p.local)).toEqual(["deploy/run.sh:2", "src/api.ts:11"]);
  });

  it("casa arquivo citado so pelo basename", () => {
    const r = parseReview(JSON.stringify({ ...REVIEW_JSON, arquivos: [{ arquivo: "api.ts", mudanca: "x", atencao: "" }], pontos: [] }))!;
    expect(anchorReview(r, files).arquivos).toHaveLength(1);
  });

  it("preserva veredito mesmo quando tudo e descartado", () => {
    const r = parseReview(JSON.stringify({ ...REVIEW_JSON, arquivos: [{ arquivo: "z/nada.ts", mudanca: "x", atencao: "" }], pontos: [] }))!;
    const a = anchorReview(r, files);
    expect(a.arquivos).toEqual([]);
    expect(a.veredito).toBe(REVIEW_JSON.veredito);
  });
});

describe("resumo em tabela + mermaid (corpo do comentario no PR)", () => {
  const meta = {
    number: 7,
    title: "feat: algo novo",
    headRefName: "feat/x",
    baseRefName: "main",
    changedFiles: 3,
    additions: 120,
    deletions: 4,
  };

  it("tira o prefixo redundante do veredito (o cabecalho ja diz o PR)", () => {
    expect(stripPrPrefix("PR #5 em juninmd/app: adiciona rate limiting.")).toBe("Adiciona rate limiting.");
    expect(stripPrPrefix("PR #12 — troca o parser")).toBe("Troca o parser");
    expect(stripPrPrefix("Adiciona rate limiting.")).toBe("Adiciona rate limiting.");
    expect(stripPrPrefix("PR #5")).toBe("PR #5"); // so o prefixo: nao apaga tudo
  });

  it("tabela de arquivos vem do LLM, com atencao vazia virando travessao", () => {
    const t = filesTable(parseReview(JSON.stringify(REVIEW_JSON))!);
    expect(t).toContain("| Arquivo | O que muda | Atenção |");
    expect(t).toContain("| `src/api.ts` | carrega config e loga o boot | segredo hardcoded |");
    expect(t).toContain("| `deploy/run.sh` | chama o endpoint de health | — |");
  });

  it("pontos do LLM saem ordenados por gravidade", () => {
    const t = pointsTable(parseReview(JSON.stringify(REVIEW_JSON))!);
    expect(t).toContain("| Gravidade | Local | Problema | Sugestão |");
    expect(t.indexOf("🔴 alta")).toBeLessThan(t.indexOf("🟡 média"));
  });

  it("tabelas somem quando o LLM nao devolve linhas", () => {
    const vazio = parseReview('{"veredito":"so mexe em documentacao","risco":"baixo"}')!;
    expect(filesTable(vazio)).toBe("");
    expect(pointsTable(vazio)).toBe("");
  });

  it("escapa pipe vindo do LLM para nao quebrar a tabela", () => {
    const r = parseReview(JSON.stringify({
      ...REVIEW_JSON,
      arquivos: [{ arquivo: "src/api.ts", mudanca: "trata a | b", atencao: "" }],
      pontos: [],
    }))!;
    const linha = filesTable(r).split("\n")[2]!;
    expect(linha).toContain("trata a \\| b");
    expect(linha.match(/(?<!\\)\|/g)).toHaveLength(4); // 3 celulas + bordas
  });

  it("achados viram tabela com warn antes de info", () => {
    const t = findingsTable(auditDiff(DIFF));
    expect(t).toContain("| Local | Regra | Problema |");
    expect(t.indexOf("hardcoded-secret")).toBeLessThan(t.indexOf("console-log"));
    expect(t).toContain("`src/api.ts:11`");
  });

  it("sem achados a tabela vira uma linha limpa", () => {
    expect(findingsTable([])).toContain("Nenhum padrão de risco");
  });

  it("fileChurn conta linhas +/- por arquivo do diff", () => {
    expect(fileChurn(DIFF)).toEqual([
      { file: "src/api.ts", added: 3, removed: 1 },
      { file: "deploy/run.sh", added: 1, removed: 0 },
    ]);
  });

  it("mermaid mostra o arquivo alterado com o churn, agrupado por diretorio", () => {
    const m = changeMap(fileChurn(DIFF));
    expect(m.startsWith("```mermaid")).toBe(true);
    expect(m).toContain('subgraph D0["src"]');
    expect(m).toContain('F0["api.ts<br/>+3 / -1"]');
    expect(m).toContain('subgraph D1["deploy"]');
    expect(m).toContain('F1["run.sh<br/>+1 / -0"]');
  });

  it("destaca em vermelho so os arquivos com problema apontado", () => {
    const m = changeMap(fileChurn(DIFF), new Set(["deploy/run.sh"]));
    expect(m).toContain("classDef risco");
    expect(m).toContain("class F1 risco");
    expect(m).toContain("Em vermelho");
  });

  it("sem arquivo problematico nao pinta nada", () => {
    const m = changeMap(fileChurn(DIFF));
    expect(m).not.toContain("classDef risco");
    expect(m).not.toContain("Em vermelho");
  });

  it("ordena por churn e condensa a cauda alem de 12 arquivos", () => {
    const churn = Array.from({ length: 15 }, (_, i) => ({ file: `src/f${i}.ts`, added: i, removed: 0 }));
    const m = changeMap(churn);
    expect(m).toContain("+3 arquivos menores");
    expect(m).toContain("f14.ts<br/>+14 / -0"); // maior churn entra
    expect(m).not.toContain("f0.ts<br/>"); // menor churn fica de fora
  });

  it("escapa aspas do caminho para nao quebrar o mermaid", () => {
    const m = changeMap([{ file: 'src/a"b.ts', added: 1, removed: 0 }, { file: "src/c.ts", added: 1, removed: 0 }]);
    expect(m).toContain('F0["ab.ts');
  });

  it("nao desenha mapa para PR de 1 arquivo", () => {
    expect(changeMap([{ file: "src/a.ts", added: 1, removed: 0 }])).toBe("");
  });
});

describe("formatacao", () => {
  it("agrupa achados por arquivo", () => {
    const txt = formatDiffFindings(auditDiff(DIFF));
    expect(txt).toContain("src/api.ts");
    expect(txt).toContain("deploy/run.sh");
    expect(txt).toContain("L11");
  });

  it("mensagem limpa quando nao ha achados", () => {
    expect(formatDiffFindings([])).toContain("nenhum padrao de risco");
  });

  it("lista PRs com repo, numero e draft", () => {
    const prs: PrSummary[] = [
      { number: 7, title: "feat: algo", url: "https://x/7", author: "junin", repo: "junin/app", draft: true },
    ];
    const txt = formatPrList(prs, "@junin");
    expect(txt).toContain("#7");
    expect(txt).toContain("junin/app");
    expect(txt).toContain("draft");
  });

  it("avisa quando nao ha PR aberto", () => {
    expect(formatPrList([], "junin/app")).toContain("Nenhum PR aberto");
  });
});
