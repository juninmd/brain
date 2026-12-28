import {Fragment, useMemo, useState} from 'react';
import {ChevronDown, ChevronUp} from 'lucide-react';
import {useCopy} from './CopyButton';
import {foldLabel, shouldFoldCode} from './codeFold';
import {tr} from './i18n';
import {renderMdParts, type MdPart} from './markdown';

function CodeCopy({text}: {text: string}) {
  const {state, copy} = useCopy(() => text);
  const label = state ? (state.ok ? tr('Copiado') : tr('Não consegui copiar')) : tr('Copiar código');
  return (
    <span className="copy">
      <button type="button" className="code-copy" onClick={() => void copy()} aria-label={tr('Copiar código')} title={tr('Copiar código')}>
        {label}
      </button>
      {/* Fora do botão: região viva dentro de botão não é lida por leitor de tela. */}
      <span className="sr-only" role="status">{state ? (state.ok ? tr('Copiado') : tr('Não consegui copiar')) : ''}</span>
    </span>
  );
}

function CodeBlock({part}: {part: Extract<MdPart, {type: 'code'}>}) {
  const foldable = shouldFoldCode(part.text);
  const [override, setOverride] = useState<boolean | null>(null);
  const open = !foldable || (override ?? false);
  const label = foldable ? foldLabel(part.text, open) : '';
  return (
    <div className="code-wrap">
      <div className="code-head">
        <span className="code-lang">{part.lang}</span>
        <div className="code-actions">
          {foldable && (
            <button
              type="button"
              className="code-fold"
              onClick={() => setOverride(!open)}
              aria-expanded={open}
              aria-label={label}
              title={label}
            >
              {open ? <ChevronUp size={14} aria-hidden /> : <ChevronDown size={14} aria-hidden />}
              {label}
            </button>
          )}
          <CodeCopy text={part.text} />
        </div>
      </div>
      <div className={`code-body${open ? '' : ' collapsed'}`} dangerouslySetInnerHTML={{__html: part.html}} />
    </div>
  );
}

/** Renderiza o markdown da resposta com cabeçalho e botão de copiar em cada bloco de código. */
export function MdBody({text}: {text: string}) {
  const parts = useMemo(() => renderMdParts(text), [text]);
  return (
    <>
      {parts.map((part, i) =>
        part.type === 'html' ? (
          <Fragment key={i}>
            <div className="md-html" dangerouslySetInnerHTML={{__html: part.html}} />
          </Fragment>
        ) : (
          <CodeBlock key={i} part={part} />
        ),
      )}
    </>
  );
}
