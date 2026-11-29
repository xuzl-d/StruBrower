# StruBrowser Wiki 首页

浏览器端 BIM 工作台（Revit 类工作流的 Web 实现），当前版本 **v0.9.0**。
本页只做**导航与速查**——功能细节以 [README](https://github.com/xuzl-d/StruBrower/blob/main/README.md) 为准，专题细节以 `docs/` 下各篇为准。

## 1. 30 秒上手

要求 **Node.js ≥ 22.5**（使用内置 `node:sqlite`）。

```bash
./start.sh                  # 开发：API 8787 + Web 5173，自动开浏览器
./start.sh prod             # 生产：构建后单端口 8787
./start.sh tunnel           # 临时公网链接（cloudflared / ngrok）
```

macOS 可在 Finder 双击 `start.command`（本地开发）或 `启动隧道.command`（公网演示）。
首次打开需注册账号；不启动服务端时 `npm run dev` 会自动回退到浏览器本地 IndexedDB 单机模式。
详细启动选项、端口覆盖、服务端热重启规则见 [README · 一键启动](https://github.com/xuzl-d/StruBrower/blob/main/README.md#一键启动)。

## 2. 功能地图：遇到什么问题去看哪篇

| 主题 | 解决什么 | 去哪里 |
| --- | --- | --- |
| 功能全景 | 已实现的 BIM 语义、视图交互、服务端、AI、数据交换逐项清单 | [README · 已实现](https://github.com/xuzl-d/StruBrower/blob/main/README.md#已实现) |
| 建模与编辑 | 标高/轴网、类型与实例、参数公式、图层材质、Revit 式修改命令、明细表 | [README](https://github.com/xuzl-d/StruBrower/blob/main/README.md#已实现) · [通用约束](https://github.com/xuzl-d/StruBrower/blob/main/docs/CONSTRAINTS.md) |
| 视图与快捷键 | 框选、坐标条、视角立方体、双字母命令、面板开关 | [README · 快捷键](https://github.com/xuzl-d/StruBrower/blob/main/README.md#快捷键) |
| AI 建模 | 文本/图片/文件 → 特征树、自检闭环、Python 工具、provider 与沙箱配置 | [docs/AI.md](https://github.com/xuzl-d/StruBrower/blob/main/docs/AI.md) |
| 导入导出 | IFC2X3/IFC4、STEP 面颜色、GLB/OBJ/FBX/SKP 等格式、单位与轴向 | [README · 模型导入](https://github.com/xuzl-d/StruBrower/blob/main/README.md#模型导入) |
| 架构与路线图 | 现状差距、目标架构、M1–M6 路线图、服务端配置 | [docs/ARCHITECTURE.md](https://github.com/xuzl-d/StruBrower/blob/main/docs/ARCHITECTURE.md) |
| 部署与运维 | 局域网 / VPS+Docker / 隧道、环境变量、备份、安全清单、排障 | [docs/DEPLOY.md](https://github.com/xuzl-d/StruBrower/blob/main/docs/DEPLOY.md) |
| 多实例扩容 | 为什么单实例不能横向扩、Postgres + Redis 目标架构 | [docs/MULTI_INSTANCE.md](https://github.com/xuzl-d/StruBrower/blob/main/docs/MULTI_INSTANCE.md) |
| STEP 颜色问题 | 颜色丢失的定位报告、复现脚本与探针 | [diagnostics/FINDINGS.md](https://github.com/xuzl-d/StruBrower/blob/main/diagnostics/FINDINGS.md) |
| C++ 开发者入门 | 只会 C++、没做过 Web：概念对照表、工具链、分阶段读代码路线 | [docs/CPP-ONBOARDING.md](https://github.com/xuzl-d/StruBrower/blob/main/docs/CPP-ONBOARDING.md) |

## 3. 文档索引

| 文档 | 什么时候读 |
| --- | --- |
| [README.md](https://github.com/xuzl-d/StruBrower/blob/main/README.md) | 想知道「有没有这个功能」、怎么启动、快捷键、常见问题 |
| **docs/WIKI.md**（本页） | 想快速找到该读哪篇、命令与配置速查、仓库文件约定 |
| [ARCHITECTURE.md](https://github.com/xuzl-d/StruBrower/blob/main/docs/ARCHITECTURE.md) | 想了解设计取舍、接口/数据模型草案、后续路线 |
| [AI.md](https://github.com/xuzl-d/StruBrower/blob/main/docs/AI.md) | 接 AI、调 provider、看自检循环与工具链的实现细节 |
| [CONSTRAINTS.md](https://github.com/xuzl-d/StruBrower/blob/main/docs/CONSTRAINTS.md) | 做尺寸依赖 / 设计规则通用层，或要把内核换掉 |
| [DEPLOY.md](https://github.com/xuzl-d/StruBrower/blob/main/docs/DEPLOY.md) | 部署到局域网/公网、配 HTTPS、备份与升级 |
| [MULTI_INSTANCE.md](https://github.com/xuzl-d/StruBrower/blob/main/docs/MULTI_INSTANCE.md) | 评估多人多机、数百并发的扩容路径 |
| [CPP-ONBOARDING.md](https://github.com/xuzl-d/StruBrower/blob/main/docs/CPP-ONBOARDING.md) | 只会 C++：用 C++ 概念对照读懂架构，含分阶段学习路线 |
| [FINDINGS.md](https://github.com/xuzl-d/StruBrower/blob/main/diagnostics/FINDINGS.md) | 想知道 STEP 面颜色为何丢、浏览器端与服务端转换器差异 |

## 4. 常用命令速查

| 命令 | 用途 |
| --- | --- |
| `./start.sh` / `./start.sh prod` / `./start.sh tunnel` | 开发 / 生产 / 临时公网 |
| `./start.sh restart` | 服务端代码改完后无条件重启 API |
| `npm run dev:all` | 同 `start.sh`，但不自动开浏览器 |
| `npm run dev` / `npm run server` | 只起前端 / 只起 API |
| `npm run build` | `tsc -b && vite build`（类型检查 + 生产构建） |
| `npm test` | 全量测试，自动拉起临时服务端 |
| `npm run setup:step` | 可选：安装 STEP 服务端转换器（Python + OCP，约 650 MB） |
| `npm run ifc:split -- <文件>` | 超大 IFC 离线分片后再导入 |
| `npm run ifc:unpack -- <文件>` | 从 GitHub 网页另存的 `.ifc` 还原成文本 |
| `npm run reset-password -- <邮箱> <新密码>` | 唯一管理员忘记密码时的兜底 |
| `npm run load-test` | 并发压测（配 `BASE` / `USERS` / `ROUNDS`） |

演示与诊断脚本：`npm run aircraft` / `pavilion` / `crane` / `modifiers` / `constraint` / `merge` / `query`，
产物落在 `.tmp/` 或 `diagnostics/`，不会被提交。

## 5. 关键环境变量

完整表格见 [DEPLOY.md · 环境变量](https://github.com/xuzl-d/StruBrower/blob/main/docs/DEPLOY.md#4-环境变量) 与
[ARCHITECTURE.md · 服务端运行与配置](https://github.com/xuzl-d/StruBrower/blob/main/docs/ARCHITECTURE.md#10-服务端运行与配置)。

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `HOST` / `PORT` | `0.0.0.0` / `8787` | 页面 + API + WebSocket 共用单端口 |
| `STRU_DATA_DIR` | `server/data` | SQLite 与 secret 目录，必须持久化 |
| `STRU_SECRET` | 自动生成 | token 签名与 AI Key 加密，**备份 db 时也要备份 secret** |
| `STRU_ALLOW_REGISTER` | `1` | 设 `0` 关闭开放注册 |
| `STRU_AI_PROVIDER` / `BASE_URL` / `MODEL` / `API_KEY` | `mock` / … / `gpt-4o-mini` / 空 | AI 兜底配置；界面「AI 设置」优先 |
| `STRU_MAX_DOCUMENT_BYTES` | 160 MB | 单文档保存上限 |

## 6. 目录速查与仓库文件约定

源码与专题目录的职责见 [README · 目录结构](https://github.com/xuzl-d/StruBrower/blob/main/README.md#目录结构)，这里只补充**版本管理边界**。

**进仓库**：`src/` `server/` `shared/` `scripts/` `docs/` `deploy/`、`diagnostics/` 下的说明与探针脚本、
`server/convert/fixtures/*.step`，以及根目录配置与启动脚本。

**不进仓库**（`.gitignore` 已覆盖）：

- 依赖与构建产物：`node_modules/`、`dist/`、`.tmp/`；
- 本地数据与参考素材：`server/data/`、`model/`、`downloads/`、`.tools/`、`.logs/`、`.workbuddy/`；
- Python 虚拟环境 `server/convert/.venv/`、诊断截图 `diagnostics/**/*.png`、系统文件 `.DS_Store`；
- 根目录生成物 `/*.ops.json`、`/*.png`；环境变量 `.env` / `.env.*`（`!.env.example` 例外保留）。

两个容易踩的边界：

1. `diagnostics/*.ops.json` 被生成器、测试与文档引用，是**回归基线，必须提交**；
   根目录的 `out.ops.json` 才是生成物。忽略规则用前导 `/` 就是为了区分这两者。
2. Git 忽略规则对**已跟踪文件无效**。`diagnostics/expected-from-occt-styles.png` 与
   `imported-with-occt-import-js.png` 是规则生效前提交的历史遗留，仍会随改动进提交；
   它们被 `FINDINGS.md` 引用，目前按文档配图保留。

## 7. 排障入口

- 页面报错、AI 请求失败、远程卡顿：先看 [README · 常见问题](https://github.com/xuzl-d/StruBrower/blob/main/README.md#常见问题)。
- 部署后连不上、HTTPS、备份恢复：看 [DEPLOY.md · 排障](https://github.com/xuzl-d/StruBrower/blob/main/docs/DEPLOY.md#8-排障)。
- 服务端日志在 `.logs/`；`curl http://127.0.0.1:8787/api/health` 可快速确认 API 与能力开关。

## 8. 维护本页

- 新增专题文档时，在第 2、3 节的表格里加一行，别堆到 README 里。
- 命令或环境变量有变化时，同步更新第 4、5 节；功能描述的变化以 README 为准，本页不复制细节。
