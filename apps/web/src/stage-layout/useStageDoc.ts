// Item 91 F681: loads one project file for the document viewer, through the layout's reader.
import { useEffect, useState } from 'react';
import type { FileContentView } from '@spekin/contracts';
import { useStageLayout } from './StageLayout';

const said = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function useStageDocFor(path: string | null): FileContentView | null {
  const layout = useStageLayout();
  const reader = layout?.reader ?? null;
  const id = layout?.view?.id ?? '';
  const [doc, setDoc] = useState<FileContentView | null>(null);
  useEffect(() => {
    setDoc(null);
    if (!path || !reader) return;
    let live = true;
    reader.content(id, path).then(
      (data) => live && setDoc(data),
      (e) => live && setDoc({ path, content: 'Could not read the file: ' + said(e), truncated: false, binary: false }),
    );
    return () => {
      live = false;
    };
  }, [reader, id, path]);
  return doc && doc.path === path ? doc : null;
}
