import type { Megabrain } from "../context.ts";

const UA = "Megabrain/1.0 (research; responsible-autonomy)";
const TEXT_CAP = 8_000;

function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s{2,}/g, " ")
    .trim()
    .slice(0, TEXT_CAP);
}

export interface WebPage {
  url: string;
  text: string;
  fetchedAt: string;
}

/** Busca uma URL e retorna texto limpo. Rate: sem limite interno — caller e responsavel. */
export async function fetchPage(mb: Megabrain, actor: string, url: string): Promise<WebPage> {
  mb.kill.assertAlive();
  const res = await fetch(url, {
    headers: { "user-agent": UA, accept: "text/html,text/plain,*/*" },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`fetch ${url} -> HTTP ${res.status}`);
  const ct = res.headers.get("content-type") ?? "";
  const raw = await res.text();
  const text = ct.includes("html") ? stripHtml(raw) : raw.slice(0, TEXT_CAP);
  mb.audit.append({ type: "TOOL_CALL", actor, payload: { tool: "web.fetch", url, chars: text.length } });
  return { url, text, fetchedAt: new Date().toISOString() };
}

export interface SearchResult {
  title: string;
  url: string;
  snippet: string;
}

/** DuckDuckGo HTML search — sem API key, sem tracking. Retorna ate `limit` resultados. */
export async function searchWeb(mb: Megabrain, actor: string, query: string, limit = 5): Promise<SearchResult[]> {
  mb.kill.assertAlive();
  const searchUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
  const res = await fetch(searchUrl, {
    method: "GET",
    headers: { "user-agent": UA, accept: "text/html" },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`DDG falhou: HTTP ${res.status}`);
  const html = await res.text();
  const results = parseDDG(html).slice(0, limit);
  mb.audit.append({ type: "TOOL_CALL", actor, payload: { tool: "web.search", query: query.slice(0, 80), hits: results.length } });
  return results;
}

function parseDDG(html: string): SearchResult[] {
  const results: SearchResult[] = [];
  const blocks = html.match(/<div class="result[^"]*"[\s\S]*?(?=<div class="result|<div id="nav|$)/g) ?? [];
  for (const block of blocks) {
    const titleM = block.match(/<a[^>]+class="result__a"[^>]*>([^<]+)<\/a>/);
    const urlM = block.match(/uddg=([^&"]+)/);
    const snippetM = block.match(/<a[^>]+class="result__snippet"[^>]*>([\s\S]*?)<\/a>/);
    if (!titleM || !urlM) continue;
    results.push({
      title: titleM[1]!.trim(),
      url: decodeURIComponent(urlM[1]!),
      snippet: snippetM ? stripHtml(snippetM[1]!) : "",
    });
  }
  return results;
}
