import { readEntries, verifyChain } from "./log.ts";

/**
 * CLI: valida a integridade da cadeia de auditoria. Exit !=0 se quebrada.
 * NAO carrega a config completa de propósito: verificar adulteração e uma
 * operação forense que nao pode depender de chaves de LLM/segredos.
 */
const file = `${process.env.AUDIT_DIR ?? "./audit"}/audit.jsonl`;
const entries = readEntries(file);
const res = verifyChain(entries);

if (res.ok) {
  console.log(`audit OK — ${entries.length} entradas, cadeia integra.`);
  process.exit(0);
}
console.error(`audit CORROMPIDO na entrada #${res.brokenAt}: ${res.reason}`);
process.exit(1);
