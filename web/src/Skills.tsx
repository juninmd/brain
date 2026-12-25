import {useCallback, useEffect, useMemo, useState, type FormEvent} from 'react';
import {createPortal} from 'react-dom';
import {BookMarked, Check, CircleAlert, FileText, History, Lock, Pencil, Plus, Puzzle, ShieldCheck, Sparkles, Trash2, TriangleAlert, X} from 'lucide-react';
import {
  SKILL_TEMPLATE,
  createSkill,
  deleteSkill,
  listSkills,
  previewFrontmatter,
  setSkillEnabled,
  skillBody,
  updateSkill,
  type SkillInfo,
} from './skillsApi';
import {takeDraft} from './skillDraft';
import {RemovedList, VersionsDrawer} from './Versions';
import type {Removed} from './versionsApi';
import {locale, tr} from './i18n';
import {Rich} from './Rich';

export function SkillsPage({onChanged}: {onChanged: () => void}) {
  const [skills, setSkills] = useState<SkillInfo[]>([]);
  const [removed, setRemoved] = useState<Removed[]>([]);
  const [history, setHistory] = useState<string | null>(null);
  const [enabled, setEnabled] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{markdown: string; name: string | null} | null>(null);
  const [viewing, setViewing] = useState<SkillInfo | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    listSkills()
      .then(r => {
        setSkills(r.skills);
        setRemoved(r.removed);
        setEnabled(r.enabled);
        setError(null);
      })
      .catch(e => setError(String(e.message ?? e)))
      .finally(() => setLoading(false));
  }, []);
  useEffect(load, [load]);
  // "Salvar como skill" numa conversa: abre o editor já com o rascunho, para revisar.
  useEffect(() => {
    const draft = takeDraft();
    if (draft) setEditing({markdown: draft, name: null});
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  const done = (msg: string) => {
    setEditing(null);
    setHistory(null);
    setToast(msg);
    load();
    onChanged();
  };

  const act = async (fn: () => Promise<unknown>, msg: string) => {
    try {
      await fn();
      setConfirmDelete(null);
      done(msg);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const custom = skills.filter(s => s.source === 'custom');
  const gitops = skills.filter(s => s.source === 'gitops');
  const fromPlugins = skills.filter(s => s.source === 'plugin');
  const active = skills.filter(s => s.enabled).length;

  const card = (s: SkillInfo) => (
    <SkillCard
      key={`${s.source}-${s.name}`}
      skill={s}
      onView={() => setViewing(s)}
      onToggle={() => void act(() => setSkillEnabled(s.name, !s.enabled), tr(s.enabled ? '{name} desligada.' : '{name} ligada.', {name: s.name}))}
      onHistory={s.source === 'custom' ? () => setHistory(s.name) : undefined}
      onEdit={s.source === 'custom' ? () => setEditing({markdown: s.markdown, name: s.name}) : undefined}
      onDelete={s.source === 'custom' ? () => setConfirmDelete(s.name) : undefined}
      confirming={confirmDelete === s.name}
      onConfirm={() => void act(() => deleteSkill(s.name), tr('{name} removida.', {name: s.name}))}
      onCancel={() => setConfirmDelete(null)}
    />
  );

  return (
    <div className="settings skills">
      <header className="settings-head">
        <div>
          <h1>Skills</h1>
          <p className="muted">
            {tr('Receitas de como fazer tarefas recorrentes. O agente vê só o nome e a descrição de cada uma e carrega as instruções quando a pergunta combina.')}
          </p>
        </div>
        <button className="btn primary" onClick={() => setEditing({markdown: SKILL_TEMPLATE, name: null})}>
          <Plus size={16} /> {tr('Nova skill')}
        </button>
      </header>

      {error && <div className="banner"><CircleAlert size={16} /> {error}</div>}
      {!enabled && !loading && (
        <div className="banner info"><CircleAlert size={16} /> <Rich text="Skills desligadas (<code>SKILLS_ENABLED=false</code>): o agente não vê nenhuma." /></div>
      )}

      <section className="memory-stats">
        <div className="stat glass"><Sparkles size={18} /><div><strong>{loading ? '—' : active}</strong><span>{tr('ativas')}</span></div></div>
        <div className="stat glass"><Lock size={18} /><div><strong>{loading ? '—' : gitops.length}</strong><span>{tr('do GitOps')}</span></div></div>
        <div className="stat glass"><Pencil size={18} /><div><strong>{loading ? '—' : custom.length}</strong><span>{tr('criadas aqui')}</span></div></div>
        <div className="stat glass"><ShieldCheck size={18} /><div><strong>0</strong><span>{tr('scripts executados, por design')}</span></div></div>
      </section>

      <section>
        <h2 className="section-title">{tr('Criadas por você')} <span className="count">{custom.length}</span></h2>
        {loading ? (
          <div className="skeleton-grid"><div className="skeleton" /><div className="skeleton" /></div>
        ) : custom.length === 0 ? (
          <button className="empty-card glass" onClick={() => setEditing({markdown: SKILL_TEMPLATE, name: null})}>
            <BookMarked size={22} />
            <strong>{tr('Nenhuma skill criada ainda')}</strong>
            <span>{tr('Escreva um SKILL.md com o passo a passo de algo que você pede sempre. Vale na próxima mensagem.')}</span>
          </button>
        ) : (
          <div className="server-grid">{custom.map(card)}</div>
        )}
      </section>

      {fromPlugins.length > 0 && (
        <section>
          <h2 className="section-title">{tr('De plugins')} <span className="count">{fromPlugins.length}</span></h2>
          <p className="muted small section-sub">
            <Rich
              text="Vieram de <a>plugins instalados</a>. Dá para desligar uma a uma; para tirar todas, remova o plugin."
              tags={{a: s => <a href="#plugins">{s}</a>}}
            />
          </p>
          <div className="server-grid">{fromPlugins.map(card)}</div>
        </section>
      )}

      <section>
        <h2 className="section-title">{tr('Do repositório (GitOps)')} <span className="count">{gitops.length}</span></h2>
        <p className="muted small section-sub">
          <Rich text="Pastas em <code>skills/</code> no repositório do Brain. Para mudar, abra um PR; aqui dá para ligar e desligar." />
        </p>
        <div className="server-grid">{gitops.map(card)}</div>
      </section>

      <RemovedList
        kind="skills"
        items={removed}
        onRestored={n => done(tr('{name} restaurada.', {name: n}))}
        onPurged={n => done(tr('Histórico de {name} apagado.', {name: n}))}
        onError={setError}
      />

      {history &&
        createPortal(
          <VersionsDrawer<string> kind="skills" name={history} toText={md => md.trimEnd()} onClose={() => setHistory(null)} onRestored={() => done(tr('{name} restaurada.', {name: history}))} />,
          document.body,
        )}
      {editing &&
        createPortal(
          <SkillForm
            key={editing.name ?? 'new'}
            initial={editing.markdown}
            name={editing.name}
            onClose={() => setEditing(null)}
            onSaved={n => done(editing.name ? tr('{name} atualizada.', {name: n}) : tr('{n} criada. O agente já pode usar.', {n}))}
          />,
          document.body,
        )}
      {viewing && createPortal(<SkillViewer skill={viewing} onClose={() => setViewing(null)} />, document.body)}
      {toast && createPortal(<div className="toast" role="status"><Check size={16} /> {toast}</div>, document.body)}
    </div>
  );
}

function SkillCard({
  skill: s,
  onView,
  onToggle,
  onHistory,
  onEdit,
  onDelete,
  confirming,
  onConfirm,
  onCancel,
}: {
  skill: SkillInfo;
  onView: () => void;
  onToggle: () => void;
  onHistory?: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
  confirming: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <article className={`server-card glass skill-card ${s.enabled ? '' : 'off'}`}>
      <div className="server-top">
        <span className="int-icon skill"><BookMarked size={16} /></span>
        <div className="server-id">
          <strong>{s.name}</strong>
          <span className="mono muted">{s.source === 'gitops' ? `skills/${s.name}` : s.plugin ? `plugin ${s.plugin}` : tr('por @{updated_by}', {updated_by: s.updated_by ?? '?'})}</span>
        </div>
        {s.source === 'gitops' ? (
          <span className="tag" title={tr('Gerenciada pelo GitOps')}><Lock size={12} /> GitOps</span>
        ) : s.source === 'plugin' ? (
          <span className="tag ui"><Puzzle size={12} /> Plugin</span>
        ) : (
          <span className="tag ui">UI</span>
        )}
      </div>
      {s.error ? (
        <p className="server-desc error"><TriangleAlert size={14} /> {s.error}</p>
      ) : (
        <p className="server-desc">{s.description}</p>
      )}
      <div className="badges">
        {s.resources.length > 0 && (
          <span className="badge"><FileText size={13} /> {tr(s.resources.length === 1 ? '{n} anexo' : '{n} anexos', {n: s.resources.length})}</span>
        )}
        <span className="badge read_only"><ShieldCheck size={13} /> {tr('Só instruções')}</span>
      </div>
      <div className="server-actions">
        {confirming ? (
          <>
            <span className="muted small">{tr('Remover {name}?', {name: s.name})}</span>
            <span className="grow" />
            <button className="btn ghost" onClick={onCancel}>{tr('Cancelar')}</button>
            <button className="btn danger" onClick={onConfirm}><Trash2 size={14} /> {tr('Remover')}</button>
          </>
        ) : (
          <>
            <label className="switch" title={s.enabled ? tr('Desligar') : tr('Ligar')}>
              <input type="checkbox" checked={s.enabled} disabled={!!s.error} onChange={onToggle} />
              <span className="track" />
              <span className="small">{s.enabled ? tr('Ligada') : tr('Desligada')}</span>
            </label>
            <span className="grow" />
            <button className="btn ghost" onClick={onView}>{tr('Ver')}</button>
            {onHistory && <button className="btn ghost" onClick={onHistory} aria-label={tr('Histórico de {name}', {name: s.name})} title={tr('Histórico de {name}', {name: s.name})}><History size={14} /></button>}
            {onEdit && <button className="btn ghost" onClick={onEdit} aria-label={tr('Editar {name}', {name: s.name})}><Pencil size={14} /></button>}
            {onDelete && <button className="btn ghost" onClick={onDelete} aria-label={tr('Remover {name}', {name: s.name})}><Trash2 size={14} /></button>}
          </>
        )}
      </div>
    </article>
  );
}

function SkillForm({
  initial,
  name,
  onClose,
  onSaved,
}: {
  initial: string;
  name: string | null;
  onClose: () => void;
  onSaved: (name: string) => void;
}) {
  const [markdown, setMarkdown] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fm = useMemo(() => previewFrontmatter(markdown), [markdown]);
  const kebab = !!fm?.name && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(fm.name);
  const renamed = name !== null && fm?.name !== name;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const s = name ? await updateSkill(name, markdown) : await createSkill(markdown);
      onSaved(s.name);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="drawer-backdrop" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <form className="drawer wide" onSubmit={submit} aria-label={name ? tr('Editar {name}', {name}) : tr('Nova skill')}>
        <header className="drawer-head">
          <div>
            <h2>{name ? tr('Editar {name}', {name}) : tr('Nova skill')}</h2>
            <p className="muted small">
              <Rich
                text="Formato <a>Agent Skills</a>: frontmatter com <code>name</code> e <code>description</code>, depois as instruções."
                tags={{a: s => <a href="https://agentskills.io/specification" target="_blank" rel="noreferrer">{s}</a>}}
              />
            </p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label={tr('Fechar')}><X size={18} /></button>
        </header>

        <div className="drawer-body">
          <label className={`field ${fm && (!kebab || renamed) ? 'invalid' : ''}`}>
            <span>SKILL.md</span>
            <textarea className="mono skill-editor" value={markdown} onChange={e => setMarkdown(e.target.value)} rows={20} spellCheck={false} autoFocus />
            <small>
              {!fm
                ? tr('Comece com o frontmatter entre linhas ---.')
                : renamed
                  ? tr('Não dá para renomear: crie outra skill.')
                  : !kebab
                    ? tr('name precisa ser kebab-case (a-z, 0-9 e hífens).')
                    : tr('{n} / 32.000 caracteres', {n: markdown.length.toLocaleString(locale())})}
            </small>
          </label>

          {fm && (
            <div className="skill-preview glass">
              <span className="muted small">{tr('O agente vê no catálogo')}</span>
              <strong>{fm.name || '—'}</strong>
              <span>{fm.description || tr('sem descrição')}</span>
            </div>
          )}

          <div className="banner info">
            <ShieldCheck size={16} /> {tr('Skills são só instruções: não rodam scripts, não ganham ferramentas e não pulam aprovação. Texto com cara de token ou senha é recusado.')}
          </div>
          {error && <div className="banner"><CircleAlert size={16} /> {error}</div>}
        </div>

        <footer className="drawer-foot">
          <span className="grow" />
          <button type="button" className="btn ghost" onClick={onClose}>{tr('Cancelar')}</button>
          <button className="btn primary" disabled={saving || !fm || !kebab || renamed}>
            <Check size={16} /> {saving ? tr('Salvando…') : name ? tr('Salvar') : tr('Criar skill')}
          </button>
        </footer>
      </form>
    </div>
  );
}

function SkillViewer({skill, onClose}: {skill: SkillInfo; onClose: () => void}) {
  return (
    <div className="drawer-backdrop" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className="drawer wide" role="dialog" aria-label={skill.name}>
        <header className="drawer-head">
          <div>
            <h2>{skill.name}</h2>
            <p className="muted small">{skill.description}</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label={tr('Fechar')}><X size={18} /></button>
        </header>
        <div className="drawer-body">
          <pre className="skill-body">{skillBody(skill.markdown)}</pre>
          {skill.resources.length > 0 && (
            <div className="field">
              <span>{tr('Anexos (carregados sob demanda)')}</span>
              <div className="badges">{skill.resources.map(r => <span key={r} className="badge mono"><FileText size={13} /> {r}</span>)}</div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
