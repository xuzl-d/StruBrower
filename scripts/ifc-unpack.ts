/**
 * 把「另存为 .ifc 的 GitHub 网页」还原成真正的 IFC 文件。
 *
 *   npm run ifc:unpack -- model/Building-Structural.ifc
 *   npm run ifc:unpack -- model                    # 扫整个目录里所有 .ifc
 *   npm run ifc:unpack -- model/xxx.ifc --dry-run  # 只看识别结果，不写盘
 *   npm run ifc:unpack -- model/xxx.ifc --out out  # 输出到别处，不覆盖原文件
 *
 * 规则：页面内嵌 rawLines 就直接用；否则走 rawBlobUrl 下载。已经是 IFC 的跳过。
 * 原地覆盖前会把网页备份到 .tmp/ifc-html-backup/，不会静默丢数据。
 */
import fs from 'node:fs';
import path from 'node:path';
import { looksLikeHtml, recoverIfcFromHtml, toRawDownloadUrl } from '../src/import/ifc/github';

interface Options {
  targets: string[];
  out: string | null;
  dryRun: boolean;
}

function parseArgs(argv: string[]): Options {
  const targets: string[] = [];
  let out: string | null = null;
  let dryRun = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === '--out') out = argv[++i] ?? null;
    else if (arg === '--dry-run') dryRun = true;
    else if (arg === '--help' || arg === '-h') {
      console.log('用法: ifc-unpack <文件或目录>... [--out 目录] [--dry-run]');
      process.exit(0);
    } else targets.push(arg);
  }
  if (!targets.length) throw new Error('缺少参数：请给出 .ifc 文件或所在目录');
  return { targets, out, dryRun };
}

function collectFiles(targets: string[]): string[] {
  const files: string[] = [];
  for (const target of targets) {
    if (!fs.existsSync(target)) throw new Error(`路径不存在：${target}`);
    if (fs.statSync(target).isDirectory()) {
      for (const name of fs.readdirSync(target)) {
        if (name.toLowerCase().endsWith('.ifc') && !name.includes('-shards')) {
          files.push(path.join(target, name));
        }
      }
    } else files.push(target);
  }
  return [...new Set(files)];
}

async function fetchText(url: string): Promise<string> {
  const direct = toRawDownloadUrl(url);
  const response = await fetch(direct, { redirect: 'follow', signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`下载失败 HTTP ${response.status}：${direct}`);
  return response.text();
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const files = collectFiles(options.targets);
  if (!files.length) throw new Error('没有找到 .ifc 文件');
  if (options.out && !options.dryRun) fs.mkdirSync(options.out, { recursive: true });

  let recovered = 0;
  let skipped = 0;
  let failed = 0;
  for (const file of files) {
    const raw = fs.readFileSync(file);
    const text = new TextDecoder('utf-8').decode(raw);
    if (!looksLikeHtml(text)) {
      console.log(`[跳过] ${file}：已经是 IFC 文本`);
      skipped += 1;
      continue;
    }
    try {
      const recovery = recoverIfcFromHtml(text);
      if (!recovery) throw new Error('网页里既没有 rawLines 也没有 rawBlobUrl，无法还原');
      const source = recovery.kind === 'text'
        ? '页面内嵌 rawLines'
        : `下载 ${toRawDownloadUrl(recovery.url)}`;
      const ifcText = recovery.kind === 'text' ? recovery.text : await fetchText(recovery.url);
      if (!ifcText.includes('ISO-10303-21')) throw new Error('恢复出的内容不是 IFC（缺少 ISO-10303-21 头）');
      if (options.dryRun) {
        console.log(`[预览] ${file}：${source}，还原 ${(ifcText.length / 1_000_000).toFixed(2)} MB`);
        recovered += 1;
        continue;
      }
      const destination = options.out ? path.join(options.out, path.basename(file)) : file;
      if (!options.out) {
        const backupDir = path.join('.tmp', 'ifc-html-backup');
        fs.mkdirSync(backupDir, { recursive: true });
        fs.writeFileSync(path.join(backupDir, `${path.basename(file)}.html`), raw);
      }
      fs.writeFileSync(destination, ifcText);
      console.log(`[还原] ${file} → ${destination}（${source}，${(ifcText.length / 1_000_000).toFixed(2)} MB）`);
      recovered += 1;
    } catch (error) {
      console.error(`[失败] ${file}：${(error as Error).message}`);
      failed += 1;
    }
  }
  console.log(`\n完成：还原 ${recovered}，跳过 ${skipped}，失败 ${failed}。`);
  if (failed) process.exitCode = 1;
}

main().catch((error) => {
  console.error((error as Error).message);
  process.exit(1);
});
