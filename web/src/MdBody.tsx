import {Fragment, useMemo} from 'react';
import {useCopy} from './CopyButton';
import {tr} from './i18n';
import {renderMdParts} from './markdown';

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
          <div key={i} className="code-wrap">
            <div className="code-head">
              <span className="code-lang">{part.lang}</span>
              <CodeCopy text={part.text} />
            </div>
            <div className="code-body" dangerouslySetInnerHTML={{__html: part.html}} />
          </div>
        ),
      )}
    </>
  );
}
