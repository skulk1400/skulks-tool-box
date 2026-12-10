import { useEffect } from 'react';
import type { ToolId } from '../catalog';
import { useTools } from '../state/ToolsContext';

export function useRecordToolOpen(id: ToolId): void {
  const { markToolOpened } = useTools();
  useEffect(() => { markToolOpened(id); }, [id, markToolOpened]);
}
