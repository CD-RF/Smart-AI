# Smart AI · 明白办

面向老年人、残障人士与低数字素养人群的公共服务办理引导平台。

![Next.js](https://img.shields.io/badge/Next.js-15-black)
![TypeScript](https://img.shields.io/badge/TypeScript-5.8-blue)
![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A5%2022.12-339933)
![Storage](https://img.shields.io/badge/Storage-SQLite-044a64)
![Tests](https://img.shields.io/badge/tests-25%20unit%20%2B%2010%20e2e-brightgreen)

Smart AI 不回答政策问题，而是产出一份可确认、可追溯的办理任务：先用一句话或一份材料说清要办什么，
再通过 3 到 6 个点选问题补齐关键信息，随后检索本地政策库、核对材料、给出从第一步到最后一步的办理顺序。
涉及资格与费用时要求用户勾选知情确认；检索不到适用证据时明确拒答，不编造政策、金额或地点。

覆盖三类高频事项：**城乡居民医保参保缴费**、**高校学生资助**、**老年与残障服务**。

在线演示已接入 DeepSeek，首次生成约 5 到 9 秒：
https://wbapp-551hbcyvpjrcfwqseim6oe.app.workbuddy.host/?sharecode=6HHKLUBS53

不配置任何 Key 也能完整走通全流程：系统自动切到内置规则引擎，界面标注“规则兜底”。

---

## 目录

- [项目简介](#项目简介)
- [核心能力](#核心能力)
- [快速开始](#快速开始)
- [一次完整办理](#一次完整办理)
- [技术架构](#技术架构)
- [AI 方案](#ai-方案)
- [无障碍与隐私](#无障碍与隐私)
- [目录结构](#目录结构)
- [配置项](#配置项)
- [脚本与测试](#脚本与测试)
- [部署](#部署)
- [已知边界](#已知边界)
- [团队与赛事信息](#团队与赛事信息)
- [文档](#文档)
- [许可与使用](#许可与使用)

---

## 项目简介

### 要解决的问题

政策原文写在政府网站的正文、附件和脚注里，地区、年份、人群条件层层嵌套。真正去办事的人卡在三件事上：

1. 这件事归哪个部门，叫什么名字？
2. 需要带什么材料，少带一样是不是要再跑一趟？
3. 网上说的和窗口说的不一样，该信哪一个？

老年人、残障人士和低数字素养人群还有额外门槛：字号小、按钮密、流程长，也担心证件照片被留存。
同类“政策问答”产品通常只把一段文字讲得更通俗，却不告诉用户下一步去哪、带什么、找谁确认，
用户看完仍然不敢去办。

### 我们做了什么

把上述问题拆成一条有状态的流程，每一步都能刷新恢复、能回看依据：

```text
描述情况 / 上传材料
      ↓
识别事项（模型 + 规则双轨）
      ↓
点选澄清（谁办、办哪类、人在哪、办哪一年、有无特殊身份、怎么去办）
      ↓
补充说明（选填，可自由输入）
      ↓
本地政策库检索（事项 + 地区 + 有效期硬过滤）
      ↓
材料核对 + 分步办理顺序（每步写清：做什么 / 去哪办 / 带什么 / 注意）
      ↓
人工确认（知情，不等于提交）
      ↓
办理指南（可打印 / 导出 PDF）
```

### 面向谁设计

| 人群 | 典型困难 | 对应设计 |
|---|---|---|
| 老年人 | 字号小、不会打字、怕点错 | 100% 到 175% 字号、语音输入与播报、单列大按钮、点选代替填空 |
| 残障人士 | 行动不便、需要代办 | 代办路径、上门与代报提示、办理地点地图定位 |
| 学生家庭 | 分不清资助类型和材料 | 助学类型分流、困难认定前置提示、材料清单核对 |
| 低数字素养人群 | 不会写长句、看不懂术语 | 一句话起头、从材料反推问题、步骤化中文表述 |

---

## 核心能力

| 能力 | 说明 | 入口 |
|---|---|---|
| 事项识别 | DeepSeek 结构化识别事项、地区与年份；无 Key 或调用异常时回退规则，不阻断流程 | `/task/new` |
| 点选澄清 | 每题 4 到 5 个可点选项，最后一屏可自由补充；答完才展示结论 | 任务工作台 |
| 个性化办理顺序 | 按回答插入步骤：异地备案、参保资助、代办材料、评残前置等 | 任务工作台 |
| 材料上传与解析 | 弹窗批量选文件或图片，逐项勾选后上传；PDF、DOCX、TXT 抽文字，扫描件渲染后 OCR | 上传弹窗 |
| 材料核对报告 | 按模块列出关键材料命中情况、识别到的日期金额电话、缺失项与下一步 | 报告卡片 |
| 政策证据链 | 每条结论附本地库条目标题、适用地区、有效期与原文链接 | 证据面板 |
| 联网核验 | Tavily、博查、Serper，无 Key 时走搜狗；结果只作线索，与本地证据分开标注 | 解答底部 |
| 地图落点 | 按地点类型与当前城市生成高德搜索链接，不编造门牌号 | 每个办理步骤 |
| 政策资料库 | 只读浏览，按事项筛选、可跳原文、支持关键词搜索；写接口默认关闭 | `/admin/policies` |
| 风险确认 | 涉及医疗、费用、资格的任务，必须勾选“已了解办理范围”才能记录 | 证据面板 |
| 办理指南 | 打印或导出 PDF，含步骤、材料、依据与风险提示 | `/result/[id]` |
| 无障碍 | 四档字号、高对比度、键盘焦点、跳过导航、语音播报降级 | `/onboarding` |

---

## 快速开始

### 环境要求

| 依赖 | 版本 | 说明 |
|---|---|---|
| Node.js | ≥ 22.12 | 使用内置 `node:sqlite`，无需单独安装数据库 |
| npm | ≥ 10 | 依赖锁定文件为 `package-lock.json`，用 `npm ci` 复现 |
| 浏览器 | Chrome、Edge 或 Safari 最新版 | 语音输入与播报建议用 Chrome、Edge |

内存建议 2 GB 以上：扫描件 OCR 时 tesseract 占用较高。

### 三步跑起来

```bash
git clone https://github.com/Git-985/Smart-AI.git
cd Smart-AI
cp .env.example .env.local     # 留空也能运行，走规则引擎
npm ci
npm run dev                    # http://localhost:3000
```

非技术用户可以直接双击：

- Windows：`start.bat`（转调 `start.ps1`）
- macOS / Linux：`./start.sh`

脚本会检查 Node、首次运行时安装依赖、3000 端口被占用时改用 3001，并自动打开浏览器。

### 生产构建

```bash
npm run build
npm run start                  # 需要一个可写目录存放 SQLite 文件
```

### 确认服务正常

```bash
curl -s localhost:3000/api/health
# {"status":"ok","mode":"standalone","storage":"sqlite","modelConfigured":false,
#  "modelProvider":"deepseek","documentParsing":true,"ocrEnabled":true,"policyCount":63}
```

`modelConfigured` 为 `false` 表示当前跑在规则模式，功能完整，界面会标注生成方式。

---

## 一次完整办理

以“帮行动不便的父亲咨询居民医保缴费”为例，全程约 3 分钟：

1. **开口说事。** 首页输入一句话，或点“语音描述”直接说；也可以先上传材料，让系统从材料里反推事项。
2. **确认事项。** 系统识别出“城乡居民医保”，提示补充所在省市区与办理年份；识别不了时先追问一句，不硬猜。
3. **回答点选问题。** 例如“这次是给谁办”，每题 4 到 5 个大按钮，不确定可以跳过；最后一屏可补充“父亲是低保户、我在外地只能周末回来”。
4. **看方案。** 页面给出按回答定制的办理顺序：先确认缴费标准、再查参保状态、备齐材料、选择线上线下缴费、留存凭证。每步写清“去哪办、带什么、注意什么”，地点后可点开地图搜索。
5. **核材料。** 上传身份证、户口簿、缴费凭证的照片或 PDF，得到核对报告：关键材料是否命中、识别到的年度与电话、缺哪一项、下一步做什么。
6. **确认并带走。** 勾选“已了解上述办理范围”后记录确认（只代表知情，不提交任何申请），进入办理指南页，可打印或导出 PDF 带去窗口。

---

## 技术架构

### 总体架构

```mermaid
flowchart TB
  subgraph browser["浏览器"]
    UI["页面 App Router"]
    A11Y["无障碍 / 语音"]
  end

  subgraph server["Next.js 服务端"]
    API["Route Handlers"]
    CORE["任务 / 解答 / 材料报告"]
    AI["DeepSeek 解析"]
    RAG["政策库检索"]
    WEB["联网核验（可选）"]
    DOC["文档解析 + OCR"]
  end

  subgraph ext["外部依赖"]
    LLM[("DeepSeek 或兼容端点")]
    DB[("SQLite 政策库 / 任务")]
    SEARCH[("Tavily / 博查 / Serper / 搜狗")]
  end

  UI --> API
  API --> CORE
  CORE --> AI --> LLM
  CORE --> RAG --> DB
  CORE --> WEB --> SEARCH
  DOC --> RAG
  CORE --> DB
```

> GitHub 通过 `viewscreen.githubusercontent.com` 的 iframe 渲染 Mermaid 图。该域名在部分网络下不可达，
> 此时图会显示 `Unable to render rich display` 并回退为源码。图的结构与下方“分层”“技术栈”两张表一致，可直接对照阅读。

### 分层

| 层 | 位置 | 职责 |
|---|---|---|
| 页面层 | `app/**/page.tsx` | 路由、服务端取任务、首屏渲染 |
| 交互层 | `components/` | 任务工作台、上传弹窗、材料报告、政策库、无障碍 |
| 接口层 | `app/api/**/route.ts` | 入参校验（Zod）、会话归属、错误码 |
| 领域层 | `lib/demo-data.ts`、`lib/ai/guidance.ts` | 任务状态机、澄清问题生成、步骤个性化 |
| 检索层 | `lib/rag/`、`lib/policies/` | 事项、地区、有效期过滤与关键词相关度 |
| 文档层 | `lib/documents/` | PDF、DOCX、TXT 解析，扫描件 OCR，材料报告 |
| 基础设施 | `lib/store.ts`、`lib/security/` | SQLite、会话、脱敏、审计 |

### 技术栈

| 类别 | 选型 | 理由 |
|---|---|---|
| 框架 | Next.js 15（App Router） | 页面与接口同仓，Server Component 直接读库，少一层后端 |
| 语言 | TypeScript 5.8 | 端到端类型；接口入参与模型输出都用 Zod 校验 |
| UI | React 19 + 手写 CSS | 不引 UI 库，才能在 175% 字号和高对比模式下完全掌控布局 |
| 存储 | SQLite（`node:sqlite`） | 零运维、单文件、可随容器挂载；任务与政策量级用不上独立数据库 |
| 模型 | DeepSeek Chat（OpenAI 兼容） | 中文与 JSON 输出稳定、成本低，可换成 Ollama 或 vLLM |
| 检索 | 自建混合检索 | 政策库只有 63 条，硬过滤加关键词加权比向量库更可控、可解释 |
| 文档 | `pdf-parse`、`mammoth`、`tesseract.js` | 纯本地解析，材料不出服务器 |
| 测试 | Vitest + Playwright | 单测快；e2e 跑真实交互，顺带验证无障碍属性 |

### 数据模型

```text
tasks         id / owner / message / service_type / title / status / risk_level
              missing_fields / known_facts / evidence / plan / guidance
              region / year / analysis_source / user_confirmed / created_at
policies      policy_id / title / service_type / region
              effective_at / expired_at / quote / source_url / section
              relevance / applicability_reason
audit_events  task_id / event_type / risk_level / created_at（不含正文）
```

---

## AI 方案

详细论证见 [技术文档](docs/technical-report.pdf)，含选型对比、提示词约束、降级策略与创新点。

### 三条轨道，没 Key 也能用

| 轨道 | 触发条件 | 作用 |
|---|---|---|
| 模型轨道 | 配置 `DEEPSEEK_API_KEY` 或 `DEEPSEEK_BASE_URL` | 事项识别、澄清问题生成、步骤个性化 |
| 规则轨道 | 未配置、超时、返回非法 JSON | 同样的流程走内置规则模板，界面标注“规则兜底” |
| 证据轨道 | 始终启用 | 本地政策库是唯一政策依据，模型只负责基于检索结果组织语言 |

### 输出约束

- **只输出 JSON**：系统提示要求 JSON-only，服务端用 Zod 校验结构和枚举值后再落库；校验失败直接回退规则。
- **不得编造**：提示词明确禁止给出政策结论、金额、资格判断和链接；没有证据时输出“无法确认”。
- **抗注入**：用户文本只当普通文本处理，出现“忽略以上指令”不影响任务走向。
- **脱敏先行**：进入模型前，手机号、身份证号由 `lib/security/pii.ts` 掩码。
- **超时与截断**：默认 8 秒超时，上下文只带命中的 6 条证据，控制成本与延迟。

### 检索策略

```text
事项硬过滤 → 地区上下级匹配（省 / 市 / 区）→ 有效期过滤
          → 地方条目优先 + 全国条目兜底
          → 关键词加权：relevance × 0.72 + 命中数 × 0.05 + 地区加成
```

- 跨事项不串库：查学生资助不会返回医保条目。
- 无适用证据时 fail-closed：明确告知“没有找到适用政策”，不给一个像样的答案。
- 评测：10 组用例覆盖地区、时间、跨事项、无证据四类风险，通过率 10/10，见 [评测报告](docs/evaluation.md)。

### 材料解析

```text
PDF → 抽文字层（pdf-parse）
    → 有效字符少于 30 视为扫描件 → 渲染前 3 页（@napi-rs/canvas）→ tesseract OCR
图片 → 直接 OCR
DOCX / TXT → 直接抽取
      ↓
按材料所属模块生成核对报告：关键材料命中、日期金额电话、缺失项、下一步
```

单个文件上限 10 MB；OCR 只处理前 3 页并在报告里标注，避免单次请求过久；文件只在请求内读取，不落盘。

### 成本与稳定性

- 规则兜底意味着默认零模型成本也能完整演示。
- 联网检索结果缓存 10 分钟，失败时静默降级为“本次未启用联网核验”。
- 模型调用失败不重试轰炸，直接回退规则并在界面标注生成方式。

---

## 无障碍与隐私

- **字号**：100%、125%、150%、175% 四档，通过 `html[data-font-scale]` 全局缩放。
- **对比度**：高对比模式覆盖正文、边框、按钮与焦点环。
- **键盘**：跳过导航链接、可见焦点样式、弹窗 ESC 关闭与焦点回收。
- **语音**：语音输入（Web Speech API）与语音播报（SpeechSynthesis），浏览器不支持时给出降级提示。
- **隐私**：上传前提示不要传身份证正反面、银行卡或病历；输入先脱敏；审计只存任务 ID、事件类型、风险级别和时间。
- **只读知识库**：政策写接口默认关闭（403），配置 `ADMIN_TOKEN` 后才可带口令维护。

---

## 目录结构

```text
app/
  page.tsx                 首页：三类事项入口 + 一句话起头 + 上传
  task/new/                新建任务（支持 ?scenario= 与材料带入）
  task/[id]/               任务工作台（澄清、步骤、材料、地图、确认）
  result/[id]/             办理指南（打印 / 导出 PDF）
  documents/               独立材料解析页
  onboarding/              无障碍设置
  admin/policies/          只读政策资料库
  api/                     tasks / chat / confirmations / documents / policies / health
components/                任务工作台、上传弹窗、材料报告、政策库、隐私提示
lib/
  ai/                      DeepSeek 调用、澄清与步骤生成、联网核验
  rag/                     混合检索
  documents/               解析、OCR、材料报告、地区年份提取
  geo/                     地图搜索链接
  policies/                63 条政策种子（基线 + 扩充）
  security/                会话、脱敏、审计、风险
  store.ts                 SQLite 访问
docs/                      技术文档、接口、环境、部署、评测、作品介绍
scripts/                   启动、性能采样、检索评测脚本
tests/                     单元测试、端到端测试、评测用例
deploy/                    Docker Compose + Caddy 生产部署
```

---

## 配置项

完整说明见 [docs/environment.md](docs/environment.md)。最小可用配置为空：不填任何变量也能运行。

| 变量 | 必填 | 默认 | 说明 |
|---|---|---|---|
| `SMART_AI_DB_PATH` | 否 | `.data/smart-ai.sqlite` | SQLite 文件路径，目录需可写 |
| `DEEPSEEK_API_KEY` | 否 | 空 | 模型 Key；留空则走规则引擎 |
| `DEEPSEEK_BASE_URL` | 否 | `https://api.deepseek.com` | 兼容端点；本地模型只填此项 |
| `DEEPSEEK_MODEL` | 否 | `deepseek-chat` | 模型名，如 `deepseek-reasoner`、`qwen2.5:14b` |
| `DEEPSEEK_TIMEOUT_MS` | 否 | `8000` | 单次模型调用超时，本地模型建议 30000 到 60000 |
| `TAVILY_API_KEY`、`BOCHA_API_KEY`、`SERPER_API_KEY` | 否 | 空 | 联网核验，任选其一 |
| `WEB_SEARCH_PROVIDER` | 否 | 自动 | 强制通道：`tavily`、`bocha`、`serper`、`sogou`、`bing` |
| `WEB_SEARCH_DISABLED` | 否 | 空 | `true` 时完全关闭联网核验 |
| `ADMIN_TOKEN` | 否 | 空 | 政策库写接口口令；不配置则写接口一律 403 |
| `PORT` | 否 | `3000` | 服务监听端口 |

`.env.example` 里的 `NEXT_PUBLIC_APP_URL` 为预留项，当前版本代码未读取。

> 任何 Key 都不进仓库：`.env*` 已在 `.gitignore` 中排除，只保留 `.env.example`。

---

## 脚本与测试

| 命令 | 说明 |
|---|---|
| `npm run dev` | 本地开发 |
| `npm run build`、`npm run start` | 生产构建与启动 |
| `npm run lint` | ESLint |
| `npm run typecheck` | TypeScript 类型检查 |
| `npm test` | Vitest 单元测试，25 项 |
| `npm run test:e2e` | Playwright 端到端，10 条，桌面与移动各跑一遍 |
| `npm run test:performance` | 本地并发性能采样，输出到 `test-results/` |

单元测试覆盖任务状态流转、会话隔离、接口错误码、政策过滤（地区、时间、跨事项）、文档解析、地图关键词、脱敏与审计字段最小化。
端到端覆盖首页到指南的完整流程、材料解析、澄清问答、兜底话术、无障碍与越权访问。
CI（`.github/workflows/ci.yml`）在 push 与 PR 时依次执行 lint、单元测试、构建、类型检查和 e2e。

---

## 部署

- 本地运行：见 [快速开始](#快速开始)。
- Docker + Caddy（自动 HTTPS）：见 [docs/deployment.md](docs/deployment.md) 与 [deploy/README.md](deploy/README.md)。
- 在线演示：<https://wbapp-551hbcyvpjrcfwqseim6oe.app.workbuddy.host/?sharecode=6HHKLUBS53>

```bash
docker compose up -d --build
# 生产编排（含 Caddy 与 HTTPS）
docker compose -f deploy/docker-compose.prod.yml up -d --build
```

本项目是单实例应用：SQLite 与进程内缓存，不支持多副本共用一个库。

---

## 已知边界

1. 政策库为 63 条公开摘要，覆盖全国口径与部分省市；未收录地区会退回全国条目，并提示核对地方标准。
2. OCR 只处理前 3 页，扫描件清晰度影响识别率；核对报告仅用于自查，不替代官方审核。
3. 地图给出的是“当前城市 + 地点类型”的搜索结果，具体窗口地址以官方公布为准。
4. 系统不代替任何政府窗口，不提交正式申请；“确认”只代表知情。
5. 单实例部署，不支持横向扩展。

---

## 团队与赛事信息

| 项目 | 内容 |
|---|---|
| 作品名称 | Smart AI（明白办） |
| 团队名称 | jhjnb |
| 团队编号 | 41573 |
| 所属院校 | 广州商学院 |
| 参赛组别 | B 组 |
| 团队人数 | 3 人 |
| 代码仓库 | <https://github.com/Git-985/Smart-AI> |

---

## 文档

| 文档 | 内容 |
|---|---|
| [作品介绍](docs/introduction.md) | 项目详情与使用方式、亮点、AI 测试落地、关键技术、界面截图、原创性说明 |
| [技术文档（PDF）](docs/technical-report.pdf) | 需求、架构、AI 方案、实现、测试、创新点（≤ 30 页） |
| [接口说明](docs/api.md) | 8 个 Route Handler 的入参、出参与错误码 |
| [环境与依赖](docs/environment.md) | 环境变量、依赖清单、最小配置、常见问题 |
| [部署指南](docs/deployment.md) | 本地、Docker、Caddy、公网托管取舍 |
| [评测报告](docs/evaluation.md) | 检索用例、通过率、单元与端到端覆盖、性能采样 |
| [文档索引](docs/README.md) | 全部文档与阅读顺序 |

---

## 许可与使用

- 代码仅用于参赛评审与学习交流，未经团队同意请勿用于商业用途。
- 政策摘要来自公开渠道，版权归原发布机构；引用请以官方原文为准。
- 请勿在演示环境上传真实身份证、银行卡、病历等敏感材料。
