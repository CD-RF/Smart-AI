# Smart AI · 明白办

面向老年人、残障人士与低数字素养人群的公共服务办理引导平台。

![Next.js](https://img.shields.io/badge/Next.js-15-black)
![TypeScript](https://img.shields.io/badge/TypeScript-5.8-blue)
![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A5%2022.12-339933)
![Storage](https://img.shields.io/badge/Storage-SQLite-044a64)
![Tests](https://img.shields.io/badge/tests-49%20unit%20%2B%2010%20e2e-brightgreen)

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
- [接口与脚本说明](#接口与脚本说明)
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
| 材料字段抽取 | 图片直接读成结构化字段（证件类型、年度、金额、签发单位、印章），OCR 之外的视觉通道 | 材料报告 |
| 材料字段核对 | 凭证年度与本次办理年度不一致、缺印章时直接标「需核对」，不停留在“有没有这张纸” | 材料报告 |
| 流式进度 | 理解 → 检索 → 核验 → 生成四阶段实时反馈，失败自动回退普通请求 | 任务工作台 |
| MCP Server | 政策检索能力按 MCP 协议对外暴露，第三方 Agent 可直接复用 | `mcp/server.mjs` |
| 材料核对报告 | 按模块列出关键材料命中情况、识别到的日期金额电话、缺失项与下一步 | 报告卡片 |
| 政策证据链 | 每条结论附本地库条目标题、适用地区、有效期与原文链接 | 证据面板 |
| 政策库 Skill | 检索、取条款、查覆盖率做成模型可调用的工具，模型会自己改写检索词再查 | `lib/skills/` |
| 联网核验 | 抓官方域名原文做比对，给出“一致 / 冲突 / 无法核验”结论；冲突不覆盖本地条目 | 证据徽标 + 解答底部 |
| 核验回流 | 官网原文先落草稿，人工口令审核后才入库 | `/admin/policies/drafts` |
| 地图落点 | 按地点类型与当前城市生成高德搜索链接，不编造门牌号 | 每个办理步骤 |
| 政策资料库 | 只读浏览，按事项筛选、可跳原文、支持关键词搜索；写接口默认关闭 | `/policies`（旧 `/admin/policies` 跳转） |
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

依赖清单以 `package.json` 与 `package-lock.json` 为准，`npm ci` 可完全复现；完整环境变量与默认值见 [`.env.example`](.env.example)。

### 三步跑起来

```bash
git clone https://github.com/CD-RF/Smart-AI.git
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
#  "modelProvider":"deepseek","documentParsing":true,"ocrEnabled":true,"policyCount":264}
```

`status` 为 `ok` 表示服务与本地政策库都已就绪。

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
flowchart LR
  subgraph browser["浏览器"]
    direction TB
    UI["页面 App Router"]
    A11Y["无障碍 / 语音"]
  end

  subgraph server["Next.js 服务端"]
    direction TB
    API["Route Handlers"]
    CORE["任务 / 解答 / 材料报告"]
    AI["DeepSeek 解析"]
    RAG["政策库检索"]
    WEB["联网核验（可选）"]
    DOC["文档解析 + OCR"]
  end

  subgraph ext["外部依赖"]
    direction TB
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
| 检索 | 自建混合检索 | 政策库 264 条，先用地区/事项/有效期硬过滤，再做关键词与语义召回；语义与重排是加分项，失败自动退回关键词 |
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
- 评测：10 组用例覆盖地区、时间、跨事项、无证据四类风险，通过率 10/10（`npx tsx scripts/evaluate-rag.ts` 可复现）。

### 工具调用：检索从“前置步骤”变成“模型会用的 Skill”

原来检索是写死的：拿用户原话查一次，top-6 直接喂给模型，召回不对模型也改不了。现在检索被包成工具：

| Skill | 作用 |
|---|---|
| `policy_search` | 检索本地库，**检索词由模型改写**（“给低保的父亲交医保”→ “参保资助 低保 缴费标准”） |
| `policy_get` | 按 `policyId` 下钻某条完整表述 |
| `policy_coverage` | 查本地是否收录该地区，也是触发联网核验的判据 |
| `web_verify` | 拿事实去官网核验，返回结论与原文摘录 |

循环上限 4 轮、6 次调用、12 秒总预算，超预算强制输出最终 JSON。降级顺序：**支持 tools → 单轮预检索 → 规则兜底**；本地/私有端点默认走单轮（tools 支持不一致，需 `DEEPSEEK_TOOLS=true` 显式开启），`deepseek-reasoner` 直接判定不支持。每轮调用都记进 `agentTrace`，可在返回体里看到模型查了几次、查了什么。

引用也从“标题模糊匹配”改成 **policyId 白名单**：模型输出的 `claims[].citeIds` 只要不在本次给定条目里就会被丢弃，编不出不存在的依据。

### 联网核验：给结论，不给线索

```text
触发条件：本地库未收录该地区（且有模型） 或 用户点“核验官网原文”
      ↓
检索 → 只留官方域名（*.gov.cn，可用 WEB_VERIFY_DOMAIN_ALLOWLIST 追加）
      ↓
抓正文（去导航/脚本）→ 抽含该条目的段落 → 与本地条目比对数值与表述
      ↓
一致 / 冲突 / 无法核验
```

- **判据写死**：金额、比例、期限这类带单位的量严格比对，同级单位不同值即判冲突；官网没提到该条 → 无法核验，**不等于一致**。
- **冲突不覆盖**：本地条目保持原样，冲突显式呈现在证据徽标与风险提示里，并要求人工确认。
- **抓不到就是抓不到**：没有可用官方页面时界面写“未核验”，不会假装查过。
- **回流**：官网原文先落 `policy_drafts`，需 `ADMIN_TOKEN` 人工审核后才入库（`/admin/policies/drafts`）。
- 总耗时上限 6 秒、最多 3 页、结论缓存 24 小时；核验结果不影响“无 Key 也能跑”的规则路径。
- **频次与额度**：单任务 10 分钟内最多检索 6 次，全局每分钟最多 20 次；同一批证据只发一次检索（抓到官方页就不再追加）；供应商返回额度不足时进入 10 分钟冷却，期间不再发起请求。命中限制时提示「您的使用次数已超，请等待一下重试。」，冷却时提示「联网检索额度已用完，请等待一下重试。本次仅依据本地知识库作答。」
- 指定的检索通道失效（欠费、额度耗尽、限流）时自动改用免 Key 的必应再试一次，并在提示里写明已降级；免 Key 通道常混入门户页，标题/摘要不含查询关键词的线索会被直接丢弃。

### 混合检索：关键词兜底，向量加分

```text
事项 + 地区 + 有效期硬过滤（不放松）
      ↓
关键词加权 → 融合 text-embedding-v3 语义相似度 → gte-rerank-v2 精排
      ↓
任一层失败即跳过，最终回退纯关键词
```

硬过滤在前，语义只在候选集里打分，所以「查学生资助不会返回医保条目」这条底线不受向量影响。没配 Key、向量表为空、接口超时，都自动回到关键词模式，结果集只会少不会错。

### 多模态：材料从「一堆字」变成「一组字段」

```text
图片 → OCR 文字（保底） + qwen3-vl-plus 视觉抽取（结构化）
      ↓
字段：材料类型 / 姓名(掩码) / 证件尾号 / 所属年度 / 金额 / 签发单位 / 有无印章
      ↓
与本次办理年度比对 → 不一致直接标「需核对」
```

- 姓名与证件号由服务端强制掩码，不依赖模型自觉；
- 只在图片 ≤ 4MB 时启用，超限退回 OCR，避免一次请求过久；
- 视觉结果只用于材料自查，不参与政策结论生成。

### 流式与思考过程可视化

`/api/chat/stream` 按 SSE 推送四个阶段：理解 → 检索 → 核验 → 生成。前端读流渲染步骤条，任何异常（代理吞流、浏览器不支持、服务出错）都会自动回退 `/api/chat` 的普通 JSON 响应，功能不降级。输出仍是结构化 JSON，所以不推原始 token——推阶段比推字符更能说明「AI 在做什么」。

### MCP：把政策能力交出去

```json
{
  "mcpServers": {
    "smart-ai-policy": {
      "command": "node",
      "args": ["<项目绝对路径>/mcp/server.mjs"]
    }
  }
}
```

暴露 `policy_search`、`policy_get`、`policy_coverage` 三个只读工具，直连 SQLite 政策库，不联网、不接触用户材料。任何支持 MCP 的客户端都能复用它做政务政策检索，而不必重复维护语料与地区/年度过滤。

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
  policies/                只读政策资料库（公开）
  api/                     tasks / chat / confirmations / documents / policies / health
components/                任务工作台、上传弹窗、材料报告、政策库、隐私提示
lib/
  ai/                      DeepSeek / 百炼调用、工具调用循环、流式、澄清与步骤生成
  skills/                  Skill 契约与注册表（政策检索 / 取条款 / 覆盖率 / 联网核验）
  rag/                     混合检索、覆盖率、向量索引
  documents/               解析、OCR、视觉字段抽取、材料报告
  geo/                     地图搜索链接
  policies/                264 条政策（内置 63 条种子 + 官方渠道抓取 201 条）
  security/                会话、脱敏、审计、风险
  store.ts                 SQLite 访问
mcp/                       政策知识 MCP Server（stdio）
scripts/                   启动、性能采样、检索评测、政策抓取、向量化、视觉评测
tests/                     单元测试、端到端测试、评测用例
deploy/                    Docker Compose + Caddy 生产部署
```

---

## 配置项

完整变量、默认值与最小配置见 [`.env.example`](.env.example)：最小可用配置为空，不填任何变量也能运行。

| 变量 | 必填 | 默认 | 说明 |
|---|---|---|---|
| `SMART_AI_DB_PATH` | 否 | `.data/smart-ai.sqlite` | SQLite 文件路径，目录需可写 |
| `DEEPSEEK_API_KEY` | 否 | 空 | 模型 Key；留空则走规则引擎 |
| `DEEPSEEK_BASE_URL` | 否 | `https://api.deepseek.com` | 兼容端点；本地模型只填此项 |
| `DEEPSEEK_MODEL` | 否 | `deepseek-chat` | 模型名，如 `deepseek-reasoner`、`qwen2.5:14b` |
| `DEEPSEEK_TIMEOUT_MS` | 否 | `8000` | 单次模型调用超时，本地模型建议 30000 到 60000 |
| `TAVILY_API_KEY`、`BOCHA_API_KEY`、`SERPER_API_KEY` | 否 | 空 | 联网核验，任选其一 |
| `WEB_SEARCH_PROVIDER` | 否 | 自动 | 强制通道：`tavily`、`bocha`、`serper`、`sogou`、`bing` |
| `WEB_SEARCH_DISABLED` | 否 | 空 | `true` 时完全关闭联网检索与核验 |
| `WEB_VERIFY_ENABLED` | 否 | `true` | `false` 时关闭官网核验；关闭后不再抓页面，只保留检索关闭前的行为 |
| `WEB_VERIFY_DOMAIN_ALLOWLIST` | 否 | 空 | 追加官方域名，逗号分隔；默认只认 `*.gov.cn` |
| `WEB_VERIFY_MAX_PAGES` | 否 | `3` | 单次核验最多抓几页官方页面 |
| `WEB_VERIFY_TIMEOUT_MS` | 否 | `6000` | 单次核验总耗时上限（检索 + 抓页） |
| `WEB_VERIFY_CACHE_TTL_MS` | 否 | `86400000` | 核验结论缓存时长 |
| `WEB_SEARCH_MAX_PER_TASK` | 否 | `6` | 单个任务 10 分钟内最多检索几次 |
| `WEB_SEARCH_MAX_PER_MINUTE` | 否 | `20` | 全局每分钟最多检索几次，防止并发打空额度 |
| `WEB_SEARCH_COOLDOWN_MS` | 否 | `600000` | 供应商额度耗尽后的冷却时长，期间直接走降级通道 |
| `DEEPSEEK_TOOLS` | 否 | 空 | 本地/私有端点默认不用 tools；设 `true` 才尝试工具调用 |
| `AGENT_MAX_ROUNDS`、`AGENT_MAX_TOOL_CALLS`、`AGENT_DEADLINE_MS` | 否 | `4`、`6`、`12000` | 工具循环的轮数、调用次数与总预算 |
| `DASHSCOPE_API_KEY` | 否 | 空 | 阿里云百炼 Key：视觉抽取、向量、重排共用；留空则全部退回 OCR + 关键词 |
| `DASHSCOPE_VLM_MODEL` | 否 | `qwen3-vl-plus` | 材料图片结构化抽取模型 |
| `DASHSCOPE_EMBEDDING_MODEL`、`DASHSCOPE_RERANK_MODEL` | 否 | `text-embedding-v3`、`gte-rerank-v2` | 检索的语义召回与精排模型 |
| `VISION_EXTRACT_ENABLED`、`RAG_VECTOR_ENABLED`、`RAG_RERANK_ENABLED` | 否 | 空（启用） | 设为 `false` 可单独关闭某一层，便于对比实验 |
| `ADMIN_TOKEN` | 否 | 空 | 政策库写接口口令；不配置则写接口一律 403 |
| `PORT` | 否 | `3000` | 服务监听端口 |

---

## 脚本与测试

| 命令 | 说明 |
|---|---|
| `npm run dev` | 本地开发 |
| `npm run build`、`npm run start` | 生产构建与启动 |
| `npm run lint` | ESLint |
| `npm run typecheck` | TypeScript 类型检查 |
| `npm test` | Vitest 单元测试，49 项 |
| `npm run test:e2e` | Playwright 端到端，10 条，桌面与移动各跑一遍 |
| `npm run test:performance` | 本地并发性能采样，输出到 `test-results/` |
| `npm run eval:rag` | 检索评测（10 组边界用例），结果打印到控制台 |
| `npm run eval:vision` | 视觉字段抽取评测（12 张样张 + 标注），低于 90% 以非 0 退出 |
| `npm run fixtures:material` | 重新生成材料评测样张与 `ground-truth.json` |
| `npm run policies:fetch -- --limit=20` | 按省份×事项抓取官方政策摘要入库（`--dry` 只预览） |
| `npm run policies:embed` | 政策向量化（增量补，`--force` 全量重算） |
| `npm run mcp` | 以 stdio 启动政策知识 MCP Server |

单元测试覆盖任务状态流转、会话隔离、接口错误码、政策过滤（地区、时间、跨事项）、核验判定（一致/冲突/无法核验、官方域名白名单、抓不到页面不冒充）、Skill 注册表与草稿回流、文档解析、地图关键词、脱敏与审计字段最小化。
端到端覆盖首页到指南的完整流程、材料解析、澄清问答、兜底话术、无障碍与越权访问。

视觉抽取有两套**字段级评测**，均可复现：

| 数据集 | 内容 | 结果 |
|---|---|---|
| 合成样张（12 张） | 覆盖三类事项、不同年度与金额、带旋转/噪点/有无印章 | 68/68 = **100%** |
| 真实版式（4 张） | 税务系统截图、单位社保证明、养老保险缴费单、学生证内页模板 | 可评估字段 9/10 = **90%**；遮挡字段拒绝 6/7 |

真实集的 1 次错误是把 15 位社会保险登记号当成证件尾号——这正是真实材料里最容易犯的错，已如实记录而非修正数据。真实样本均已去除 EXIF，且不含姓名、证件号、照片等可识别信息；含个人信息的样本按最小化原则不纳入、不留存。

运行：`npm run eval:vision`（合成集）、`npm run eval:vision -- --real`（真实集）。

CI（`.github/workflows/ci.yml`）在 push 与 PR 时依次执行 lint、单元测试、构建、类型检查和 e2e。

---

## 部署

- 本地运行：见 [快速开始](#快速开始)。
- Docker + Caddy（自动 HTTPS）：`deploy/` 下已提供 `Dockerfile`、`docker-compose.prod.yml` 与 `Caddyfile`，按注释填入域名即可。
- 在线演示：<https://wbapp-551hbcyvpjrcfwqseim6oe.app.workbuddy.host/?sharecode=6HHKLUBS53>

```bash
docker compose up -d --build
# 生产编排（含 Caddy 与 HTTPS）
docker compose -f deploy/docker-compose.prod.yml up -d --build
```

本项目是单实例应用：SQLite 与进程内缓存，不支持多副本共用一个库。

---

## 已知边界

1. 政策库为 264 条公开摘要（63 条内置种子 + 从官方渠道抓取的 201 条），覆盖 31 个省级地区与全国口径；未收录的市县仍会退回省级/全国条目，并提示核对地方标准。
2. OCR 只处理前 3 页，扫描件清晰度影响识别率；核对报告仅用于自查，不替代官方审核。
3. 地图给出的是“当前城市 + 地点类型”的搜索结果，具体窗口地址以官方公布为准。
4. 系统不代替任何政府窗口，不提交正式申请；“确认”只代表知情。
5. 单实例部署，不支持横向扩展。
6. 联网核验只抓 `*.gov.cn` 等白名单域名的正文，抓不到就是“未核验”；核验一致也不等于官方确认，冲突时以官网原文和窗口答复为准。
7. 自动核验只在“本地库未收录该地区”且有模型时触发，最多 6 秒；未收录地区的官方页面可能仍抓不全，此时结论按未核验处理。
8. 视觉字段抽取只处理 4MB 以内的图片，且字段会做掩码；识别结果用于自查，不作为办理依据。
9. 政策自动抓取受政府站点反爬与页面结构影响，覆盖率不稳定；批量扩容建议配置付费检索通道或直接导入政策原文。
10. 联网检索有频次上限（单任务 6 次 / 10 分钟，全局 20 次 / 分钟）；超限或额度耗尽时会明确提示等待重试，不会静默降级成“未核验”，也不会偷偷换用质量更差的通道冒充结果。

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
| 代码仓库 | <https://github.com/CD-RF/Smart-AI> |

---

## 接口与脚本说明

本仓库不附带额外文档，全部说明集中在本 README 与代码注释：

- **接口**：`app/api/**/route.ts`，入参用 Zod 定义在 `lib/api/schemas.ts`，错误码为稳定的英文常量（如 `TASK_NOT_FOUND`、`POLICY_READONLY`）。共 10 个 Route Handler。
- **脚本**：`scripts/` 下每个脚本头部都有用途与参数说明（`--limit`、`--dry`、`--force`）。
- **数据结构**：任务与政策表结构见 `lib/store.ts` 的 `migrate()`，字段含义由列名直接表达。

---

## 许可与使用

- 代码仅用于参赛评审与学习交流，未经团队同意请勿用于商业用途。
- 政策摘要来自公开渠道，版权归原发布机构；引用请以官方原文为准。
- 请勿在演示环境上传真实身份证、银行卡、病历等敏感材料。
