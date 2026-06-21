/**
 * Text-to-speech via endpoint OpenAI-compatible (LiteLLM /audio/speech).
 * Pede mp3 p/ enviar direto no Telegram (sendAudio), sem reencode.
 */
export interface TtsOpts {
  baseUrl: string; // .../v1
  apiKey: string;
  model: string;
  voice: string;
}

export async function synthesize(o: TtsOpts, text: string): Promise<ArrayBuffer> {
  const res = await fetch(`${o.baseUrl}/audio/speech`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${o.apiKey}` },
    body: JSON.stringify({ model: o.model, input: text, voice: o.voice, response_format: "mp3" }),
  });
  if (!res.ok) throw new Error(`tts ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res.arrayBuffer();
}
