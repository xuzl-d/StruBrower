import type { ProjectDocument } from '../bim/types';
import { applyDocumentDiff, diffDocuments, type DocumentDiff } from './diff';

/** 一次只发送一份 diff。回显序号和发送顺序一致，后续编辑留在当前文档中。 */
export function reconcilePatch(saved: ProjectDocument, local: ProjectDocument, sent: ProjectDocument | null,
  diff: DocumentDiff, self: boolean) {
  const confirmed = applyDocumentDiff(saved, diff);
  const pending = diffDocuments(self && sent ? sent : saved, local);
  const current = pending ? applyDocumentDiff(confirmed, pending) : confirmed;
  // 远端补丁可能先于本端回显，更新待确认快照，避免把远端编辑误判成本地修改。
  const outstanding = !self && sent
    ? applyDocumentDiff(confirmed, diffDocuments(saved, sent) ?? {}) : null;
  return { confirmed, current, outstanding };
}

export function reconnectAction(saved: ProjectDocument, local: ProjectDocument, server: ProjectDocument) {
  if (saved === local || !diffDocuments(server, local)) return 'adopt';
  return diffDocuments(saved, server) ? 'conflict' : 'resend';
}
