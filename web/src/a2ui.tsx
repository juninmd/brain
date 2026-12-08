// Integração A2UI v1.0: um MessageProcessor por conversa, superfícies renderizadas inline.
import {useEffect, useMemo, useState} from 'react';
import {A2uiSurface, MarkdownContext, type ReactCatalogComponent} from '@a2ui/react';
import {injectStyles} from '@a2ui/react/styles';
import {MessageProcessor, type ActionPayload, type SurfaceModel} from '@a2ui/web_core';
import {basicCatalog} from '@a2ui/web_core/catalogs/basic/v1';
import {renderMarkdown} from '@a2ui/markdown-it';

injectStyles();

export type Processor = MessageProcessor<ReactCatalogComponent>;

type Envelope = Record<string, unknown> & {
  createSurface?: {surfaceId?: string};
  updateComponents?: {surfaceId?: string};
  updateDataModel?: {surfaceId?: string};
  deleteSurface?: {surfaceId?: string};
};

/** IDs de superfície citados por um lote de mensagens (na ordem). */
export function surfaceIds(messages: unknown[]): string[] {
  const ids: string[] = [];
  for (const m of messages as Envelope[]) {
    const id =
      m.createSurface?.surfaceId ??
      m.updateComponents?.surfaceId ??
      m.updateDataModel?.surfaceId ??
      m.deleteSurface?.surfaceId;
    if (id && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

/**
 * Entrega um lote ao processador. Se o modelo recriar uma superfície que já existe,
 * a antiga é apagada antes (o protocolo exige IDs únicos durante a vida do renderer).
 */
export function deliver(processor: Processor, messages: unknown[]): string | null {
  try {
    for (const m of messages as Envelope[]) {
      const id = m.createSurface?.surfaceId;
      if (id && processor.model.surfacesMap.has(id)) {
        processor.processMessages([{version: '1.0', deleteSurface: {surfaceId: id}}] as never);
      }
    }
    processor.processMessages(messages as never);
    return null;
  } catch (err) {
    console.error('A2UI: lote rejeitado', err);
    return err instanceof Error ? err.message : String(err);
  }
}

export function useProcessor(onAction: (a: ActionPayload) => void, resetKey: string): Processor {
  return useMemo(() => new MessageProcessor<ReactCatalogComponent>([basicCatalog], onAction), [resetKey]);
}

function useSurfaces(processor: Processor): ReadonlyMap<string, SurfaceModel<ReactCatalogComponent>> {
  const [, setTick] = useState(0);
  useEffect(() => {
    const bump = () => setTick(t => t + 1);
    const a = processor.onSurfaceCreated(bump);
    const b = processor.onSurfaceDeleted(bump);
    return () => {
      a.unsubscribe();
      b.unsubscribe();
    };
  }, [processor]);
  return processor.model.surfacesMap;
}

export function SurfaceBlock({processor, ids}: {processor: Processor; ids: string[]}) {
  const surfaces = useSurfaces(processor);
  const live = ids.map(id => surfaces.get(id)).filter(Boolean) as SurfaceModel<ReactCatalogComponent>[];
  if (!live.length) return null;
  return (
    <MarkdownContext.Provider value={renderMarkdown}>
      {live.map(s => (
        <div className="surface" key={s.id} data-surface={s.id}>
          <div className="surface-tag">
            <span className="dot" /> A2UI · {s.id}
          </div>
          <div className="surface-body a2ui-dark">
            <A2uiSurface surface={s} />
          </div>
        </div>
      ))}
    </MarkdownContext.Provider>
  );
}
