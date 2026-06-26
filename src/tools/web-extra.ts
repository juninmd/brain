import type { Megabrain } from "../context.ts";
import { exec } from "./shell.ts";

function audited(mb: Megabrain, tool: string) {
  mb.audit.append({ type: "TOOL_CALL", actor: "webx", payload: { tool } });
}

interface HttpResult { status: number; body: string; headers: Record<string, string> }

export async function httpGet(mb: Megabrain, url: string, timeoutMs = 15_000): Promise<HttpResult> {
  audited(mb, "http.get");
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    const headers: Record<string, string> = {};
    res.headers.forEach((v, k) => { headers[k] = v; });
    return { status: res.status, body: await res.text(), headers };
  } finally {
    clearTimeout(timer);
  }
}

export async function httpPost(mb: Megabrain, url: string, body: unknown, contentType = "application/json"): Promise<HttpResult> {
  audited(mb, "http.post");
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": contentType },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  const headers: Record<string, string> = {};
  res.headers.forEach((v, k) => { headers[k] = v; });
  return { status: res.status, body: await res.text(), headers };
}

export async function httpHead(mb: Megabrain, url: string): Promise<Record<string, string>> {
  audited(mb, "http.head");
  const res = await fetch(url, { method: "HEAD" });
  const headers: Record<string, string> = {};
  res.headers.forEach((v, k) => { headers[k] = v; });
  return headers;
}

export async function checkUrl(mb: Megabrain, url: string): Promise<{ ok: boolean; status: number; latencyMs: number }> {
  audited(mb, "web.checkurl");
  const start = Date.now();
  try {
    const res = await fetch(url, { method: "HEAD" });
    return { ok: res.ok, status: res.status, latencyMs: Date.now() - start };
  } catch {
    return { ok: false, status: 0, latencyMs: Date.now() - start };
  }
}

export async function checkSsl(mb: Megabrain, host: string): Promise<{ valid: boolean; expiresDays: number; issuer: string }> {
  audited(mb, "web.sslcheck");
  const tls = await import("node:tls");
  return new Promise((resolve) => {
    const s = tls.connect(443, host, { servername: host, rejectUnauthorized: false }, () => {
      const cert = s.getPeerCertificate();
      const days = Math.round((new Date(cert.valid_to).getTime() - Date.now()) / 86400000);
      s.end();
      const issuer = Array.isArray(cert.issuer?.O) ? cert.issuer.O[0]! : (cert.issuer?.O ?? "");
      resolve({ valid: days > 0, expiresDays: days, issuer });
    });
    s.setTimeout(10_000, () => { s.destroy(); resolve({ valid: false, expiresDays: 0, issuer: "timeout" }); });
    s.on("error", () => resolve({ valid: false, expiresDays: 0, issuer: "erro" }));
  });
}

export async function dnsLookup(mb: Megabrain, host: string): Promise<string[]> {
  audited(mb, "web.dns");
  const dns = await import("node:dns/promises");
  const addresses = await dns.resolve4(host);
  return addresses;
}

export async function pingHost(mb: Megabrain, host: string, count = 3): Promise<string> {
  audited(mb, "web.ping");
  const isWin = process.platform === "win32";
  const cmd = isWin ? "ping" : "ping";
  const args = isWin ? ["-n", String(count), host] : ["-c", String(count), host];
  try {
    const out = await exec(cmd, args, { timeoutMs: 30_000 });
    return out.stdout.split("\n").filter((l) => l.includes("ms") || l.includes("time")).slice(-2).join("\n").trim();
  } catch {
    return "host inatingivel";
  }
}

export async function whoisLookup(mb: Megabrain, domain: string): Promise<string> {
  audited(mb, "web.whois");
  try {
    const out = await exec("whois", [domain], { timeoutMs: 15_000 });
    return out.stdout.split("\n").filter((l) => /^(Domain|Registr|Creation|Expir|Name Server|Status)/i.test(l)).slice(0, 10).join("\n");
  } catch {
    return "consulta whois indisponivel";
  }
}

export async function checkPort(mb: Megabrain, host: string, port: number): Promise<boolean> {
  audited(mb, "web.portcheck");
  const net = await import("node:net");
  return new Promise((resolve) => {
    const sock = new net.Socket();
    sock.setTimeout(3000);
    sock.on("connect", () => { sock.destroy(); resolve(true); });
    sock.on("error", () => resolve(false));
    sock.on("timeout", () => { sock.destroy(); resolve(false); });
    sock.connect(port, host);
  });
}
