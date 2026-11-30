# PyMuPDF4LLM 对 Quirebase 的适用性

日期：2026-08-25
结论状态：建议做受控原型，不建议直接替换生产提取链路
测试版本：PyMuPDF4LLM 1.28.2 / PyMuPDF 1.28.2
仓库基线：`9d3c17b`

2026-10-27 清理复核：保留原版本的论文实验；当前已使用 PyMuPDF 2.0，未安装 PyMuPDF4LLM。
下文速度、公式和依赖结论只针对原测试版本，升级后需重新验证。

## 结论摘要

PyMuPDF4LLM **适合成为可选的、异步的结构化提取器**，尤其可为未来 RAG、MCP 和研究代理提供按页 Markdown、阅读顺序、标题/页眉页脚/图注分类及布局边界框。它**不适合直接覆盖现有 `FileRevision.full_text`，也尚不能作为可靠的“论文整图提取器”**。

主要理由如下：

1. Quirebase 当前约 0.50 秒完成样本文档的全文和页几何检查；PyMuPDF4LLM legacy 模式需 26.74 秒。默认 layout 模式在含大量矢量图元的测试论文上需 222.25 秒；打开默认 OCR 后数分钟仍未完成，必须人工中断。
2. layout 模式在简单图页上能把图片和图注识别成独立语义区域；但测试论文的 Fig. 2 是“位图面板 + 矢量标注 + 文本”的复合图，该页触发严重性能问题。legacy 模式虽能完成，却把一张六面板论文图拆成 15 张图片片段。
3. Markdown 确实比当前纯文本保留更多结构，例如标题、链接、上标和较合理的文本流；但 Markdown/HTML 标记和图片路径不应混入面向 Library Search、DOI 扫描和标签推荐的 `full_text`。
4. 当前版本**不支持公式转写或 LaTeX 公式提取**。这不能满足 ADR-0004 中“preserving LaTeX mathematical formulas”的预期；该 ADR 现为 accepted，但候选提取能力仍需单独验证。
5. 许可证与 Quirebase 的 `AGPL-3.0-only` 相容，但依赖和部署成本显著增加：1.28.2 精确依赖同版本 `pymupdf` 与 `pymupdf-layout`，后者再引入 NumPy、ONNX Runtime、NetworkX 和 PyYAML，且发布平台比当前 PyMuPDF 更窄。

推荐把工作拆成两条独立能力：

- **结构化全文**：保留现有快速 `full_text` 作为可靠基线，新增按 File Revision、提取器版本和参数寻址的结构化派生物；原型验证通过后，再决定是否用规范化 plain text 改善 `full_text`。
- **论文图片**：区分“PDF 内嵌位图”与“带面板、矢量标签和图注的语义 Figure”。前者直接用已有 PyMuPDF 即可；后者应以完整区域栅格化和图注关联为目标，不能把 `write_images=True` 的文件数当作 Figure 数。

## 当前仓库约束（2026-10-27 复核）

全文与页几何仍位于 `FileRevision`，由 [Documents PDF 实现](../../src/quirebase/documents/pdf.py)
提取，使用纯文本和分页分隔；[Documents workflows](../../src/quirebase/documents/workflows.py)
拥有持久处理。Library 选择 PDF 标识符并编排导入，推荐引擎为 Excerpo。
旧稿的 Pipeline/Job 所有权已失效。

[ADR 0004](../adr/0004-research-intelligence-mcp-and-agent.md) 已接受 MCP 适配器，
结构化提取仍是候选方向。后续原型由 Documents 拥有 File Revision 派生内容与恢复语义，
不能绕开[模块规则](../architecture/modules.md)。图片是 File Revision 的派生物，
不应自动作为用户上传的 Attachment。

## 官方能力边界

截至 2026-08-25，PyPI 最新版为 [1.28.2，发布于 2026-08-06](https://pypi.org/project/pymupdf4llm/1.28.2/)，支持 Python 3.10 及以上。官方 1.28.2 源码与说明见[版本标签](https://github.com/pymupdf/pymupdf4llm/tree/1.28.2)。

官方 API 提供三种主要输出：

- `to_text()`：官方定位为搜索索引和简单 NLP 的 plain text；
- `to_markdown()`：可生成标题、行内格式、列表、GFM 表格、图片引用，并可用 `page_chunks=True` 返回逐页文本及 `page_boxes`；
- `to_json()`：返回布局元素、边界框、字体元数据和文本，适合自定义派生格式。

以上能力和参数以[官方 API 文档](https://pymupdf.readthedocs.io/en/latest/pymupdf4llm/api.html)为准。layout 模式默认启用，`page_boxes` 可区分 `text`、`picture`、`table`、`caption`、`section-header`、`formula` 等类别。注意：“能分类为 `formula`”不代表能识别公式内容。

### 阅读顺序和结构

官方将 layout analysis 定位为多栏阅读顺序重建、表格检测及页眉页脚识别；`page_chunks=True` 可提供逐页元数据和布局边界框。旧版 maintainer 说明也解释了其相对 `get_text("blocks")` 的价值：PDF 源对象顺序可能不符合语义顺序，PyMuPDF4LLM 会从更细粒度重新合成文本流，但代价是明显更慢。见[官方仓库讨论 #200](https://github.com/pymupdf/pymupdf4llm/discussions/200)。

这类能力与未来 RAG/代理上下文匹配，但不能仅凭字符数证明“更精准”；仍需基于人工标注的阅读顺序、段落、标题、表格和漏字测试集评估。

### 图片

`write_images=True` 会把被识别为图片或矢量图形的**页面区域**栅格化到指定目录，并在 Markdown 中写引用；`embed_images=True` 可内嵌 Base64，但官方警告会显著放大输出。`force_text=True` 可保留图片区域上覆盖的文字。详细行为和 DPI、格式、最小图片尺寸参数见[官方 API](https://pymupdf.readthedocs.io/en/latest/pymupdf4llm/api.html)。

这里的“image”不是学术出版语义中的“Figure”。PDF 可能把一张 Figure 存为多张位图、矢量路径、文字和遮罩；反之，一个 `picture` 区域也可能包含多种底层对象。若只需要底层内嵌位图，现有 PyMuPDF 已支持 `Page.get_images()` 与 `Document.extract_image()`，官方示例见[PyMuPDF 文档的图片提取章节](https://pymupdf.readthedocs.io/en/latest/recipes-images.html)。

### OCR

官方说明 layout 模式会在无可选文字、乱码、疑似图像文字等情况下选择性 OCR；也可禁用、强制或注入自定义 OCR 函数。若没有可用 OCR 引擎，自动模式会警告并禁用，强制模式会报错。OCR 结果会与原生文字合并，Markdown 中**不标识其来源**。见[官方 OCR 文档](https://pymupdf.readthedocs.io/en/latest/pymupdf4llm/#ocr)。

这意味着 Quirebase 若启用 OCR，必须自己记录引擎、语言、DPI、版本和哪些页使用 OCR，否则同一 File Revision 的派生结果不可复现，也无法解释字符质量差异。

### 公式

PyMuPDF4LLM 1.28.2 不能兑现 ADR-0004 的 LaTeX 公式预期。维护者在 2026-05-06 明确答复：当前“不以任何方式支持公式提取”；layout 检测到公式边界框时会把公式作为图片，否则按普通文字处理。见[官方仓库讨论 #390](https://github.com/pymupdf/pymupdf4llm/discussions/390)。

因此，不应把“formula box class”写成“公式识别”，也不应以该依赖作为公式到 LaTeX 的实现依据。

## 指定论文实测

### 方法和环境

测试文件：`/Volumes/ssd1/Downloads/Martin_2025_Flyinginairducts.pdf`

- SHA-256：`245832cb7b06a7d2da97158293150ec76236eab64ace52641e7324128658b929`
- 文件大小：10,715,237 bytes
- 标题：*Flying in air ducts*
- DOI：`10.1038/s44182-025-00032-5`
- 15 页，29 个书签目录项
- Darwin 25.6.0 arm64，Python 3.14.5
- 测试时通过临时 `uv run --with pymupdf4llm==1.28.2` 环境运行，未修改项目依赖或业务代码
- 为避免 OCR 引擎差异干扰数字版 PDF 的版面比较，主测试禁用 OCR

该 PDF 有 45 个内嵌图片引用和 90,695 条矢量绘图路径。绘图路径高度集中在 PDF 第 3 页（28,912 条）和第 8 页（59,978 条），非常适合暴露科学图表页面的最坏情况。

### 结果

| 路径 | 结果 | 耗时 | 输出特征 |
| --- | --- | ---: | --- |
| 当前 `inspect_pdf` | 成功 | 0.497 秒 | 78,211 字符、1,349 行、15 页几何 |
| PyMuPDF4LLM layout，全篇，禁用 OCR、写图片 | 成功 | 222.251 秒 | 85,588 字符、779 行、31 个标题、39 张 PNG |
| PyMuPDF4LLM layout，全篇，默认 OCR | 未完成，人工中断 | > 数分钟 | 原生文本 PDF 的多页图片区域仍触发 Tesseract |
| PyMuPDF4LLM layout，PDF 第 2 页 | 成功 | 0.32 秒 | 识别 1 个 `picture`、1 个 `caption`，并识别 section/header/footer |
| PyMuPDF4LLM layout，PDF 第 3 页 | 未在可接受时间内完成 | > 60 秒后中断 | 该页含 28,912 条矢量路径 |
| PyMuPDF 直接导出唯一 xref 图片 | 成功 | 0.724 秒 | 45 张唯一图片、1,370,510 bytes |
| PyMuPDF4LLM `to_json()`，PDF 第 3 页、禁用 OCR | 成功 | 158.858 秒（冷启动） | 7 个 picture box + 1 个 caption box；picture `image` 为 null |
| PyMuPDF4LLM legacy，`graphics_limit=5000` | 成功 | 26.74 秒 | 80,755 字符、15 页；仅 2 个 Markdown 标题、无表格 |
| legacy + `write_images=True` | 成功 | 29.11 秒 | 39 张 PNG、2,901,858 bytes、39 个图片引用 |

这些数字是单机、单文件观察值，不是跨平台性能承诺；但“当前链路约半秒、候选链路数十秒至数分钟”的数量级差异足以否定无保护的直接替换。layout 全篇结果约为当前路径的 447 倍耗时。

### 文本质量观察

首页人工抽查显示，legacy Markdown 相比当前纯文本增加了：

- `# Flying in air ducts` 标题层级；
- Crossmark 超链接；
- 作者机构编号和参考文献号的 `<sup>` 上标；
- 部分连字规范化，例如 `Rufﬁer` / `airﬂow` 变成 `Ruffier` / `airflow`。

另一方面，它也加入 Markdown、HTML 和更多空行，仍保留 `force/ torque` 一类由原排版产生的断行，且全篇仅识别出 2 个 Markdown 标题。它对 LLM 的结构价值高于当前纯文本，但不能据此宣称全文逐字或章节识别更准确，也不宜直接灌入现有搜索字段。

### 图片质量观察

PDF 第 2 页的 Fig. 1 在 layout 模式下被识别为一个 `picture` 和一个相邻 `caption`，说明该模式对简单复合图有实际价值。全篇 layout 输出 39 张 PNG、共 2,942,830 bytes；其中既有完整的 Fig. 1 / Fig. 5，也混有 24×21 logo 和低矮碎片。

作为基线，直接用现有 PyMuPDF 遍历 `get_images(full=True)` 并按唯一 xref 调用 `extract_image()` 只需 0.724 秒，得到 45 张唯一图片、共 1,370,510 bytes。`page.get_text("dict")` 的 image block 数依次为 `[1, 1, 18, 1, 0, 21, 1, 2, 0, 0, 0, 2, 1, 0, 0]`；其中 13 张唯一图片宽高都小于 50 px，说明底层图片枚举同样包含大量非 Figure 小对象。PyMuPDF4LLM 的价值在语义 box/caption 和重新栅格化，不在基础图片字节导出的速度。

PDF 第 3 页视觉上只有一张六面板 **Fig. 2**，包含 A–F 面板、照片、热图、箭头、坐标轴和图注。layout 模式在该页发生严重性能问题，并把 Fig. 2 拆成 7 个面板/色条图片；legacy 模式更碎，输出 15 张片段。全篇 39 个输出图片文件不能对应论文中的 Figure 数量。

对 PDF 第 3 页，`to_json(pages=[2], use_ocr=False)` 返回 7 个 picture box 和 1 个 caption box；由于未启用写图，picture 的 `image` 字段为 null。picture、caption 和 bbox 信息表明项目层可以尝试“caption 邻接 + 区域 union + 页面栅格化”来恢复完整 Figure，但 158.86 秒的复杂单页冷启动耗时说明它只能先作为离线候选生成器，且必须有硬超时和 fallback。

因此：

- `write_images` 可用于生成 RAG Markdown 的局部视觉引用；
- 它不应直接实现“提取论文图片”这一面向用户的能力，除非产品明确允许碎片图；
- 语义 Figure 应保存完整页面区域、页码、边界框、图注关联和提取器版本；复合图必须以区域栅格化保留矢量标注与布局。

## 依赖、许可证和部署影响

[PyPI 1.28.2 元数据](https://pypi.org/pypi/pymupdf4llm/1.28.2/json)声明精确依赖：

- `pymupdf==1.28.2`
- `pymupdf_layout==1.28.2`
- `tabulate`
- `psutil`

[PyMuPDF Layout 1.28.2 元数据](https://pypi.org/pypi/pymupdf-layout/1.28.2/json)又依赖 `numpy`、`onnxruntime`、`networkx` 和 `pyyaml`。本次临时安装共增加 12 个包，下载阶段显示 `pymupdf-layout` 约 40.9 MiB、ONNX Runtime 约 20.4 MiB。当前 Quirebase 已锁定 PyMuPDF 1.28.2，因此此刻没有版本冲突；但 PyMuPDF4LLM 的精确等版本要求会把两者升级节奏绑定在一起。

1.28.2 的 `pymupdf-layout` 在 PyPI 发布 macOS x86_64/arm64、manylinux x86_64/aarch64 和 Windows amd64 wheel；未见 musllinux wheel。把它设为核心必装依赖会缩小当前 PyMuPDF 所支持的部署面，优先考虑可选 extra 或独立 worker 镜像。

2026-08-25 用 [OSV API](https://google.github.io/osv.dev/api/) 查询 `pymupdf4llm==1.28.2`、`pymupdf-layout==1.28.2` 和 `pymupdf==1.28.2` 均返回空漏洞集合。该结果只表示 OSV 当日没有匹配的已知通告，不代表依赖无漏洞，也不能替代持续审计。

PyMuPDF4LLM 和 PyMuPDF Layout 都是 AGPL-3.0 或 Artifex 商业许可证双许可；[上游 LICENSE](https://github.com/pymupdf/pymupdf4llm/blob/1.28.2/LICENSE)与[PyPI 许可证声明](https://pypi.org/project/pymupdf4llm/1.28.2/)一致。Quirebase 自身是 `AGPL-3.0-only`，开源许可方向兼容；若未来提供闭源发行或托管形态，仍应单独做法律评审。

## 建议的集成路线

### 阶段 0：不要改变现有 ready 语义

保留 `pdf.inspect` 和当前 PyMuPDF `full_text`。结构化提取失败或超时不应阻止 File Revision 从 pending 进入 ready，否则一个复杂科学图页会拖垮上传、Library Search、DOI 扫描和标签推荐。

### 阶段 1：做可丢弃原型

增加不写数据库的原型/契约测试，至少覆盖：

- 本报告指定的 Martin 论文；
- `tests/oa_corpus.json` 的现有开放获取 PDF；
- 单栏、双栏、真实表格、扫描页、含公式、纯矢量图和复合 Figure 的小型固定语料。

每个样本人工标注：正文阅读顺序、标题集合、表格单元格、Figure 数和边界、图注、应保留文本及可接受耗时。字符数只能用于发现异常，不能作为准确率代理。

原型必须在**子进程**中运行并有硬超时、内存上限和 PyMuPDF fallback。本次实测中 native layout 调用不能被 Python 定时信号及时打断，单靠 Job lease 或协作式取消不足以保护 worker。

### 阶段 2：存结构化派生物，不覆盖 `full_text`

若原型达标，建议为 File Revision 保存可重建的派生 manifest：

- `source_sha256`
- `extractor = pymupdf4llm`
- 提取器、PyMuPDF Layout、OCR 引擎版本
- 完整参数与语言
- 每页状态：layout / legacy fallback / PyMuPDF fallback / OCR
- Markdown 或 JSON 对象键、内容哈希
- 图片区域对象键、页码、bbox、caption bbox/文本

派生大对象和图片应进入内容寻址的对象存储，不应把 Base64 塞进数据库文本。若提取器升级，生成新派生版本；不要静默覆盖导致搜索和代理结果不可解释。

### 阶段 3：再评估 `full_text`

只有当语料测试证明 plain text 在阅读顺序、漏字和搜索相关性上稳定优于当前路径时，才考虑更新 `FileRevision.full_text`：

- 使用 `to_text()` 或从结构化页块规范化出的 plain text，而不是 Markdown；
- 去除图片路径、HTML、重复页眉页脚及调试分隔符；
- 保持 `\f` 页边界，避免破坏现有逐页诊断能力；
- 更新 Library Search 派生索引，并验证 DOI 与 Tag Recommendation 无回归；
- 任一页超时或失败时，回退当前 `page.get_text("text")`，并记录页级 provenance。

### 阶段 4：独立定义 Figure 提取产品契约

先确定用户要的是哪一种：

1. **原始内嵌位图**：直接用 PyMuPDF，按 xref 去重并保留原格式；无需 PyMuPDF4LLM。
2. **完整论文 Figure**：以 `picture`/`caption` 布局候选为起点，但按联合 bbox 从页面栅格化；对多面板、矢量图和跨栏图做专门 golden tests。
3. **Figure 面板**：只有产品明确需要 A/B/C 子图时才拆分，并把面板与父 Figure、图注关联。

PyMuPDF4LLM 可以贡献候选 bbox 和 caption 分类，但目前不能单独承担完整 Figure 的质量保证。

## 最终判断

| 用途 | 适用性 | 建议 |
| --- | --- | --- |
| 直接替换当前 `full_text` | 低 | 不采用；性能、标记污染和降级语义均未解决 |
| 生成 LLM/RAG Markdown | 中高 | 受控原型；异步派生、版本化、页级 fallback |
| 改善纯文本阅读顺序 | 中 | 用 `to_text`/规范化页块做语料评估后再决定 |
| 提取底层内嵌图片 | 低增益 | 继续用现有 PyMuPDF |
| 提取完整语义 Figure | 中低 | 可提供 bbox 候选，但需自建区域合并、图注关联和质量门槛 |
| 公式转 LaTeX | 不适用 | 上游当前明确不支持，另选能力或延后 |
| 扫描 PDF OCR | 中 | 可选能力；必须记录 OCR provenance 和提供运维依赖 |

综合建议：**接受 PyMuPDF4LLM 进入原型阶段，拒绝直接进入核心 PDF inspection 路径。** 先把 ADR-0004 的公式能力描述改为真实边界，并为“结构化全文”和“语义 Figure”分别定义质量契约；完成多文档基准、子进程隔离和页级回退后，再决定是否增加可选依赖。
