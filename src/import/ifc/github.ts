/**
 * 从 GitHub 代码浏览页还原原始 IFC 文件。
 *
 * 很多人「另存」GitHub 上的 .ifc 时存下来的是网页 HTML，而不是文件本体：
 * 页面把文件内容以 `rawLines` JSON 数组内嵌；大文件则只留 `rawBlobUrl`。
 * 本模块只做纯字符串识别与提取（零依赖、浏览器/Node 同构），下载与写盘交给 CLI。
 */

/** 解码后的文本是否是一页 HTML（GitHub 页面、错误页等）。 */
export function looksLikeHtml(text: string): boolean {
  const head = text.replace(/^\uFEFF/, '').trimStart().slice(0, 2048).toLowerCase();
  return head.startsWith('<!doctype html') || head.startsWith('<html') || head.startsWith('<head');
}

/**
 * 提取 GitHub blob 页内嵌的 `"rawLines":[...]` 字符串数组。
 * 手写扫描而不是正则，避免行内容里的 `]` / 转义引号把数组截断。
 */
export function extractRawLines(html: string): string[] | null {
  const marker = '"rawLines":[';
  const start = html.indexOf(marker);
  if (start < 0) return null;
  let i = start + marker.length;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (; i < html.length; i += 1) {
    const ch = html[i]!;
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '[') depth += 1;
    else if (ch === ']') {
      if (depth === 0) break;
      depth -= 1;
    }
  }
  if (i >= html.length) return null;
  try {
    const lines = JSON.parse(`[${html.slice(start + marker.length, i)}]`) as unknown;
    if (!Array.isArray(lines) || !lines.length || !lines.every((line) => typeof line === 'string')) return null;
    return lines as string[];
  } catch {
    return null;
  }
}

/** 提取页面里的原始文件下载地址（大文件不会被内联，只给这个链接）。 */
export function findRawBlobUrl(html: string): string | null {
  const match = /"rawBlobUrl"\s*:\s*"([^"]+)"/.exec(html);
  if (!match?.[1]) return null;
  try {
    const url = new URL(match[1]);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : null;
  } catch {
    return null;
  }
}

/**
 * `github.com/<owner>/<repo>/raw/<ref>/<path>` → `raw.githubusercontent.com/<owner>/<repo>/<ref>/<path>`。
 * 前者会 302 跳转，实测偶发 502 / fetch failed；直链稳定得多。括号显式编码，避免 CDN 拒绝。
 */
export function toRawDownloadUrl(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return url;
  }
  if (parsed.hostname.toLowerCase() !== 'github.com') return url;
  const parts = parsed.pathname.split('/').filter(Boolean);
  if (parts.length < 5 || parts[2]?.toLowerCase() !== 'raw') return url;
  const path = [...parts.slice(0, 2), ...parts.slice(3)].join('/');
  return `https://raw.githubusercontent.com/${path}`.replace(/[()]/g, (ch) => (ch === '(' ? '%28' : '%29'));
}

export type IfcRecovery =
  | { kind: 'text'; text: string }
  | { kind: 'url'; url: string };

/** 从网页里恢复 IFC：优先用内嵌行，否则返回下载地址交给调用方下载。 */
export function recoverIfcFromHtml(html: string): IfcRecovery | null {
  const lines = extractRawLines(html);
  if (lines && lines.some((line) => line.includes('ISO-10303-21'))) {
    return { kind: 'text', text: `${lines.join('\n')}\n` };
  }
  const url = findRawBlobUrl(html);
  if (url && /\.ifc($|\?)/i.test(decodeURIComponent(url))) return { kind: 'url', url };
  return null;
}
