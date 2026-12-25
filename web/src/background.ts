import {useCallback, useEffect, useRef, useState} from 'react';
import {shrink} from './attachments';
import {tr} from './i18n';

// Imagem de fundo da interface. Fica só neste navegador (IndexedDB): não vai para o servidor.
const DB = 'brain';
const STORE = 'background';
const KEY = 'image';
/** Diz que há imagem salva e avisa as outras abas (evento `storage`) quando ela muda. */
const FLAG = 'brain.background';
const MAX_SIDE = 2560;
const MAX_BYTES = 30_000_000;
const TYPES = ['image/png', 'image/jpeg', 'image/webp'];
export const ACCEPT = TYPES.join(',');

/** Motivo para recusar o arquivo, ou null. */
export function refusal(file: {type: string; size: number}): string | null {
  if (!TYPES.includes(file.type)) return tr('Envie uma imagem PNG, JPEG ou WebP.');
  if (file.size > MAX_BYTES) return tr('A imagem passa de 30 MB.');
  return null;
}

async function store<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await new Promise<IDBDatabase>((ok, fail) => {
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onsuccess = () => ok(open.result);
    open.onerror = () => fail(open.error);
  });
  try {
    return await new Promise<T>((ok, fail) => {
      const tx = db.transaction(STORE, mode);
      const req = run(tx.objectStore(STORE));
      tx.oncomplete = () => ok(req.result);
      tx.onabort = () => fail(tx.error ?? req.error);
    });
  } finally {
    db.close();
  }
}

export type Background = {url: string | null; error: string | null; choose: (f: File) => Promise<void>; clear: () => Promise<void>};

export function useBackground(): Background {
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0); // a leitura antiga que termina depois não troca a imagem nova

  const load = useCallback(async () => {
    const turn = ++latest.current;
    const blob = localStorage.getItem(FLAG) ? await store<Blob | undefined>('readonly', s => s.get(KEY)) : undefined;
    if (turn === latest.current) setUrl(blob ? URL.createObjectURL(blob) : null);
  }, []);

  useEffect(() => {
    const read = () => void load().catch(() => setUrl(null)); // armazenamento bloqueado: fica o fundo do tema
    const onStorage = (e: StorageEvent) => e.key === FLAG && read();
    read();
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [load]);
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url]);

  const choose = async (file: File) => {
    const why = refusal(file);
    setError(why);
    if (why) return;
    try {
      const image = await shrink(file, MAX_SIDE).catch(() => {
        throw new Error(tr('Não consegui abrir a imagem {name}.', {name: file.name}));
      });
      await store('readwrite', s => s.put(image, KEY));
      localStorage.setItem(FLAG, String(Date.now()));
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const clear = async () => {
    setError(null);
    try {
      await store('readwrite', s => s.delete(KEY));
      localStorage.removeItem(FLAG);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  return {url, error, choose, clear};
}
