# 真实 PDF 批次试验的方法核对

2026-10-28。本文核对现有本地测量代码，提出本轮实验的解释边界；不包含新的性能结果。
所引用的 `scripts/bench-pdf-import/` 脚本与原始结果 JSON 不随公开仓库分发，已另行留存，下文以文字标注引用。
本轮输入由调用方盘点为 85 份、775,451,940 字节。原文件只读，路径映射、全文和图像留在
忽略提交的本地缓存；报告使用匿名文档编号和汇总统计，不收录原文件名、标题或正文。

## 负载与比较对象

对全部 85 份各处理一次，保留大小、页数、文本密度和失败分布。单个业务批次不超过现有
50 文件限制，可以固定种子打乱后分成 50/35 两批；相同轮次各方案使用相同顺序。
最大文件、最长文档等压力子集应单列，并说明与全量集合重叠，不能把重复处理当成更多独立样本。
三轮轮换方案执行顺序；首次盘点、SHA-256 和抽样读取会预热缓存，不能把随后执行称为冷盘测试。
依据：[批次限制](../../src/quirebase/library/imports.py)、旧运行器（scripts/bench-pdf-import/run.py）。

建议至少比较后端单进程、前端单 Worker、前端多 Worker。若以多 Worker 吞吐作为迁移理由，
应增加后端同等并行度的持久进程池：每个进程独立使用 MuPDF，不能改成多线程同时调用它。
报告同时给出客户端、服务端和双方总 CPU；前端使用多核心与单进程后端的比较不等于同资源
引擎比较。进程池父进程、全部 Worker 的固定内存也计入后端。
依据：旧服务端的串行锁及处理步骤（scripts/bench-pdf-import/server.py）。

前端主比较应采用保留后端精确标识符识别、只迁移全文/页面框/PNG 的精简方案。
旧前端还读取 Info、首页 glyph geometry、首页批注，这些结果没有参与最终识别，是额外工作；
如保留，应作为独立探索方案列出，不能与精简方案混合汇总。原文件上传、哈希、必要验证、
产物持久化规则应在两侧一致。
依据：前端适配器（scripts/bench-pdf-import/client.ts）、
[后端识别规则](../../src/quirebase/library/identifiers.py)、
[已核对的 API 缺口](2026-10-28-embedpdf-import-api-notes.md)。

## 资源采样

旧采样器报告 user+system 核心秒、RSS、macOS physical footprint、OS 物理磁盘读写。
保留完整进程树计量；RSS 求和与 footprint 含义不同，不能把共享映射重复统计当成独占内存。
子进程应持续存活到最终采样后再退出，减少短命进程的 CPU 尾部漏记；采样线程遇到根进程或
子进程退出应报告而非静默中止。计时误差、采样数和实际观察时长也留在原始数据。
依据：resources.py（scripts/bench-pdf-import/resources.py）。

初始化、预热、正式批次分别计时；另记录整个会话的内存峰值。旧代码仅在预热后记录正式峰值，
若大文件预热已经扩大 WASM 内存，只报批次增长会隐藏已保留的高水位。
全量处理跨两批时，持续复用 Worker 的结果与每批新建 Worker 的结果应区分。
固定的 Worker 数还不足以控制资源：活动文件总字节、当前系统可用内存和压力中止条件也要记录。
依据：旧运行器预热位置（scripts/bench-pdf-import/run.py）、
[Worker 数据复制与内存回收观察](2026-10-28-embedpdf-import-api-notes.md#资源计量中容易漏掉的成本)。

IO 至少分别报告原 PDF body、sidecar body、静态初始化资源、服务端物理读写。
热缓存下物理读取接近零不能被解释成无需读取 PDF；没有 `fsync` 的结果不代表同步持久化吞吐。
本地文件路径没有 S3 的 materialize 下载开销，不能推断远端对象读取随客户端提取一起消失。
依据：临时接收端（scripts/bench-pdf-import/server.py）、
[实际 materialize 实现](../../src/quirebase/core/storage.py)。

## 质量检查与失败统计

MuPDF 是当前产品基线，不是所有 PDF 的内容真值。页数或 CropBox 不一致应形成诊断记录，
而非立即让整个实验退出。检查坐标误差、旋转、有效边界和实际渲染后再判定适配错误。
缩略图应检查尺寸与内容；有效的 PNG 头及 128px 宽度只能证明基本产物可读。
依据：[现有 PDF 函数](../../src/quirebase/documents/pdf.py)、
旧检查中的断言（scripts/bench-pdf-import/run.py）。

全文建议按页比较：统一 NFKC/换行等明确约定，记录空页差异、替换字符、字符量和双向内容
覆盖率；阅读顺序与内容覆盖分开观察。长文不宜直接用可能具有高复杂度的全文序列对齐。
归一化、字符 n-gram 或词袋覆盖只能筛选异常，不是搜索语义正确率；对覆盖缺口最大的匿名
样本再做本地人工核对。JS `text.length` 是 UTF-16 单元数，Python `len` 是码点数，不能直接
把两者差值解释为文字丢失；统一在 Python 解析 sidecar 后计数，并保留 UTF-8 字节量。
依据：两端现有计数方式（scripts/bench-pdf-import/client.ts）、
[基线文本提取](../../src/quirebase/documents/pdf.py)。

按每个文件、每个阶段记录成功、加密/格式不支持、解析失败、渲染失败、超时和资源中止。
同时报告全量尝试和双方成功交集；不能丢弃慢文件/失败文件后把较低耗时当成更好的完成吞吐。
旧 `Promise.all` 中任一任务失败会提前拒绝，而其他 Worker 可能继续工作；旧标准输出读取
没有截止时间。需要逐项收敛结果，并确认本轮工作已经停止再开始下一方案。
仅让等待超时不等于解析停止；安装版本的 `RemoteExecutor.destroy()` 明确执行
`worker.terminate()`，超时恢复可以以销毁并重建受影响引擎为界。后端进程池也需要相应的
停止、等待和重建处理，不能依赖取消一个已运行的 Future。
依据：client.ts（scripts/bench-pdf-import/client.ts）、
run.py（scripts/bench-pdf-import/run.py）、
[安装版本 Worker 实现](../../frontend/node_modules/@embedpdf/engines/dist/lib/pdfium/web/worker-engine.js)。

## 可以支撑的决策

本轮能量化这批真实资料在当前机器上的完成率、吞吐、CPU 转移、内存上限和额外传输量，
并找出需要保留后端回退的异常类别。它可以支持“保留后端默认”“浏览器可选分担”或“某类
文件优先浏览器”的资源决策，也可以揭示先优化批处理、数据复制或并行度的价值。

它仍不能单独证明纯前端识别准确率、原生批注导入/导出完整性、移动设备表现、真实 WAN/S3
收益或 DBOS 恢复正确性。标识符使用同一个后端规则时，测得两方案结果相同不构成前端识别
算法已经等价的证据。单个使用者的真实收藏也不等于总体论文分布。
恢复和业务所有权仍受 [ADR 0009](../adr/0009-durable-import-and-object-maintenance.md) 约束，
本实验不能以解析速度替代这些契约。

## 空文本页乱码的源码核对

针对匿名 `doc-066` 空文本尾页观察到的非确定性短字符串和孤立 surrogate，核对了 API、
安装版本调用链，并以安装的 WASM 做了局部动态验证。页索引 15/16/17 的字符数均为 0，
`GetText` 返回 0，且不改变预先填入的 16 字节哨兵缓冲；与 MuPDF 的空文本页一致。
诊断只读取自己申请的缓冲，没有扫描未分配区域。
依据：局部诊断（scripts/bench-pdf-import/probe_empty.ts）、
原始哨兵记录（2026-10-28-real-pdf-import-benchmark-results.json）。

PDFium 的 `FPDFText_CountChars` 返回字符数，错误为 -1；`FPDFText_GetText` 返回实际写入数，
包含终止符。官方实现先检查可用字符数，空页从起始位置 0 读取时直接返回 0，并不写目标缓冲；
后续“请求数为 0 时写入 NUL”的分支只有在仍有可用字符时才到达。EmbedPDF 的 PDFium fork
当前源码有相同顺序。
依据：[官方 API](https://pdfium.googlesource.com/pdfium/+/refs/heads/main/public/fpdf_text.h#376)、
[官方实现](https://pdfium.googlesource.com/pdfium/+/refs/heads/main/fpdfsdk/fpdf_text.cpp#345)、
[EmbedPDF fork 实现](https://github.com/embedpdf/pdfium/blob/main/fpdfsdk/fpdf_text.cpp#L314)。

安装的 EmbedPDF 2.15.1 `extractText` 在字符数为 0 时仍申请 2 字节、调用 `GetText`，忽略返回值，
再无长度上限地调用 `UTF16ToString`。其 `MemoryManager.malloc` 没有清零；安装的 Emscripten
`UTF16ToString` 在未传上限时扫描到第一个 NUL。因此这条路径可以读取重用缓冲甚至已申请区域
之外的 WASM 堆内容，符合运行器观察到的乱码随 Worker/分配历史变化的特征。
依据：本地
[`extractText` 与 MemoryManager](../../frontend/node_modules/@embedpdf/engines/dist/direct-engine-C8xTbxym.js)、
[`UTF16ToString` 运行时](../../frontend/node_modules/@embedpdf/pdfium/dist/index.browser.js)。

迁移验收应包含空文本页：无效 text-page 或负字符数报错，零字符直接返回空字符串，正字符数
读取时检查返回值并限制解码长度，且在所有分支释放资源。此问题应保留原始观测，再对修复单独
复测；不能默默删除 surrogate 后宣布质量一致，也不能把绑定层的这条可修复路径泛化为整个
PDFium 引擎无法处理该 PDF。
