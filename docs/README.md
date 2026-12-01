# 文档索引

Smart AI（明白办）的全部文档与代码同仓维护。按下面的顺序读，可以在一小时内建立完整认知；
已熟悉项目的人可以直接跳到需要的单篇。

## 阅读顺序

| 序号 | 文档 | 适合谁 | 读完后你能 |
|---|---|---|---|
| 1 | [../README.md](../README.md) | 所有人 | 知道项目做什么、怎么在 3 分钟内跑起来、架构长什么样 |
| 2 | [introduction.md](introduction.md) | 评委、初次了解作品的人 | 说清使用方式、亮点、AI 在测试环节的用法、原创性说明 |
| 3 | [technical-report.pdf](technical-report.pdf) | 技术评审、答辩 | 理解需求分析、系统架构、AI 方案、核心实现与创新点（≤ 30 页） |
| 4 | [api.md](api.md) | 开发者、二次开发 | 直接调通 8 个接口，知道每个错误码怎么处理 |
| 5 | [evaluation.md](evaluation.md) | 评测、答辩 | 复现检索评测与测试结论，判断可信度 |
| 6 | [deployment.md](deployment.md) | 部署者、运维 | 把同一份代码跑在本机、容器或公网服务器上 |
| 7 | [environment.md](environment.md) | 部署者、排错 | 知道每个环境变量管什么，遇到报错知道先查哪里 |

## 其他材料

| 内容 | 位置 |
|---|---|
| 生产部署速查（Docker Compose + Caddy） | [../deploy/README.md](../deploy/README.md) |
| 检索评测原始用例 | [../tests/evaluation/cases.json](../tests/evaluation/cases.json) |
| 技术文档网页版（PDF 由它打印生成） | `technical-report.html` |
| 界面截图（9 张，取自实际运行界面） | `images/` |

## 维护约定

- 文档里的命令、版本号、接口路径必须能在仓库当前代码上复现，改动代码时同步改文档。
- 不写无法验证的数字。拿不到的数据标“待补”，不按行业惯例填。
- 一个概念只用一个名字：项目叫“Smart AI（明白办）”，流程环节固定为“识别事项、点选澄清、证据检索、材料核对、人工确认”。
