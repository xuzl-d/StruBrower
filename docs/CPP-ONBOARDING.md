# 给 C++ 开发者的 StruBrowser 架构入门说明书

> 适用对象：会 C++、但没做过 Web 的开发者。
> 目标：用你已有的 C++ 心智模型，最快建立对这个项目的整体认知，并知道「下一步该打开哪个文件」。
> 本文不复述功能清单（那是 [README.md](../README.md)），只讲「怎么读懂这套代码」。

## 0. 先记住一句话

**这是一个「文档编译器 + 渲染器」结构：所有功能都围绕一份不可变的 `ProjectDocument` 展开，三种输入（手工编辑 / AI 指令 / 文件导入）产出新文档，四种输出（三维视图 / 明细表 / IFC / 协作）都从同一份文档派生。**

理解这一点，剩下 90% 的代码都是它的实施细则。

---

## 1. 概念对照表：把 C++ 词汇翻译成 Web 词汇

读代码时把右列当左列读，会顺畅很多。

| 你熟悉的 C++ | 这里对应的东西 | 关键差异 |
| --- | --- | --- |
| `struct` / 数据成员 | `interface` + `type`（TypeScript） | 只是**编译期**类型，运行时被擦除，零开销；没有头文件，类型定义和使用都在 `.ts` 里 |
| `.h` 声明 + `.cpp` 实现 | 一个 `.ts` 文件里的 `export` / `import` | 没有单独的头文件；`export` 就是对外声明，`import` 相当于链接 |
| `#include` | `import { x } from './y'` | 按模块而非文本包含，不会重复展开 |
| CMake / Makefile | `package.json` 的 `scripts` + `tsconfig.json` + `vite.config.ts` | 构建不是黑盒，三个文件分别管「命令 / 类型检查 / 打包与代理」 |
| 静态库 / 第三方 SDK | `node_modules/` 里的 npm 包 | `npm install` 拉依赖；`dependencies` 是运行时要带的，`devDependencies` 只在构建/测试用 |
| `std::vector` / `std::map` | 原生数组 `[...]` / 对象 `{...}` | 没有 `.push` 的边界检查概念；数组是引用类型 |
| `const T&` | 函数参数传对象引用 | **不可变靠约定**：本项目约定「改文档 = 造一个新对象」，不原地修改 |
| 值语义 / 拷贝构造 | 不可变快照 + 展开拷贝 `{...doc, elements: [...]}` | 撤销栈就是保存这些快照（50 步），没有深拷贝的 `=` 重载 |
| 纯虚函数 / 接口 | `interface`（TS） | 同样只约束形状；`implements` 写不写都行，靠结构化类型自动匹配 |
| 模板 `template<T>` | 泛型 `function f<T>(x: T)` | 编译期，运行时同样被擦除 |
| `std::variant` | 联合类型 `type X = A \| B` | 用 `if (x.op === 'addWall')` 这类判别字段收窄 |
| `enum class` | 字符串字面量联合 `'wall' \| 'column'` | 直接就是字符串，序列化成 JSON 无需转换 |
| 进程间 socket | WebSocket（`/ws/projects/:id`） | 浏览器里同样能开长连接；服务端是 `server/ws.js` 手写的 RFC6455 |
| `serialize()` / `deserialize()` | `JSON.stringify()` / `JSON.parse()` | 文档存库、网络传输、撤销栈全是 JSON |
| `assert` / 单测 | `npm test` → `scripts/test.mjs` | 测试即文档，每个 `scripts/*-test.ts` 都是一份可执行规格说明 |
| gdb / `printf` 调试 | 浏览器 DevTools + `console.log` | 前端状态也可在 React DevTools 里看 |
| RAII / 析构函数 | 没有对应物 | 资源（事件监听、three.js 几何）靠 `useEffect` 的 cleanup / 显式 `.dispose()` 释放 |

### 三个最反直觉的点

1. **没有 `main()` 里的对象生命周期管理。** 入口 `src/main.tsx` 只做一件事：`createRoot(...).render(<App />)`。之后界面怎么变，由 React 根据状态自动重画，你不写「重绘循环」。
2. **状态改变后你拿到的是新对象。** `commit(doc, op)` 返回新文档而不是改旧的——这和 C++ 里习惯的「传引用原地改」正相反，但它让撤销、协作、并发冲突处理都变得简单。
3. **类型在运行时不存在。** `interface Level` 编译后就没了，不会有任何检查开销；也因此类型错误必须靠 `npm run build`（里的 `tsc -b`）提前发现，esbuild/vite 打包本身不做类型检查。

---

## 2. 工具链：先把程序跑起来

```bash
node -v            # 必须 >= 22.5（服务端用了 node:sqlite 实验特性）
npm install        # 拉依赖，相当于配置好第三方库
npm run dev:all    # 同时起 API(8787) + 前端(Vite 5173)
npm test           # 一键跑全部测试（会自动拉临时数据库）
npm run build      # tsc -b 类型检查 + vite build 生产打包
```

- `npm run dev:all` 背后的脚本是 `scripts/dev.mjs`；只想看界面用 `npm run dev`（探测不到 API 会自动退回本地 IndexedDB，单机也能用）。
- 配置在 `vite.config.ts`：开发时把 `/api` 和 `/ws` 代理到 `127.0.0.1:8787`，所以前端写相对路径即可。
- **`npm run build` 不能省**：`vite build` 只管打包，类型错误靠同命令里的 `tsc -b` 抓。改完代码只跑 build 不跑 test 容易漏 behavioral 回归。
- `scripts/*-demo.ts` 用 esbuild 打包后在 Node 里直接跑（见 `package.json` 的 `pavilion` / `crane` 等脚本）——这是**不启动浏览器就能验证内核逻辑**的快捷方式，非常适合你上手。

**上手第一个动作**：`npm run pavilion`。它会在 `.tmp/` 下生成攒尖亭的离线出图，全程走「模型库 → ops 校验 → 文档 → 几何求值 → 渲染」的真实链路，但不需要你理解任何 Web 概念。

---

## 3. 分层架构（对应前面的第一张图）

```
浏览器（React + three.js）
  ├─ UI         App.tsx / ModelViewport.tsx / components/*   ← 最后再读
  ├─ 内核       src/bim/*                                    ← 先读这里（纯逻辑）
  └─ 数据       src/data/*  Repository 接口 + 本地/HTTP 两种实现
        ⇅ HTTPS REST + WebSocket
Node 服务端
  ├─ API        server/index.js（路由、鉴权、静态托管）
  ├─ 内核复用    server/ai/*（指令校验、上下文、工具循环）
  └─ 存储       server/store.js + SQLite，server/ws.js 协作
前后端共享：shared/*.js（约束、公式、材质、模型库），models/*.json 是特征树数据
```

两个设计决策要刻在脑子里：

- **内核与 UI 解耦**：`src/bim/*` 不依赖 React，也不碰 DOM，几何个别文件才依赖 three.js。所以服务端能用 esbuild 把同一个内核打包去跑校验和转换——**同一套语义，前后端共用，不存在两份实现**。这类似你把核心算法写成不依赖 MFC/Qt 的纯库，UI 和命令行都链接它。
- **几何双轨**：面片化的参数化构件在 `src/bim/geometry.ts` 用 three.js 即时生成；STEP 的精确 B-rep 走服务端 Python + OCP 转换（浏览器端 `occt-import-js` 在装配实例+面着色场景会丢颜色，见 `diagnostics/FINDINGS.md`）；IFC 则是 `src/import/ifc/` 手写纯 TS 解析 P21 文本，浏览器和 Node 同构，零 WASM。

---

## 4. 数据流：一次编辑的旅程（对应前面的第二张图）

以「把某构件宽度改成 3 米」为例，沿着这条链走一遍，你就理解了半个项目：

1. **输入**：`App.tsx` 的 `commit()`（手工编辑）或 `/ai/apply`（AI 指令）或导入器产出一个操作。
2. **校验**：服务端 `server/ai/ops.js` / `server/validate.js` 检查指令合法性 → 产出新的 `ProjectDocument`（不修改原对象）。
3. **落库**：`server/store.js` 保存文档，`rev` 自增；写审计日志；WebSocket 广播 `diff` 补丁给其他成员。
4. **派生**：前端拿到新文档 → `src/bim/geometry.ts` 重建受影响几何 → `ModelViewport` 更新画面；`schedule.ts` 重算明细表；`ifc.ts` 随时可导出。

因为所有人只读同一份文档、服务端的 `rev` 是唯一权威，乐观并发和撤销/重做都自然成立。对应代码：
- 不可变文档结构：`src/bim/types.ts`（`ProjectDocument`、`Level`、`BimElement`…）
- 命令状态机：`src/bim/modify.ts`（取点 → 幽灵预览 → 提交）
- 协作差分：`src/collab/diff.ts`（前端）与 `server/validate.js`（服务端权威实现，同一套语义）

---

## 5. 分阶段学习路线

按这个顺序走，每步都有明确产出，不会卡在 Web 概念里。

### 阶段 A：跑起来、看懂 30 秒（半天）
- 执行第 2 节的四条命令，打开页面随手画一堵墙、改个参数、撤销、切平面视图。
- 目标：把界面操作和你脑子里的「文档变更」对上号。此时**不用读源码**。

### 阶段 B：读纯内核（2～3 天，最舒服的阶段）
这里没有 React、没有浏览器 API，全是数据变换，和你写 C++ 算法库的感觉最接近。按顺序读：
1. `src/bim/types.ts` —— 数据模型，相当于你的核心头文件。
2. `src/bim/template.ts` —— 一份空文档长什么样（`createProject`）。
3. `src/bim/document.ts` —— 派生查询、v1→v2 迁移。
4. `src/bim/geometry.ts` —— 参数化构件如何变成三角网格。
5. `src/bim/parameters.ts` —— 公式求值器（自带词法分析 + 递归下降，**没有用 `eval`**）、依赖图拓扑排序。这个文件最能体现本项目「自己实现内核」的风格。
6. 配套测试：`scripts/parameter-test.ts`、`scripts/solid-test.ts` —— 当规格说明读。

产出：跑 `npm run pavilion`、`npm run crane`，改一改 `shared/models/*.json` 里的参数看几何变化。**模型是数据不是代码**——十份案例模型都是 JSON 特征树，新增模型不用写 TypeScript。

### 阶段 C：读服务端（1～2 天）
1. `server/index.js` —— HTTP 路由全景（相当于你的 main + 路由表）。
2. `server/db.js` / `server/store.js` —— SQLite 表结构与数据访问。
3. `server/validate.js` —— 文档/补丁校验，服务端权威语义。
4. `server/ws.js` —— WebSocket 房间与广播。
5. `server/ai/ops.js` —— AI 指令如何变成文档变更（AI 不直接改文档，只产出 ops，校验后才应用）。

产出：`npm test` 跑一遍，看 `scripts/api-test.mjs`、`scripts/collab-test.mjs` 里客户端/服务端如何配合。

### 阶段 D：最后碰 UI（需要补 Web 概念时再来）
1. `src/App.tsx` —— 编辑状态、命令栈、自动保存。文件很大（12 万字符），**先只找 `commit` 函数和状态声明看**，别通读。
2. `src/ModelViewport.tsx` —— 三维视图、拾取、绘制工具（同样很大，按需查）。
3. `src/components/*` —— 各弹窗与面板，名字即功能。

需要补的 Web 概念只有三个，够了就够：
- **React**：`useState(x)` 类似「局部变量 + 变更触发重算」；组件是返回界面的函数，状态变了就重跑。
- **three.js**：`Scene`/`Mesh`/`Geometry` 对应场景图/物体/网格，本质是帮你管 OpenGL 状态机。
- **TypeScript 严格模式**：`tsconfig.app.json` 开了 `strict` + `noUnusedLocals`，未使用变量也会报错——这是编译期约束，不是运行时开销。

### 阶段 E：按方向深入
- IFC 导入：`src/import/ifc/`（step → geometry → document 三层，纯 TS）。
- AI 自检闭环：`src/ai/agentLoop.ts`（plan → apply → inspect → 下一轮，纯逻辑可单测）。
- 造型内核：`src/bim/solid.ts`（特征树求值、材质槽、UV 投影）。

---

## 6. 你会踩的坑（本项目特有的约定）

这些是代码里反复出现、但 C++ 背景不容易猜到的规则：

1. **输入框回车必须用 `isImeComposing(event)` 保护**（`src/ime.ts`）。中文/日文输入法按回车选候选词也会派发 `keydown(Enter)`，不判断就会把半截拼音发出去。组合态里**不要** `preventDefault`，直接 return。
2. **几何细节参数有统一上限**：`segments` / `tubeSegments` / `fillet.segments` 一律夹到 6～64（`SOLID_LIMITS.segments = 64`）。服务端校验、前端内核、提示词、文档用同一套数字，改一处要同步全部。
3. **`SolidField` 接口没有 `max` 字段**：`shape.paramRanges` 的第二项目前不会成为滑块上限，别以为是 bug 而反复调试。
4. **大体积内联资源（贴图 base64）绝不进 LLM 上下文**：`context.js` / `role-context.js` 会把长 `map` 换成短标记，会话历史用 `slimOpsForHistory` 瘦身。新增字段时照这个模式。
5. **纯画质字段越界不要拒绝整轮操作**：影响几何的尺寸/坐标越界必须报错；只影响曲面细分的字段服务端夹一下就好，别为等价渲染让整轮 ops 被打回。
6. **`npm install` 后 `npm run build` 报缺模块**：优先确认 Node 版本和依赖是否装全（ydb 导入依赖 `sql.js`，Python 转换依赖 `server/convert/.venv`，后者按 README 重建）。
7. **类型检查只在 `npm run build`**：`vite`/`esbuild` 打包不查类型，改完一定跑 build。

---

## 7. 如何验证你真的懂了

给自己设三个可检查的小目标：

1. 能在 `shared/models/` 里复制一份 JSON 模型、改一个尺寸参数，`npm run pavilion` 出图形状随之变化 —— 证明你懂「模型 = 数据 + 特征树求值」。
2. 能在 `scripts/*-test.ts` 里看懂一条断言在测什么，并自己加一条 —— 证明你懂内核契约。
3. 能说清「改一堵墙厚度」从点击到落库再到别人看到，经过了哪几个文件 —— 证明你懂整体数据流。

做到这三点，剩下的细节按需查文件即可，不必通读全部代码。

---

## 8. 与你 C++ 项目的衔接

你的主业是脚手架设计工具箱从 C++ 向 Web 迁移，架构约定是「TS/Node 主体 + C++ 参数契约与黄金结果」。本项目的两层结构正好可以对接：

- `shared/*.js` + `shared/models/*.json` 是**参数契约层**：结构校验、公式、材质、库模型都在这里，服务端和前端共用，适合作为 C++ 侧导出契约的落点。
- `scripts/*-test.ts` 和 `diagnostics/*.ops.json` 是**黄金结果层**：C++ 算出的参数契约可以对着这些断言和基线比对，保证迁移前后数值一致。

换句话说，你熟悉的「参数契约 + 黄金结果」在这套架构里有天然的位置，不需要为它另造一套机制。

---

## 9. 延伸阅读

- 功能全景与安装部署：[README.md](../README.md)
- 架构细节与设计决策：[ARCHITECTURE.md](ARCHITECTURE.md)（更全面，但假设读者懂 Web）
- 文档索引与命令速查：[WIKI.md](WIKI.md)
- AI 指令集与字段：[AI.md](AI.md)
- 约束与上限：[CONSTRAINTS.md](CONSTRAINTS.md)
