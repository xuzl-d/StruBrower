/**
 * 超大 IFC 的流式索引、引用闭包与分片（纯 TS，零依赖）。
 *
 * 为什么需要这一层：parseStepText() 要求整份文本进内存，浏览器与 Node 都扛不住
 * 1 GB 级 IFC（本项目 model/ 下那份 IFC2X3 是 1.5 GB / 2100 万实体）。
 * 这里改成「分块扫描 → 紧凑索引 → 按引用闭包抽取子集」，内存只和实体 id 上限、
 * 引用总数成正比，与文件体积无关；产出的每个分片仍是**原始实体行的自洽子集**，
 * 可以直接喂回 parseIfcDocument() / parseModelBuffer()，语义与颜色和原文件一致。
 *
 * 分工（IO 不在这里，调用方负责喂 chunk / 写文件）：
 *   IfcRecordScanner      分块切出一条条 P21 记录（字符串内的 ; 不会误切）
 *   createIndexCollector  把记录压成紧凑索引 + 关注类型的原始记录
 *   assignShards          从若干组根实体做引用闭包，给每个 id 打分片位掩码
 *
 * 浏览器入口 index.ts 刻意不导出本文件：它是离线预处理能力，不应进首屏包。
 * 但因为它不 import fs / DOM / three，Node 脚本与服务端都能直接 esbuild 打包复用。
 */

export type RecordHandler = (record: string, start: number, end: number) => void;

/** 可增长的 Uint32Array，避免为了动态 id 上限反复整体复制对象数组。 */
class U32 {
  private data: Uint32Array;
  length = 0;

  constructor(initial = 1 << 16) {
    this.data = new Uint32Array(initial);
  }

  private grow(needed: number): void {
    if (needed <= this.data.length) return;
    let size = this.data.length;
    while (size < needed) size *= 2;
    const next = new Uint32Array(size);
    next.set(this.data.subarray(0, this.length));
    this.data = next;
  }

  set(index: number, value: number): void {
    this.grow(index + 1);
    this.data[index] = value;
    if (index + 1 > this.length) this.length = index + 1;
  }

  get(index: number): number {
    return index < this.length ? this.data[index]! : 0;
  }

  push(value: number): void {
    this.set(this.length, value);
  }

  toArray(length = this.length): Uint32Array {
    return this.data.slice(0, length);
  }
}

/**
 * 按 `;` 切 P21 记录。用 indexOf 在引号/分号之间跳跃，不做逐字符循环，
 * 所以 1 GB 文本也只是线性扫一遍；字符串里的 `'2;1'` 与跨块字符串都安全。
 * start/end 是「字符偏移」而非字节偏移，仅供诊断，不要拿去 seek 文件。
 */
export class IfcRecordScanner {
  private buffer = '';
  private consumed = 0;

  constructor(private readonly onRecord: RecordHandler) {}

  push(chunk: string): void {
    this.buffer += chunk;
    const buffer = this.buffer;
    let cursor = 0;
    // 当前尚未切出的记录起点；字符串跨块时必须从它开始保留，
    // 否则会丢掉记录开头（#id = IFC...），下次扫描就认不出这个实体了。
    let recordStart = 0;
    while (cursor < buffer.length) {
      const quote = buffer.indexOf("'", cursor);
      const semi = buffer.indexOf(';', cursor);
      if (quote !== -1 && (semi === -1 || quote < semi)) {
        let position = quote + 1;
        let closed = false;
        while (position < buffer.length) {
          const end = buffer.indexOf("'", position);
          if (end === -1) break;
          if (buffer[end + 1] === "'") {
            position = end + 2; // '' 是字符串里的一个单引号
            continue;
          }
          position = end + 1;
          closed = true;
          break;
        }
        // 字符串跨块：留着整段，下次 push 重新扫（不会把半个字符串当记录）
        if (!closed) break;
        cursor = position;
        continue;
      }
      if (semi === -1) break;
      const end = semi + 1;
      this.onRecord(buffer.slice(recordStart, end), this.consumed + recordStart, this.consumed + end);
      recordStart = end;
      cursor = end;
    }
    this.consumed += recordStart;
    this.buffer = recordStart < buffer.length ? buffer.slice(recordStart) : '';
  }

  finish(): void {
    if (this.buffer.trim()) {
      this.onRecord(this.buffer, this.consumed, this.consumed + this.buffer.length);
    }
    this.buffer = '';
  }
}

export interface IfcStreamIndex {
  maxId: number;
  count: number;
  /** 长度 maxId+1；0 = 该 id 没有实体，否则是 typeNames 的下标 */
  types: Uint32Array;
  typeNames: string[];
  /** 第 id 个实体的引用区间是 refPool[refStarts[id] .. +refCounts[id]) */
  refStarts: Uint32Array;
  refCounts: Uint32Array;
  refPool: Uint32Array;
  /** HEADER 段原始记录，供分片复用 */
  header: string[];
  schema: string | null;
  /** 关注类型的原始记录（关系 / 楼层等数量少的实体），供上层用 parseStepText 精读 */
  records: Map<string, Map<number, string>>;
}

export interface IndexCollector {
  onRecord: RecordHandler;
  result(): IfcStreamIndex;
}

const ENTITY = /^\s*#(\d+)\s*=\s*\(?\s*([A-Za-z0-9_]+)/;
const HEADER_RECORD = /^FILE_(DESCRIPTION|NAME|SCHEMA)\s*\(/i;
/** 防止遇到乱写 id 的导出器直接申请几十 GB 内存 */
const MAX_ENTITY_ID = 100_000_000;

/**
 * 建索引。watch 里的类型会额外保留原始记录文本（只有关系/楼层这类少量实体才该 watch，
 * 千万别 watch IFCCARTESIANPOINT 之类上千万条的类型）。
 */
export function createIndexCollector(watch: string[] = []): IndexCollector {
  const types = new U32();
  const refStarts = new U32();
  const refCounts = new U32();
  const refPool = new U32(1 << 20);
  const typeCodes = new Map<string, number>();
  const typeNames = ['UNKNOWN'];
  const watched = new Set(watch.map((name) => name.toUpperCase()));
  const records = new Map<string, Map<number, string>>();
  for (const name of watched) records.set(name, new Map<number, string>());
  const header: string[] = [];
  let schema: string | null = null;
  let inData = false;
  let count = 0;
  let maxId = 0;

  const onRecord: RecordHandler = (record, _start, _end) => {
    const trimmed = record.trim();
    if (!trimmed) return;
    if (/^DATA\s*;/i.test(trimmed)) {
      inData = true;
      return;
    }
    if (!inData) {
      if (HEADER_RECORD.test(trimmed)) {
        header.push(trimmed);
        if (/^FILE_SCHEMA/i.test(trimmed)) {
          const match = /'([^']+)'/.exec(trimmed);
          if (match) schema = match[1]!;
        }
      }
      return;
    }

    const match = ENTITY.exec(trimmed);
    if (!match) return; // ENDSEC; / END-ISO-10303-21; / 注释
    const id = Number(match[1]);
    if (!Number.isSafeInteger(id) || id <= 0 || id > MAX_ENTITY_ID) return;
    const typeName = match[2]!.toUpperCase();
    let code = typeCodes.get(typeName);
    if (code === undefined) {
      code = typeNames.length;
      typeNames.push(typeName);
      typeCodes.set(typeName, code);
    }
    if (id > maxId) maxId = id;
    types.set(id, code);
    count += 1;

    // refs 从 `=` 之后开始抽，避免把记录自己的 #id 当成引用
    const bodyStart = record.indexOf('=');
    const body = bodyStart >= 0 ? record.slice(bodyStart + 1) : trimmed;
    const begin = refPool.length;
    const reference = /#(\d+)/g;
    for (let found = reference.exec(body); found; found = reference.exec(body)) {
      const target = Number(found[1]);
      if (target > 0 && target <= MAX_ENTITY_ID) refPool.push(target);
    }
    refStarts.set(id, begin);
    refCounts.set(id, refPool.length - begin);

    if (watched.has(typeName)) records.get(typeName)!.set(id, trimmed);
  };

  const result = (): IfcStreamIndex => {
    const length = maxId + 1;
    return {
      maxId,
      count,
      types: types.toArray(length),
      typeNames,
      refStarts: refStarts.toArray(length),
      refCounts: refCounts.toArray(length),
      refPool: refPool.toArray(),
      header,
      schema,
      records,
    };
  };

  return { onRecord, result };
}

export interface ShardGroup {
  /** 分片文件名用的标识（楼层名等），调用方负责清洗成合法文件名 */
  name: string;
  /** 根实体 id：通常是一组 IfcProduct；闭包里会自动带上几何、样式、placement、项目上下文 */
  roots: number[];
}

/** Uint32 位掩码最多容纳 30 组（第 31 位会变负数），调用方按批切。 */
export const MAX_SHARDS_PER_BATCH = 30;

/**
 * 对每组根实体做一次引用闭包 BFS，返回每个 id 属于哪些分片。
 * 同一实体被多组引用（单位、OwnerHistory、共享 placement）时会在各片各写一份，
 * 这样每个分片都是完全自洽、可以独立导入的 IFC。
 *
 * backRefs 补的是 IFC 里「反向挂载」的关系：IFCSTYLEDITEM(Item, Styles, ...) 引用
 * 几何项、IFCRELDEFINESBYPROPERTIES 引用产品，产品的正向闭包走不到它们。
 * 键是被引用实体的 id，值是应当一起纳入的关系实体 id。
 */
export function assignShards(
  index: IfcStreamIndex,
  groups: ShardGroup[],
  backRefs?: Map<number, number[]>,
): Uint32Array {
  if (groups.length > MAX_SHARDS_PER_BATCH) {
    throw new Error(`一次最多处理 ${MAX_SHARDS_PER_BATCH} 个分片，请分批调用。`);
  }
  const masks = new Uint32Array(index.maxId + 1);
  const seen = new Uint32Array(index.maxId + 1);
  const queue = new Uint32Array(index.maxId + 1);
  for (let group = 0; group < groups.length; group += 1) {
    const stamp = group + 1;
    const bit = 1 << group;
    let head = 0;
    let tail = 0;
    const enqueue = (id: number): void => {
      if (id <= 0 || id > index.maxId || !index.types[id] || seen[id] === stamp) return;
      seen[id] = stamp;
      masks[id] |= bit;
      queue[tail++] = id;
      const extra = backRefs?.get(id);
      if (extra) for (const source of extra) enqueue(source);
    };
    for (const root of groups[group]!.roots) enqueue(root);
    while (head < tail) {
      const id = queue[head++]!;
      const begin = index.refStarts[id]!;
      const end = begin + index.refCounts[id]!;
      for (let cursor = begin; cursor < end; cursor += 1) enqueue(index.refPool[cursor]!);
    }
  }
  return masks;
}

/** 统计每位的实体数，用于按体积自适应细分（一次线性扫，按置位逐位计数）。 */
export function countShardEntities(masks: Uint32Array, groupCount: number): Uint32Array {
  const counts = new Uint32Array(groupCount);
  for (let id = 1; id < masks.length; id += 1) {
    let mask = masks[id]!;
    while (mask) {
      const lowest = mask & -mask;
      counts[31 - Math.clz32(lowest)]! += 1;
      mask ^= lowest;
    }
  }
  return counts;
}

/** 一条记录是否属于某个实体，以及它的 id；写分片时用。 */
export function recordEntityId(record: string): number | null {
  const match = ENTITY.exec(record.trim());
  if (!match) return null;
  const id = Number(match[1]);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/** 生成分片文件的 HEADER / DATA 骨架；实体行由调用方按掩码插入。 */
export function shardHeader(index: IfcStreamIndex): string {
  return [
    'ISO-10303-21;',
    'HEADER;',
    ...index.header,
    'ENDSEC;',
    'DATA;',
    '',
  ].join('\n');
}

export const SHARD_FOOTER = 'ENDSEC;\nEND-ISO-10303-21;\n';
