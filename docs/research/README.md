# 调研资料索引

2026-10-27 按 `f908da0` 核对本地未提交资料。保留有独立实测、可复核来源或尚未解决问题的内容；
当前行为以 [ADRs](../adr/)、[架构契约](../architecture/modules.md) 和源码为准。
旧版本的测量与候选建议只适用于文中记录的条件，不代表当前依赖的评估结果或已接受的实施计划。

## 保留资料及用途

| 资料 | 保留理由 |
| --- | --- |
| [PyMuPDF4LLM 适用性](2026-08-25-pymupdf4llm-applicability.md) | 有具体论文的速度、图片拆分和公式边界实测；结构化提取仍未实施 |
| [PyMuPDF 替代方案](2026-10-19-pymupdf-alternatives.md) | 有页面框、旋转和批注外观的独立实验；替换仍需验证 |
| [书目导入归一化](2026-10-20-bibliography-import-normalization.md) | Citation.js 的保真、构建与局部失败实验仍可供后续选型参考 |
| [Citation Key formatter](2026-08-28-citation-key-formatter-design.md) | 已压缩为当前实现、语言选型理由及尚未实现的可选能力 |
| [FastMCP 与 Commonmeta 类型](2026-10-25-fastmcp-commonmeta-types.md) | 保留动态类型转换放宽校验、改写 URI 的具体反例 |
| [Code Mode 收益评估](2026-10-25-mcp-code-mode-benefits.md) | 保留撤回试验的任务、数据、限制与决策依据，避免重复试验；原实现和脚本已撤回，原始结果 JSON 已外部留存 |
| [materialize 与 streaming](2026-10-27-storage-materialize-vs-streaming.md) | 核对了全部 PDF 调用点，解释现有路径分工与可测的优化方向 |
| [依赖注入评估](../modularity-review/2026-10-21/modularity-review.md) | HTTP/MCP 数据库绑定及 ObjectStore 签名配置问题仍存在；仅保留 Markdown 源稿 |
| [发布待核实项](../release-readiness-2026-10-23.md) | PDFium notices 的最终产物分发尚缺完成证据；旧版本验收数字已移除 |

竞品档案、Paperpile 抓取脚本、PDF 基准脚本与各原始结果 JSON 未纳入公开仓库，另行留存；
相关文档内的引用已改为文字标注。

既有调研继续保留：[Advanced Alchemy](advanced-alchemy-next-adoption.md)、
[EmbedPDF](embedpdf-svelte-headless.md)、[Paraglide/gettext](paraglide-gettext-evaluation.md)、
[路由选型](sv-router-evaluation.md)、[Svelte CLI addons](svelte-cli-addons.md)。

## 本轮清理依据

| 移除或压缩的内容 | 判断与依据 |
| --- | --- |
| 存储冷启动审计、回归引入历史 | `dd715ae` 已修复；[永久回归测试](../../tests/test_storage_startup.py)保留冷启动复制和 PDF 确认场景 |
| 对象 UUID4/实体 UUID7 调研 | 已有明确设计；见 [AA 实施契约](../architecture/advanced-alchemy-implementation.md)及 [ADR 0008](../adr/0008-dbos-workflows-and-owned-uuid-objects.md) |
| MCP 工作流覆盖、schema 压缩方案 | `a45823b`、`6f33205` 已实施；[ADR 0004](../adr/0004-research-intelligence-mcp-and-agent.md)记录现有入口与未开放的全文边界 |
| Code Mode 初始建议、评估方法和 Paperpile 入口选型 | 由保留的收益报告、原始结果和竞品 Agent 档案承载有效结论，移除重复方案稿 |
| Lingui 迁移评估和上游全能力清单 | `f908da0` 已实施；[当前翻译工作流](../TESTING.md#frontend-localization)和[应用契约](../architecture/application-http-boundary.md)已同步 |
| 旧 BibTeX/Pybtex 选型和 I, Librarian ACL 设计 | 已经历 Commonmeta 与 Workspace 设计替换；以[元数据契约](../architecture/item-metadata-json.md)及[Workspace 治理](../architecture/workspace-governance.md)为准 |
| 笔记/知识图谱/协作大方案 | 仍假设 CAS、Rubrica、PDF.js、Pipeline 等旧架构，缺少与当前实现吻合的验证，参考性较低 |
| 根目录竞品笔记、模块评估 HTML | 分别已有完整迁移后的产品档案和 Markdown 源稿 |
| Paperpile 功能对照 Markdown/JSON | 约 0.98 MB，基线停在 `8b9f138`，包含已被后续提交改变的功能判断；保留竞品来源资料，移除失效的实现清单及回链 |
| 引用键调研、发布检查 | 移除已实施的接线修复、旧版本号和旧验收结果；保留可选扩展与仍待核实事项 |
