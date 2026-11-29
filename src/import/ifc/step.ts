/**
 * ISO-10303-21（STEP 物理文件 / IFC 文件底层语法）通用解析器。
 *
 * 这一层刻意不依赖 three、DOM 或任何 IFC 语义：它只把
 *   #123=IFCWALL('2$...',$,IFCLABEL('墙'),...);
 * 这样的文本读成「实体表 + 参数树」。IFC 语义、几何求值、单位换算都在
 * document.ts / geometry.ts 里，其它需要读 STEP 家族文件的模块可以直接
 * import 本文件，不必再写一套词法分析。
 *
 * 流式词法（按需 next，不预先生成 token 数组）：几十 MB 的 IFC 不会额外
 * 复制一份等大的 token 数组。支持：
 * - 跨行实体、/* ... *\/ 注释、BOM；
 * - 字符串 '' 转义、\\ 转义、\X2\...\X0\（UTF-16）与 \X4\...\X0\（码点）；
 * - 引用 #n、枚举 .METRE.、$ / * 空值、嵌套列表、typed 值 IFCREAL(1.)；
 * - 复杂实体 #1=(IFCA(...)IFCB(...));。
 */

export type StepValue =
  | { kind: 'ref'; id: number }
  | { kind: 'null' }
  | { kind: 'string'; value: string }
  | { kind: 'enum'; value: string }
  | { kind: 'number'; value: number }
  | { kind: 'list'; items: StepValue[] }
  | { kind: 'typed'; name: string; args: StepValue[] };

export interface StepPart {
  name: string;
  args: StepValue[];
}

export interface StepEntity {
  id: number;
  /** 主实体名，大写，如 IFCWALL */
  name: string;
  args: StepValue[];
  /** 复杂实体里剩余的部分，顺序保留；绝大多数文件为空 */
  extra: StepPart[];
}

export interface StepRecord {
  name: string;
  args: StepValue[];
}

export interface StepDocument {
  entities: Map<number, StepEntity>;
  header: StepRecord[];
  /** FILE_SCHEMA(('IFC4')) → 'IFC4' */
  schema: string | null;
}

/** 防止误读超大文件把页面内存打满（100 MB 文本 ≈ 200 MB UTF-16）。 */
const MAX_TEXT_CHARS = 100_000_000;
const MAX_ENTITIES = 2_000_000;

type Token =
  | { kind: 'punct'; value: string }
  | { kind: 'id'; value: number }
  | { kind: 'name'; value: string }
  | { kind: 'string'; value: string }
  | { kind: 'number'; value: number }
  | { kind: 'enum'; value: string };

const isDigit = (char: string | undefined): boolean => char !== undefined && char >= '0' && char <= '9';
const isNameChar = (char: string | undefined): boolean =>
  char !== undefined && /[A-Za-z0-9_\-]/.test(char);
const isSpace = (char: string | undefined): boolean =>
  char === ' ' || char === '\t' || char === '\r' || char === '\n' || char === '\f';

/** STEP 字符串解码：导出器会把非 ASCII 写成 \X2\4E2D\X0\ 这类转义。 */
function decodeString(raw: string): string {
  let result = '';
  let index = 0;
  while (index < raw.length) {
    const char = raw[index]!;
    if (char === "'" && raw[index + 1] === "'") {
      result += "'";
      index += 2;
      continue;
    }
    if (char === '\\') {
      if (raw[index + 1] === '\\') {
        result += '\\';
        index += 2;
        continue;
      }
      const directive = raw.slice(index + 1, index + 4).toUpperCase();
      if (directive === 'X2\\' || directive === 'X4\\') {
        const width = directive === 'X2\\' ? 4 : 8;
        const end = raw.indexOf('\\X0\\', index + 4);
        if (end !== -1) {
          const hex = raw.slice(index + 4, end);
          for (let offset = 0; offset + width <= hex.length; offset += width) {
            const code = Number.parseInt(hex.slice(offset, offset + width), 16);
            if (Number.isFinite(code)) {
              result += width === 4 ? String.fromCharCode(code) : String.fromCodePoint(code);
            }
          }
          index = end + 4;
          continue;
        }
      }
      // \S\X（ISO 8859 高位字符）、\PA\（字符集页）、\N\（换行）等：
      // 对几何与属性都没有影响，跳掉指令本身、保留后面的可读字符。
      if (raw.startsWith('\\N\\', index)) {
        result += '\n';
        index += 3;
        continue;
      }
      const close = raw.indexOf('\\', index + 1);
      if (close !== -1 && close - index <= 4) {
        index = close + 1;
        continue;
      }
    }
    result += char;
    index += 1;
  }
  return result;
}

class Lexer {
  private cursor = 0;

  constructor(private readonly text: string) {}

  next(): Token | null {
    const text = this.text;
    const length = text.length;
    while (this.cursor < length) {
      const char = text[this.cursor]!;
      if (isSpace(char)) {
        this.cursor += 1;
        continue;
      }
      if (char === '/' && text[this.cursor + 1] === '*') {
        const end = text.indexOf('*/', this.cursor + 2);
        this.cursor = end === -1 ? length : end + 2;
        continue;
      }
      break;
    }
    if (this.cursor >= length) return null;

    const char = text[this.cursor]!;
    const start = this.cursor;

    // 字符串：单引号结束，'' 是转义的单引号
    if (char === "'") {
      this.cursor += 1;
      const begin = this.cursor;
      while (this.cursor < length) {
        if (text[this.cursor] === "'") {
          if (text[this.cursor + 1] === "'") {
            this.cursor += 2;
            continue;
          }
          break;
        }
        this.cursor += 1;
      }
      const raw = text.slice(begin, this.cursor);
      if (this.cursor < length) this.cursor += 1;
      return { kind: 'string', value: decodeString(raw) };
    }

    // 引用
    if (char === '#') {
      this.cursor += 1;
      while (isDigit(text[this.cursor])) this.cursor += 1;
      return { kind: 'id', value: Number(text.slice(start + 1, this.cursor)) || 0 };
    }

    // 枚举 .METRE. / .T.；也兼容个别导出器写的 .5（省略前导 0 的 REAL）
    if (char === '.') {
      if (isDigit(text[this.cursor + 1])) {
        this.cursor += 1;
        while (isDigit(text[this.cursor])) this.cursor += 1;
        return { kind: 'number', value: Number(text.slice(start, this.cursor)) };
      }
      const end = text.indexOf('.', this.cursor + 1);
      this.cursor = end === -1 ? length : end + 1;
      return { kind: 'enum', value: text.slice(start + 1, end === -1 ? length : end).toUpperCase() };
    }

    // 数字（含前导 +/-、小数点、指数）
    if (isDigit(char) || ((char === '-' || char === '+') && isDigit(text[this.cursor + 1]))) {
      if (char === '-' || char === '+') this.cursor += 1;
      while (isDigit(text[this.cursor])) this.cursor += 1;
      if (text[this.cursor] === '.') {
        this.cursor += 1;
        while (isDigit(text[this.cursor])) this.cursor += 1;
      }
      if (text[this.cursor] === 'E' || text[this.cursor] === 'e') {
        this.cursor += 1;
        if (text[this.cursor] === '+' || text[this.cursor] === '-') this.cursor += 1;
        while (isDigit(text[this.cursor])) this.cursor += 1;
      }
      return { kind: 'number', value: Number(text.slice(start, this.cursor)) };
    }

    // 名称 / 段标记：允许 ISO-10303-21 里的连字符
    if (/[A-Za-z_]/.test(char)) {
      while (isNameChar(text[this.cursor])) this.cursor += 1;
      return { kind: 'name', value: text.slice(start, this.cursor).toUpperCase() };
    }

    this.cursor += 1;
    return { kind: 'punct', value: char };
  }
}

/** 单 token 前瞻的语法读取器。 */
class Reader {
  private lookahead: Token | null | undefined;

  constructor(private readonly lexer: Lexer) {}

  peek(): Token | null {
    if (this.lookahead === undefined) this.lookahead = this.lexer.next();
    return this.lookahead;
  }

  take(): Token | null {
    const token = this.peek();
    this.lookahead = undefined;
    return token;
  }

  isPunct(value: string): boolean {
    const token = this.peek();
    return token?.kind === 'punct' && token.value === value;
  }

  /** 调用时 peek 是 '('；返回参数列表并吃掉右括号。 */
  args(): StepValue[] {
    this.take();
    const items: StepValue[] = [];
    while (true) {
      const token = this.peek();
      if (!token || (token.kind === 'punct' && token.value === ')')) break;
      if (token.kind === 'punct' && token.value === ',') {
        this.take();
        continue;
      }
      items.push(this.value());
    }
    if (this.isPunct(')')) this.take();
    return items;
  }

  /** 读一个参数值；typed 值（IFCLABEL('x')）也在这里展开。 */
  value(): StepValue {
    const token = this.take();
    if (!token) return { kind: 'null' };
    switch (token.kind) {
      case 'id':
        return { kind: 'ref', id: token.value };
      case 'string':
        return { kind: 'string', value: token.value };
      case 'enum':
        return { kind: 'enum', value: token.value };
      case 'number':
        return { kind: 'number', value: token.value };
      case 'punct':
        if (token.value === '(') {
          // args() 需要 peek 到 '('，这里已经吃掉，故手动解析列表内容
          const items: StepValue[] = [];
          while (true) {
            const next = this.peek();
            if (!next || (next.kind === 'punct' && next.value === ')')) break;
            if (next.kind === 'punct' && next.value === ',') {
              this.take();
              continue;
            }
            items.push(this.value());
          }
          if (this.isPunct(')')) this.take();
          return { kind: 'list', items };
        }
        return { kind: 'null' };
      case 'name':
        if (this.isPunct('(')) {
          return { kind: 'typed', name: token.value, args: this.args() };
        }
        return { kind: 'enum', value: token.value };
    }
  }
}

/** 把整份 STEP/IFC 文本读成实体表。失败时抛出可直接展示给用户的错误。 */
export function parseStepText(input: string): StepDocument {
  let text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  if (text.length > MAX_TEXT_CHARS) {
    throw new Error(
      `IFC/STEP 文件过大（${(text.length / 1_000_000).toFixed(0)} MB 文本，超过 100 MB 上限）。`
      + '请先在 Node 侧运行 npm run ifc:split -- <文件> 离线分片后逐个导入，或转成 glTF / OBJ / STEP。',
    );
  }
  text = text.replace(/\0/g, '');

  const reader = new Reader(new Lexer(text));
  const entities = new Map<number, StepEntity>();
  const header: StepRecord[] = [];
  let schema: string | null = null;
  let guard = 0;

  while (true) {
    const token = reader.peek();
    if (!token) break;
    if (guard++ > MAX_ENTITIES * 4) {
      throw new Error('IFC/STEP 实体数量异常，已中止解析。');
    }

    if (token.kind === 'id') {
      reader.take();
      const id = token.value;
      if (reader.isPunct('=')) reader.take();
      const parts: StepPart[] = [];
      while (true) {
        const next = reader.peek();
        if (!next || (next.kind === 'punct' && next.value === ';')) break;
        if (next.kind === 'name') {
          reader.take();
          const name = next.value;
          if (reader.isPunct('(')) parts.push({ name, args: reader.args() });
        } else {
          // 复杂实体外层括号、逗号等：跳过即可，内部的名字会在下一轮被读到
          reader.take();
        }
      }
      if (reader.isPunct(';')) reader.take();
      if (parts.length && id > 0) {
        entities.set(id, { id, name: parts[0]!.name, args: parts[0]!.args, extra: parts.slice(1) });
      }
      if (entities.size > MAX_ENTITIES) throw new Error('IFC/STEP 实体数量超过上限，已中止解析。');
      continue;
    }

    if (token.kind === 'name') {
      reader.take();
      if (reader.isPunct('(')) {
        const record: StepRecord = { name: token.value, args: reader.args() };
        header.push(record);
        if (reader.isPunct(';')) reader.take();
        if (record.name === 'FILE_SCHEMA' && !schema) {
          const first = record.args[0];
          const names = first?.kind === 'list' ? first.items : first ? [first] : [];
          const schemaName = names.find((item) => item.kind === 'string' && item.value);
          if (schemaName?.kind === 'string') schema = schemaName.value;
        }
      } else if (reader.isPunct(';')) {
        // HEADER; / DATA; / ENDSEC; / END-ISO-10303-21;
        reader.take();
        if (token.value === 'END-ISO-10303-21') break;
      }
      continue;
    }

    reader.take();
  }

  return { entities, header, schema };
}

/* ------------------------------ 便于复用的取值工具 ------------------------------ */

export function asNumber(value: StepValue | undefined): number | null {
  if (!value) return null;
  if (value.kind === 'number') return Number.isFinite(value.value) ? value.value : null;
  if (value.kind === 'typed') return asNumber(value.args[0]);
  if (value.kind === 'string') {
    const parsed = Number(value.value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function asText(value: StepValue | undefined): string | null {
  if (!value) return null;
  switch (value.kind) {
    case 'string':
      return value.value;
    case 'enum':
      return value.value;
    case 'number':
      return String(value.value);
    case 'typed':
      return asText(value.args[0]);
    case 'list':
      return value.items.map((item) => asText(item)).filter((item): item is string => item !== null).join(', ');
    default:
      return null;
  }
}

export function asList(value: StepValue | undefined): StepValue[] {
  if (!value) return [];
  if (value.kind === 'list') return value.items;
  return [value];
}

export function asRefId(value: StepValue | undefined): number | null {
  return value?.kind === 'ref' ? value.id : null;
}

/**
 * 带索引的实体表：把「按引用取值」这类样板集中在这里，IFC 语义层直接调用。
 * ofType 建一次索引，遍历关系时不必反复扫全表。
 */
export class StepIndex {
  private readonly byName = new Map<string, StepEntity[]>();

  readonly schema: string | null;

  constructor(readonly document: StepDocument) {
    this.schema = document.schema;
    for (const entity of document.entities.values()) {
      this.push(entity.name, entity);
      for (const part of entity.extra) {
        if (part.name !== entity.name) this.push(part.name, entity);
      }
    }
  }

  private push(name: string, entity: StepEntity): void {
    const bucket = this.byName.get(name);
    if (bucket) bucket.push(entity);
    else this.byName.set(name, [entity]);
  }

  byId(id: number): StepEntity | undefined {
    return this.document.entities.get(id);
  }

  /** 参数、引用值、实体本身都能喂进来，返回解引用后的实体。 */
  entity(source: StepValue | StepEntity | number | null | undefined): StepEntity | undefined {
    if (source === null || source === undefined) return undefined;
    if (typeof source === 'number') return this.byId(source);
    if ('kind' in source) return source.kind === 'ref' ? this.byId(source.id) : undefined;
    return source;
  }

  arg(entity: StepEntity | undefined, index: number): StepValue | undefined {
    return entity?.args[index];
  }

  ref(entity: StepEntity | undefined, index: number): StepEntity | undefined {
    return this.entity(this.arg(entity, index));
  }

  refs(entity: StepEntity | undefined, index: number): StepEntity[] {
    return asList(this.arg(entity, index))
      .map((value) => this.entity(value))
      .filter((item): item is StepEntity => item !== undefined);
  }

  list(entity: StepEntity | undefined, index: number): StepValue[] {
    return asList(this.arg(entity, index));
  }

  number(entity: StepEntity | undefined, index: number): number | null {
    return asNumber(this.arg(entity, index));
  }

  text(entity: StepEntity | undefined, index: number): string | null {
    return asText(this.arg(entity, index));
  }

  ofType(name: string): StepEntity[] {
    return this.byName.get(name.toUpperCase()) ?? [];
  }

  is(entity: StepEntity | undefined, ...names: string[]): boolean {
    if (!entity) return false;
    const upper = names.map((name) => name.toUpperCase());
    return upper.includes(entity.name) || entity.extra.some((part) => upper.includes(part.name));
  }
}
