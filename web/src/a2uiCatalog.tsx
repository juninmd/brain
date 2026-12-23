// Catálogo A2UI do brain: o básico v1.0 + componentes de DevOps com visual próprio.
// O schema espelha src/brain/a2ui_catalog.py (mesmo CATALOG_ID e mesmas props).
import {z} from 'zod';
import {createComponentImplementation, type ReactCatalogComponent} from '@a2ui/react';
import {Catalog} from '@a2ui/web_core';
import {basicCatalog} from '@a2ui/web_core/catalogs/basic/v1';
import {ChildSchema, CommonSchemas} from '@a2ui/web_core/v1_0';

export const CATALOG_ID = 'https://brain.dev/a2ui/catalogs/devops/v1.json';

const Tone = z.enum(['success', 'warning', 'danger', 'info', 'neutral']).optional();
type ToneName = z.infer<typeof Tone>;
const S = CommonSchemas.DynamicString;

/** Só http(s): URLs vêm de dados de ferramentas (não confiáveis). */
export function safeUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null;
  } catch {
    return null;
  }
}

/** Nome de ícone Material Symbols: só letras, números e _ (o resto some). */
export function iconName(raw: unknown): string | null {
  return typeof raw === 'string' && /^[a-z0-9_]{1,40}$/.test(raw) ? raw : null;
}

const tone = (t: ToneName) => `tone-${t ?? 'neutral'}`;
const text = (v: unknown) => (v == null ? '' : String(v));

const Icon = ({name}: {name: unknown}) => {
  const n = iconName(name);
  return n ? (
    <span className="mb-icon material-symbols-outlined" aria-hidden="true">
      {n}
    </span>
  ) : null;
};

export const HeaderApi = {
  name: 'Header',
  schema: z.object({title: S, subtitle: S.optional(), icon: z.string().optional()}),
};
const Header = createComponentImplementation(HeaderApi, ({props}) => (
  <div className="mb-header">
    {iconName(props.icon) && (
      <div className="mb-header-icon">
        <Icon name={props.icon} />
      </div>
    )}
    <div className="mb-header-text">
      <div className="mb-header-title">{text(props.title)}</div>
      {props.subtitle ? <div className="mb-header-sub">{text(props.subtitle)}</div> : null}
    </div>
  </div>
));

export const StatusBadgeApi = {
  name: 'StatusBadge',
  schema: z.object({text: S, tone: Tone}),
};
const StatusBadge = createComponentImplementation(StatusBadgeApi, ({props}) => (
  <span className={`mb-badge ${tone(props.tone)}`}>
    <span className="mb-badge-dot" />
    {text(props.text)}
  </span>
));

export const MetricApi = {
  name: 'Metric',
  schema: z.object({
    label: S,
    value: S,
    hint: S.optional(),
    tone: Tone,
    icon: z.string().optional(),
    weight: z.number().optional(),
  }),
};
const Metric = createComponentImplementation(MetricApi, ({props}) => (
  <div className={`mb-metric ${tone(props.tone)}`}>
    <div className="mb-metric-label">
      <Icon name={props.icon} />
      {text(props.label)}
    </div>
    <div className="mb-metric-value">{text(props.value)}</div>
    {props.hint ? <div className="mb-metric-hint">{text(props.hint)}</div> : null}
  </div>
));

export const ProgressApi = {
  name: 'Progress',
  schema: z.object({label: S, value: CommonSchemas.DynamicNumber, tone: Tone}),
};
export function clampPct(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : 0;
}
const Progress = createComponentImplementation(ProgressApi, ({props}) => {
  const pct = clampPct(props.value);
  return (
    <div className={`mb-progress ${tone(props.tone)}`}>
      <div className="mb-progress-head">
        <span>{text(props.label)}</span>
        <span className="mb-progress-num">{Math.round(pct)}%</span>
      </div>
      <div className="mb-progress-track" role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
        <div className="mb-progress-fill" style={{width: `${pct}%`}} />
      </div>
    </div>
  );
});

export const ListItemApi = {
  name: 'ListItem',
  schema: z.object({
    title: S,
    subtitle: S.optional(),
    meta: S.optional(),
    status: S.optional(),
    tone: Tone,
    icon: z.string().optional(),
    imageUrl: S.optional(),
    url: S.optional(),
    trailing: ChildSchema.optional(),
  }),
};
const ListItem = createComponentImplementation(ListItemApi, ({props, buildChild}) => {
  const href = safeUrl(props.url);
  const img = safeUrl(props.imageUrl);
  const body = (
    <>
      {img ? (
        <img className="mb-item-thumb" src={img} alt="" loading="lazy" referrerPolicy="no-referrer" />
      ) : iconName(props.icon) ? (
        <div className={`mb-item-icon ${tone(props.tone)}`}>
          <Icon name={props.icon} />
        </div>
      ) : (
        <span className={`mb-item-bar ${tone(props.tone)}`} />
      )}
      <div className="mb-item-text">
        <div className="mb-item-title">{text(props.title)}</div>
        {props.subtitle ? <div className="mb-item-sub">{text(props.subtitle)}</div> : null}
      </div>
      <div className="mb-item-side">
        {props.status ? (
          <span className={`mb-badge ${tone(props.tone)}`}>
            <span className="mb-badge-dot" />
            {text(props.status)}
          </span>
        ) : null}
        {props.meta ? <span className="mb-item-meta">{text(props.meta)}</span> : null}
      </div>
    </>
  );
  return (
    <div className="mb-item">
      {href ? (
        <a className="mb-item-main" href={href} target="_blank" rel="noopener noreferrer nofollow">
          {body}
          <span className="mb-icon material-symbols-outlined mb-item-open" aria-hidden="true">
            open_in_new
          </span>
        </a>
      ) : (
        <div className="mb-item-main">{body}</div>
      )}
      {typeof props.trailing === 'string' && props.trailing ? (
        <div className="mb-item-trailing">{buildChild(props.trailing)}</div>
      ) : null}
    </div>
  );
});

const DEVOPS = [Header, StatusBadge, Metric, Progress, ListItem] as ReactCatalogComponent[];

const devopsCatalogAs = (id: string) =>
  new Catalog<ReactCatalogComponent>(
    id,
    '1.0',
    [...(basicCatalog.components.values() as Iterable<ReactCatalogComponent>), ...DEVOPS],
    [...basicCatalog.functions.values()],
  );

/** Básico + DevOps sob o ID do Brain. */
export const devopsCatalog = devopsCatalogAs(CATALOG_ID);
/** O mesmo catálogo com o ID antigo: painéis de conversas salvas antes da troca de nome. */
export const legacyDevopsCatalog = devopsCatalogAs('https://megabrain.dev/a2ui/catalogs/devops/v1.json');
