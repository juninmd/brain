/**
 * Transcricao de audio via whisper ASR webservice (cluster).
 * Endpoint: POST {base}/asr?task=transcribe&output=txt (multipart audio_file).
 */
export async function transcribe(whisperUrl: string, audio: ArrayBuffer, filename = "voice.ogg"): Promise<string> {
  const form = new FormData();
  form.append("audio_file", new Blob([audio]), filename);
  const res = await fetch(`${whisperUrl}/asr?task=transcribe&output=txt&encode=true`, { method: "POST", body: form });
  if (!res.ok) throw new Error(`whisper ${res.status}`);
  return (await res.text()).trim();
}
