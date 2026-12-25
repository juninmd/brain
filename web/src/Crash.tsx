import {Component, lazy, type ComponentType, type ReactNode} from 'react';
import {TriangleAlert} from 'lucide-react';
import {tr} from './i18n';

/** A página não chegou: um deploy trocou os arquivos com a tela aberta, ou a rede caiu. */
export class PageGone extends Error {}

/** `lazy` para as páginas do menu, que diz qual foi o problema quando o arquivo não vem. */
export const page = <P,>(load: () => Promise<ComponentType<P>>) =>
  lazy(async () => {
    try {
      return {default: await load()};
    } catch (err) {
      throw new PageGone(err instanceof Error ? err.message : String(err));
    }
  });

export function crashText(error: unknown): {title: string; detail: string} {
  if (error instanceof PageGone)
    return {
      title: tr('Não deu para abrir esta tela'),
      detail: tr('Pode ter saído uma versão nova do Brain, ou a conexão caiu. Recarregar costuma resolver.'),
    };
  return {title: tr('Esta tela deu erro'), detail: error instanceof Error ? error.message : String(error)};
}

export function CrashCard({error}: {error: unknown}) {
  const {title, detail} = crashText(error);
  return (
    <div className="page">
      <div className="empty-card glass" role="alert">
        <TriangleAlert size={22} />
        <strong>{title}</strong>
        <span>{detail}</span>
        <button className="btn primary" onClick={() => location.reload()}>
          {tr('Recarregar')}
        </button>
      </div>
    </div>
  );
}

type Props = {children: ReactNode; fallback?: (error: unknown) => ReactNode};

/** Segura o erro de desenho num pedaço da tela. Sem isto, o React apaga a página inteira. */
export class Boundary extends Component<Props, {error: unknown; failed: boolean}> {
  state = {error: null as unknown, failed: false};

  static getDerivedStateFromError(error: unknown) {
    return {error, failed: true};
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return this.props.fallback ? this.props.fallback(this.state.error) : <CrashCard error={this.state.error} />;
  }
}
