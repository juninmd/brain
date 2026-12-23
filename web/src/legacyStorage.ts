// Preferências salvas quando o app se chamava megabrain passam para as chaves novas.
// Importado antes do App: tema e menu são lidos assim que os módulos carregam.
const OLD = 'megabrain.';

export function migrateStorage(storage: Storage): void {
  const keys = Array.from({length: storage.length}, (_, i) => storage.key(i)).filter((k): k is string => !!k?.startsWith(OLD));
  for (const key of keys) {
    const renamed = `brain.${key.slice(OLD.length)}`;
    const value = storage.getItem(key);
    if (value !== null && storage.getItem(renamed) === null) storage.setItem(renamed, value);
    storage.removeItem(key);
  }
}

try {
  migrateStorage(localStorage);
  migrateStorage(sessionStorage);
} catch {
  /* armazenamento bloqueado pelo navegador */
}
