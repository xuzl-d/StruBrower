import { useEffect, useMemo, useRef, useState } from 'react';
import type { ProjectDocument } from '../bim/types';
import { createId } from '../bim/id';
import { diffDocuments } from '../collab/diff';

interface Backup { key: string; scope: string; timestamp: number; document: ProjectDocument }
let database: Promise<IDBDatabase> | undefined;
function open() {
  return database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('strubrowser.pending', 1);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore('pending', { keyPath: 'key' });
      store.createIndex('scope', 'scope');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function pending(action: (store: IDBObjectStore) => IDBRequest) {
  const db = await open();
  return new Promise<unknown>((resolve, reject) => {
    const tx = db.transaction('pending', 'readwrite');
    const request = action(tx.objectStore('pending'));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error);
  });
}

// 每个页面只清理自己确认成功的快照，避免同账号多窗口相互覆盖。
export function useRecovery(user: string | undefined, project: ProjectDocument, saved: boolean) {
  const scope = user ? JSON.stringify([user, project.id]) : '';
  const key = useMemo(() => scope + createId(), [scope]);
  const written = useRef('');
  const [backups, setBackups] = useState<Backup[]>([]);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setBackups([]);
    setFailed(false);
    if (!scope) return;
    let cancelled = false;
    void pending((store) => store.index('scope').getAll(scope)).then((rows) => {
      if (cancelled) return;
      const items = (rows as Backup[]).filter((item) => item.key !== key && diffDocuments(project, item.document));
      setBackups(items.sort((a, b) => b.timestamp - a.timestamp));
    }).catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [scope, key]);
  useEffect(() => {
    if (!scope) return;
    if (saved) {
      if (written.current === key) {
        written.current = '';
        void pending((store) => store.delete(key)).catch(() => setFailed(true));
      }
      return;
    }
    written.current = key;
    void pending((store) => store.put({ key, scope, timestamp: Date.now(), document: project }))
      .catch(() => setFailed(true));
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [scope, key, project, saved]);

  const backup = backups.find((item) => item.scope === scope);
  async function discard() {
    if (!backup) return;
    await pending((store) => store.delete(backup.key));
    setBackups((items) => items.filter((item) => item.key !== backup.key));
  }
  return { backup, discard, failed };
}
