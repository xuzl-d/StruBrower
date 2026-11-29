/**
 * 超大 IFC 离线拆分 CLI（Node）。
 *
 * 用法：
 *   npm run ifc:split -- model/xxx.ifc
 *   npm run ifc:split -- model/xxx.ifc --storey 20F --max-products 400 --dry-run
 *   npm run ifc:split -- model/xxx.ifc --limit 1 --out /tmp/ifc-one
 *
 * 产出是按构件组切开的**自洽小 IFC**：保留原始实体 id 与行文本，每个分片都带完整的
 * 引用闭包（几何、placement、单位、项目上下文、反向挂载的样式/属性关系），可以直接
 * 用「管理 → 导入模型」逐个导入，语义与颜色和原文件一致。
 *
 * 分片会按「闭包实体数」自适应细分：复杂构件扎堆时自动拆得更细，避免固定构件数
 * 切出仍然 250 MB 的巨片。全程不把整份文件读进内存。
 */
import fs from 'node:fs';
import path from 'node:path';
import { asList, asRefId, asText, parseStepText } from '../src/import/ifc/step';
import type { StepEntity } from '../src/import/ifc/step';
import {
  assignShards,
  countShardEntities,
  createIndexCollector,
  IfcRecordScanner,
  MAX_SHARDS_PER_BATCH,
  recordEntityId,
  SHARD_FOOTER,
  shardHeader,
} from '../src/import/ifc/stream';
import type { IfcStreamIndex, RecordHandler, ShardGroup } from '../src/import/ifc/stream';

interface Options {
  input: string;
  out: string;
  storey: string | null;
  maxProducts: number;
  /** 每片允许的闭包实体数上限（约 78 字节/实体，50 万 ≈ 39 MB） */
  maxEntities: number;
  limit: number;
  dryRun: boolean;
}

/**
 * 默认每片 600 个构件、闭包不超过 50 万实体。之所以不按楼层切，是因为不少导出器
 * （包括本项目这份 YJK 文件）把全部构件挂到同一个 IfcBuildingStorey，按楼层等于没切。
 */
const DEFAULT_MAX_PRODUCTS = 600;
const DEFAULT_MAX_ENTITIES = 500_000;

function parseArgs(argv: string[]): Options {
  const positional: string[] = [];
  let out = '';
  let storey: string | null = null;
  let maxProducts = DEFAULT_MAX_PRODUCTS;
  let maxEntities = DEFAULT_MAX_ENTITIES;
  let limit = Infinity;
  let dryRun = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!;
    if (arg === '--out') out = argv[++index] ?? '';
    else if (arg === '--storey') storey = argv[++index] ?? '';
    else if (arg === '--max-products') maxProducts = Math.max(1, Number(argv[++index]) || DEFAULT_MAX_PRODUCTS);
    else if (arg === '--max-entities') maxEntities = Math.max(1000, Number(argv[++index]) || DEFAULT_MAX_ENTITIES);
    else if (arg === '--limit') limit = Math.max(1, Number(argv[++index]) || 1);
    else if (arg === '--by-storey') maxProducts = Infinity;
    else if (arg === '--dry-run') dryRun = true;
    else if (arg === '--help' || arg === '-h') {
      console.log(
        '用法: ifc-split <input.ifc> [--out 目录] [--storey 名称] [--max-products N] '
        + '[--max-entities N] [--by-storey] [--limit N] [--dry-run]',
      );
      process.exit(0);
    } else positional.push(arg);
  }
  const input = positional[0];
  if (!input) throw new Error('缺少输入文件：ifc-split <input.ifc>');
  if (!fs.existsSync(input)) throw new Error(`文件不存在：${input}`);
  if (!out) out = path.join(path.dirname(input), `${path.basename(input, path.extname(input))}-shards`);
  return { input, out, storey, maxProducts, maxEntities, limit, dryRun };
}

/** 分块 UTF-8 解码 → 记录扫描器；TextDecoder 的 stream 模式处理跨块多字节字符。 */
async function scanFile(file: string, onRecord: RecordHandler): Promise<void> {
  const scanner = new IfcRecordScanner(onRecord);
  const decoder = new TextDecoder('utf-8');
  const stream = fs.createReadStream(file, { highWaterMark: 8 * 1024 * 1024 });
  for await (const chunk of stream) {
    scanner.push(decoder.decode(chunk as Uint8Array, { stream: true }));
  }
  scanner.push(decoder.decode());
  scanner.finish();
}

/** 单条记录精读：复用 step.ts 的词法器，不为关系实体另写正则解析。 */
function readEntity(id: number, text: string): StepEntity | undefined {
  return parseStepText(text).entities.get(id);
}

function idsOfType(index: IfcStreamIndex, name: string): number[] {
  const bucket = index.records.get(name);
  return bucket ? [...bucket.keys()] : [];
}

function safeName(name: string): string {
  return name.replace(/[^\w\u4e00-\u9fff.\-]/g, '_').slice(0, 60) || 'shard';
}

/** 这些实体数量少、却被所有构件共享；每片都显式带上，单位与项目上下文才不会丢。 */
const GLOBAL_TYPES = [
  'IFCPROJECT', 'IFCBUILDING', 'IFCSITE', 'IFCUNITASSIGNMENT', 'IFCSIUNIT',
  'IFCCONVERSIONBASEDUNIT', 'IFCMEASUREWITHUNIT', 'IFCDIMENSIONALEXPONENTS',
  'IFCGEOMETRICREPRESENTATIONCONTEXT', 'IFCGEOMETRICREPRESENTATIONSUBCONTEXT',
  'IFCAPPLICATION', 'IFCORGANIZATION', 'IFCPERSON', 'IFCPERSONANDORGANIZATION',
  'IFCOWNERHISTORY', 'IFCRELAGGREGATES', 'IFCRELDECLARES', 'IFCRELDEFINESBYOBJECT',
];
/** 反向挂载的关系：它们引用产品/几何项，产品的闭包走不到，需要单独补进 roots。 */
const BACKREF_TYPES = [
  'IFCSTYLEDITEM', 'IFCRELDEFINESBYPROPERTIES', 'IFCRELASSOCIATESMATERIAL', 'IFCRELDEFINESBYTYPE',
];

interface DraftGroup extends ShardGroup {
  productIds: number[];
  storey: string;
}

interface ShardResult {
  group: ShardGroup;
  storey: string;
  products: number;
  entities: number;
}

/** 逐轮二分超大的构件组，直到每片闭包实体数达标（或只剩单个构件）。 */
function refineShards(
  index: IfcStreamIndex,
  backRefs: Map<number, number[]>,
  drafts: DraftGroup[],
  globalRoots: number[],
  relationMap: Map<number, number[]>,
  maxEntities: number,
): ShardResult[] {
  const makeRoots = (ids: number[]): number[] => [
    ...globalRoots,
    ...ids,
    ...[...new Set(ids.flatMap((id) => relationMap.get(id) ?? []))],
  ];
  let pending = drafts;
  const done: ShardResult[] = [];
  for (let round = 0; round < 10 && pending.length; round += 1) {
    const next: DraftGroup[] = [];
    for (let start = 0; start < pending.length; start += MAX_SHARDS_PER_BATCH) {
      const batch = pending.slice(start, start + MAX_SHARDS_PER_BATCH);
      const masks = assignShards(index, batch, backRefs);
      const counts = countShardEntities(masks, batch.length);
      batch.forEach((draft, bit) => {
        const entities = counts[bit]!;
        if (entities <= maxEntities || draft.productIds.length <= 1) {
          if (entities > maxEntities) {
            console.log(`  ⚠ ${draft.name}：单个构件就有 ${entities.toLocaleString()} 个关联实体，无法再拆`);
          }
          done.push({ group: draft, storey: draft.storey, products: draft.productIds.length, entities });
          return;
        }
        const half = Math.ceil(draft.productIds.length / 2);
        [draft.productIds.slice(0, half), draft.productIds.slice(half)].forEach((ids, part) => {
          next.push({
            name: `${draft.name}.${part}`,
            storey: draft.storey,
            productIds: ids,
            roots: makeRoots(ids),
          });
        });
      });
    }
    console.log(`  第 ${round + 1} 轮：${done.length} 片达标，${next.length} 片继续拆`);
    pending = next;
  }
  for (const draft of pending) {
    done.push({ group: draft, storey: draft.storey, products: draft.productIds.length, entities: 0 });
  }
  return done;
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const watch = [
    'IFCRELCONTAINEDINSPATIALSTRUCTURE', 'IFCBUILDINGSTOREY',
    ...GLOBAL_TYPES, ...BACKREF_TYPES,
  ];
  const collector = createIndexCollector(watch);
  const started = Date.now();
  await scanFile(options.input, collector.onRecord);
  const index = collector.result();
  console.log(
    `索引完成：${index.count.toLocaleString()} 实体 / 最大 #${index.maxId.toLocaleString()} / `
    + `${index.refPool.length.toLocaleString()} 条引用 / ${index.schema ?? '未知 schema'}`
    + `（${((Date.now() - started) / 1000).toFixed(1)}s）`,
  );

  /* ---- 楼层名 ---- */
  const storeyNames = new Map<number, string>();
  for (const [id, text] of index.records.get('IFCBUILDINGSTOREY') ?? []) {
    const entity = readEntity(id, text);
    storeyNames.set(id, (entity ? asText(entity.args[2]) : null) || `标高${id}`);
  }

  /* ---- 楼层分组：产品 id + 产品 → 关系 id ---- */
  interface Bucket { products: number[] }
  const buckets = new Map<string, Bucket>();
  const relationMap = new Map<number, number[]>();
  for (const [id, text] of index.records.get('IFCRELCONTAINEDINSPATIALSTRUCTURE') ?? []) {
    const entity = readEntity(id, text);
    if (!entity) continue;
    const storeyId = asRefId(entity.args[5]);
    const name = (storeyId !== null ? storeyNames.get(storeyId) : null) ?? '未分配标高';
    const products = asList(entity.args[4])
      .map(asRefId)
      .filter((value): value is number => value !== null && value <= index.maxId && index.types[value] !== 0);
    const bucket = buckets.get(name) ?? { products: [] };
    for (const product of products) {
      bucket.products.push(product);
      const list = relationMap.get(product) ?? [];
      list.push(id);
      relationMap.set(product, list);
    }
    buckets.set(name, bucket);
  }

  const globalRoots = GLOBAL_TYPES.flatMap((name) => idsOfType(index, name));
  const drafts: DraftGroup[] = [];
  for (const [name, bucket] of buckets) {
    if (options.storey && !name.includes(options.storey)) continue;
    const size = Number.isFinite(options.maxProducts)
      ? options.maxProducts
      : Math.max(1, bucket.products.length);
    for (let offset = 0; offset < bucket.products.length; offset += size) {
      const productIds = bucket.products.slice(offset, offset + size);
      drafts.push({
        name: safeName(name),
        storey: name,
        productIds,
        roots: [
          ...globalRoots,
          ...productIds,
          ...[...new Set(productIds.flatMap((id) => relationMap.get(id) ?? []))],
        ],
      });
    }
  }
  if (Number.isFinite(options.limit) && drafts.length > options.limit) {
    drafts.splice(options.limit);
    console.log(`--limit ${options.limit}：只处理前 ${drafts.length} 组。`);
  }
  if (!drafts.length) {
    throw new Error(options.storey
      ? `没有匹配「${options.storey}」的楼层；可用：${[...buckets.keys()].join('、')}`
      : '没有读到带楼层归属的构件。');
  }
  if (buckets.size === 1 && drafts.length > 1) {
    console.log('提示：源文件把全部构件挂在同一个楼层，已按构件数切分（可用 --by-storey 改回按楼层）。');
  }

  /* ---- 反向引用：样式 / 属性 / 材质关系 ---- */
  const backRefs = new Map<number, number[]>();
  const addBackRef = (target: number, source: number): void => {
    const bucket = backRefs.get(target);
    if (bucket) bucket.push(source);
    else backRefs.set(target, [source]);
  };
  for (const type of BACKREF_TYPES) {
    for (const [id, text] of index.records.get(type) ?? []) {
      const entity = readEntity(id, text);
      if (!entity) continue;
      const targets = type === 'IFCSTYLEDITEM'
        ? [asRefId(entity.args[0])]
        : asList(entity.args[4]).map(asRefId);
      for (const target of targets) {
        if (target !== null) addBackRef(target, id);
      }
    }
  }
  console.log(
    `楼层 ${buckets.size} 个 → 初始 ${drafts.length} 组（全局实体 ${globalRoots.length} 个/片，`
    + `反向引用 ${backRefs.size.toLocaleString()} 项），按 ${options.maxEntities.toLocaleString()} 实体/片自适应细分…`,
  );

  const results = refineShards(index, backRefs, drafts, globalRoots, relationMap, options.maxEntities);
  results.forEach((result, position) => {
    result.group.name = `${safeName(result.storey)}-${String(position + 1).padStart(3, '0')}`;
  });
  const biggest = Math.max(...results.map((result) => result.entities));
  console.log(`细分完成：${results.length} 片，最大 ${biggest.toLocaleString()} 实体/片`);

  if (options.dryRun) {
    for (const result of results.slice(0, 40)) {
      console.log(`  ${result.group.name}: ${result.products} 构件 / ${result.entities.toLocaleString()} 实体`);
    }
    console.log('--dry-run：未写出文件。');
    return;
  }
  fs.mkdirSync(options.out, { recursive: true });

  /* ---- 分批：每批 ≤ 30 片，一批一次顺序扫描写出 ---- */
  class Writer {
    private chunks: string[] = [];
    private size = 0;
    constructor(private readonly fd: number, header: string) {
      fs.writeSync(fd, header);
    }
    write(record: string): void {
      this.chunks.push(record);
      this.size += record.length;
      if (this.size >= 1 << 20) this.flush();
    }
    flush(): void {
      if (!this.chunks.length) return;
      fs.writeSync(this.fd, this.chunks.join(''));
      this.chunks = [];
      this.size = 0;
    }
    close(): void {
      this.flush();
      fs.writeSync(this.fd, SHARD_FOOTER);
      fs.closeSync(this.fd);
    }
  }

  for (let batchStart = 0; batchStart < results.length; batchStart += MAX_SHARDS_PER_BATCH) {
    const batch = results.slice(batchStart, batchStart + MAX_SHARDS_PER_BATCH);
    const masks = assignShards(index, batch.map((result) => result.group), backRefs);
    const files = batch.map((result) => path.join(options.out, `${result.group.name}.ifc`));
    const writers = files.map((file) => new Writer(fs.openSync(file, 'w'), shardHeader(index)));
    const written = new Uint32Array(batch.length);
    await scanFile(options.input, (record) => {
      const id = recordEntityId(record);
      if (id === null || id > index.maxId) return;
      const mask = masks[id]!;
      if (!mask) return;
      for (let bit = 0; bit < batch.length; bit += 1) {
        if (mask & (1 << bit)) {
          writers[bit]!.write(record);
          written[bit]! += 1;
        }
      }
    });
    writers.forEach((writer) => writer.close());
    batch.forEach((result, bit) => {
      result.entities = written[bit]!;
      console.log(
        `  ${path.basename(files[bit]!)}: ${result.products} 构件 / ${result.entities.toLocaleString()} 实体 / `
        + `${((fs.statSync(files[bit]!).size) / 1_048_576).toFixed(1)} MB`,
      );
    });
  }

  fs.writeFileSync(path.join(options.out, 'manifest.json'), JSON.stringify({
    source: path.basename(options.input),
    schema: index.schema,
    maxEntities: options.maxEntities,
    shards: results.map((result) => ({
      file: `${result.group.name}.ifc`,
      storey: result.storey,
      products: result.products,
      entities: result.entities,
    })),
  }, null, 2));
  console.log(`完成，输出目录：${path.resolve(options.out)}（${((Date.now() - started) / 1000).toFixed(1)}s）`);
}

main().catch((error) => {
  console.error('IFC 拆分失败：', error);
  process.exitCode = 1;
});
