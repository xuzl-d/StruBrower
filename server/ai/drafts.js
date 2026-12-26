// 草稿快照可恢复。验收、截图、测量只在当前进程中有效，重启后必须重新取证。
export const DRAFT_BYTES = 96 * 1024 * 1024;
const TTL = 7 * 86400_000;

export function createDraftStore(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS ai_drafts (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    conversation_id TEXT REFERENCES ai_conversations(id) ON DELETE CASCADE,
    updated INTEGER NOT NULL, bytes INTEGER NOT NULL, payload TEXT NOT NULL,
    UNIQUE(user_id, conversation_id)
  )`);
  const memory = new Map();
  function cache(draft) {
    memory.delete(draft.id);
    let used = draft.bytes;
    for (const entry of memory.values()) used += entry.bytes;
    for (const [id, entry] of memory) {
      if (used <= DRAFT_BYTES && memory.size < 24) break;
      used -= entry.bytes;
      memory.delete(id);
    }
    memory.set(draft.id, draft);
    return draft;
  }
  const purge = () => db.prepare('DELETE FROM ai_drafts WHERE updated < ?').run(Date.now() - TTL);
  purge();
  function get(id) {
    if (typeof id !== 'string') return null;
    const row = db.prepare('SELECT updated FROM ai_drafts WHERE id=?').get(id);
    if (!row || row.updated < Date.now() - TTL) {
      memory.delete(id);
      return null;
    }
    const current = memory.get(id);
    if (current) return current;
    const saved = JSON.parse(db.prepare('SELECT payload FROM ai_drafts WHERE id=?').get(id).payload);
    return cache({ ...saved, updatedAt: row.updated, shots: [], geometryQueries: [], evidenceVersion: 0 });
  }
  return {
    get,
    forConversation(userId, conversationId) {
      return get(db.prepare('SELECT id FROM ai_drafts WHERE user_id=? AND conversation_id=?').get(userId, conversationId)?.id);
    },
    save(draft) {
      const { verified, shots, geometryQueries, evidenceVersion, ...data } = draft;
      purge();
      db.prepare('INSERT OR REPLACE INTO ai_drafts VALUES (?,?,?,?,?,?,?)').run(
        data.id, data.projectId, data.userId, data.conversationId ?? null, data.updatedAt, data.bytes, JSON.stringify(data));
      // 限额按用户隔离。最新草稿优先保留。
      const rows = db.prepare('SELECT id, bytes FROM ai_drafts WHERE user_id=? ORDER BY updated DESC, rowid DESC').all(data.userId);
      let total = 0;
      rows.forEach((row, i) => {
        total += row.bytes;
        if (total > DRAFT_BYTES || i >= 24) this.delete(row.id);
      });
      cache(draft);
    },
    delete(id) {
      memory.delete(id);
      db.prepare('DELETE FROM ai_drafts WHERE id=?').run(id);
    },
  };
}
