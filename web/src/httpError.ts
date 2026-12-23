/**
 * O motivo que o servidor mandou num erro: `detail` do FastAPI ou `error` do controle de acesso
 * (403 "disponível só para admin", 413 "pedido grande demais"). Sem corpo JSON, o status.
 */
export async function errorText(res: Response): Promise<string> {
  try {
    const data = (await res.json()) as {detail?: unknown; error?: unknown};
    for (const why of [data.detail, data.error]) if (typeof why === 'string' && why.trim()) return why;
  } catch {
    /* corpo não-JSON */
  }
  return `${res.status} ${res.statusText}`.trim();
}
