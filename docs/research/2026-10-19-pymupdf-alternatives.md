# PyMuPDF 替代方案与 AGPL 依赖边界

日期：2026-10-19

2026-10-27 清理复核：保留页面框、旋转与批注外观的实验，尚未实施替换。
当前已使用 PyMuPDF 2.0、Commonmeta 0.312 和 Excerpo；下文版本、分支需求及 DOI 扫描描述属于原实验基线。
现行 PDF 身份提取和处理契约见[对象生命周期](../architecture/object-lifecycle.md)。
范围：Quirebase 当前 PDF 能力的替代选型；官方文档、发布元数据、源码和许可证核查。本文不修改项目许可证、业务实现或依赖。

## 结论

建议优先验证 **pypdfium2 负责全文和渲染，pypdf 负责有效页面框解析及标准 PDF 批注导出**。这条组合能够把 PDF 核心实现从 PyMuPDF/MuPDF 的 AGPL/commercial 双重许可，迁到 Python 包的 Apache/BSD 许可与 PDFium 的 BSD 风格许可。pikepdf 是值得同时比较的批注对象编辑后端，尤其项目已有它的传递依赖，但它采用 MPL-2.0，且同样需要自己补齐批注外观。许可与能力来源见下文，最终建议是工程判断，不是上游提供的等价替换承诺。

替换的主要工作量在 **并发执行、坐标转换、批注外观与字体**，不在全文提取 API 名称。PDFium 不允许同进程多线程并发调用；pypdf 能写标准批注字典，但不能据此推定导出的视觉效果与当前 PyMuPDF 一致。[PDFium 线程约束](https://pypdfium2.readthedocs.io/en/stable/python_api.html#incompatibility-with-threading)、[pypdf 批注模型](https://pypdf.readthedocs.io/en/stable/modules/annotations.html)、[批注写入源码](https://pypdf.readthedocs.io/en/stable/_modules/pypdf/_writer.html#PdfWriter.add_annotation)

**加入 `codex/pdf-import-annotations` 的导入需求后，组合方向仍成立，但 pypdf/pikepdf 应承担统一的原生批注对象读写与剥离，PDFium 还需承担 FreeText 实际外观检查。** 本次已验证四种旋转下的基本剥离，以及 FreeText 外观中字体、字号和颜色的读取。pikepdf 因已有传递依赖及对象/流处理能力，值得与 pypdf 并列原型；尚不能据这些局部结果宣称完整替换。详见下文“增加 PDF 批注导入需求后的评估”。

**移除 PyMuPDF 不等于项目已摆脱 AGPL，也不等于重许可。** Quirebase 自身当前声明 AGPL-3.0-only，默认依赖链还包含 YAKE；YAKE 0.7.3 官方发布标签的 LICENSE 明确为 AGPL-3.0-or-later，并提供商业授权路径。不能只按 PyPI classifier 或扫描工具归类判断。[YAKE v0.7.3 LICENSE](https://raw.githubusercontent.com/INESCTEC/yake/v0.7.3/LICENSE)

## 仓库能力与约束

生产实现集中于 [`src/quirebase/documents/pdf.py`](../../src/quirebase/documents/pdf.py)，另有 [`cli.py`](../../src/quirebase/cli.py) 的 `doctor` 依赖检查。当前锁定 PyMuPDF 1.28.2，约束为 `>=1.28,<1.29`，Python 下限为 3.12。这里不是只替换一个文本提取器：

| 当前操作 | 必须保留的行为 | 候选承担者 |
| --- | --- | --- |
| `validate_pdf_container` | 能打开、有页面、拒绝需要密码的 PDF；错误映射一致 | PDFium，明确验证密码和空文档行为 |
| `inspect_pdf` | 页数、纯文本、NUL 清理、`\n\f\n` 分页分隔、未旋转的原始有效 CropBox | PDFium 文本 + pypdf 页面框 |
| `extract_doi` | subject/keywords 元数据，最多前 8 页文本，沿用 DOI 正则与优先顺序 | PDFium 或 pypdf 元数据，PDFium 文本 |
| `create_thumbnail` | 第一页按显示方向生成约 128px 宽 PNG | PDFium + Pillow |
| `export_annotations` | 保留源 PDF 及原有批注，在新文件中导出数据库批注和样式 | pypdf 或 pikepdf，补齐外观流 |

当前共有十种业务批注：`highlight`、`underline`、`strikeout`、`note`、`free_text`、`ink`、`rectangle`、`ellipse`、`line`、`arrow`。还包括多段高亮、透明度、虚线/线宽、箭头端点、自由文本字体/字号/对齐、作者和带时区的日期。批注持久化坐标是 **CropBox 内部、左下角为原点、未旋转** 的 PDF user space；写标准 PDF 字典时需加回 CropBox 原点，不能沿用 PyMuPDF 的左上角坐标转换。现有契约与回归用例见 [`test_pdf_service.py`](../../tests/test_pdf_service.py)。

[`documents/workflows.py`](../../src/quirebase/documents/workflows.py) 和 [`documents/revisions.py`](../../src/quirebase/documents/revisions.py) 通过 `asyncio.to_thread()` 执行 PDF 操作；这不能直接满足 PDFium 的线程约束。Documents 继续拥有 PDF inspection、Annotation、PDF Thumbnail 和 Annotation Export Artifact，Object Store 的 scoped materialization 应覆盖工作进程实际读取文件的整个生命周期；这不需要新增业务 Module 或改变持久化模型。[领域术语](../../GLOSSARY.md)、[模块所有权和对象存储边界](../architecture/modules.md)

前端已经使用 `@embedpdf/svelte-pdf-viewer` / `@embedpdf/pdfium` 2.15.0，项目已有 MIT + PDFium notices 的分发实践；这不代表浏览器和 Python wheel 中的 PDFium 构建相同。[前端依赖](../../frontend/package.json)、[THIRD_PARTY](../../THIRD_PARTY.md)

`uv.lock` 中已有 `quirebase → inquiro → commonmeta-py 0.309 → pikepdf 10.17.0`，Pillow 也已存在。若选择 pikepdf 作为直接实现，仍应显式声明直接依赖，不依靠传递依赖偶然存在。根项目、Inquiro、Rubrica 的 `pyproject.toml` 均声明 `AGPL-3.0-only`；默认路径另有 `quirebase → rubrica → yake 0.7.3`。[锁文件](../../uv.lock)、[Inquiro](../../packages/inquiro/pyproject.toml)、[现 Excerpo](../../packages/excerpo/pyproject.toml)

当前 [ADR-0004](../adr/0004-research-intelligence-mcp-and-agent.md) 状态为 **accepted**，其 Candidate Direction 仍列有 PyMuPDF4LLM 和 PyMuPDF fallback。若采纳降低 AGPL 依赖的方向，需同步重新评估这一技术选型；不能在后续结构化提取中再引回同一依赖。本文只记录这项冲突，没有修改已接受的 ADR。

## 候选比较

| 候选 | 官方许可 | 适合承担的能力 | 对本项目的限制与定位 |
| --- | --- | --- | --- |
| **pypdfium2 / PDFium** | 包装层 Apache-2.0 OR BSD-3-Clause；PDFium BSD 风格，另有二进制内第三方许可 | 全文、字符边框、页尺寸与旋转、页面/区域栅格化 | 首选读取与渲染引擎；要处理全进程线程互斥和句柄生命周期；不能当作完整批注导出库 |
| **pypdf** | BSD-3-Clause | PDF 对象读写、标准批注、元数据、页对象 | 首选宽松许可写入层；没有页面渲染；部分批注只有低层字典路径 |
| **pikepdf / qpdf** | pikepdf MPL-2.0；qpdf Apache-2.0 | PDF 对象、批注字典、流、修复、保存 | 批注写入层备选；不实现全文提取和页面渲染；自己生成外观流的工作仍然存在 |
| **pdfminer.six** | MIT | 文本、字体、位置、布局分析 | 需要更细布局时再考虑；不能单独覆盖渲染和批注写回 |
| **pdfplumber** | MIT，依赖 pdfminer.six；当前渲染依赖 pypdfium2 | 字符、线、矩形、单词/表格与可视化调试 | 适合以后表格或布局能力；当前替换若只需全文/渲染，会增加一层封装与依赖 |
| **Apache PDFBox** | Apache-2.0；可选图像插件另核对 | 文本、页面渲染、结构编辑、标准批注及外观生成 | 接受 Java 运行时和一小段 Java 适配代码时的备选；本次未实测 |

许可与能力依据：[pypdfium2 官方说明](https://pypdfium2.readthedocs.io/en/stable/readme.html#licensing)、[PDFium LICENSE](https://pdfium.googlesource.com/pdfium/+/refs/heads/main/LICENSE)、[pypdf LICENSE](https://raw.githubusercontent.com/py-pdf/pypdf/6.21.1/LICENSE)、[pikepdf 功能边界](https://pikepdf.readthedocs.io/en/latest/)、[pikepdf LICENSE](https://raw.githubusercontent.com/pikepdf/pikepdf/main/LICENSE.txt)、[qpdf LICENSE](https://qpdf.readthedocs.io/en/stable/license.html)、[pdfminer.six 功能](https://pdfminersix.readthedocs.io/en/latest/)、[pdfminer.six LICENSE](https://raw.githubusercontent.com/pdfminer/pdfminer.six/20260107/LICENSE)、[pdfplumber 功能](https://github.com/jsvine/pdfplumber)、[pdfplumber LICENSE](https://raw.githubusercontent.com/jsvine/pdfplumber/v0.11.10/LICENSE.txt)、[pdfplumber 0.11.10 依赖](https://raw.githubusercontent.com/jsvine/pdfplumber/v0.11.10/requirements.txt)。

## pypdfium2：读取与渲染首选，但需要执行边界

能力能够覆盖当前基础操作：`PdfDocument` 接受路径、bytes 或流；`get_text_bounded()` 提取全文/区域文本；`get_charbox()` 给字符几何；`render(scale=..., rotation=..., crop=...)` 输出位图，可经 Pillow 编码 PNG。区域渲染参数是四边裁切量，并非 PyMuPDF 的 clip 矩形；裁切发生在旋转后的位图空间。[文档 API](https://pypdfium2.readthedocs.io/en/stable/python_api.html)、[渲染实现](https://pypdfium2.readthedocs.io/en/stable/_modules/pypdfium2/_helpers/page.html#PdfPage.render)

落地需要保留以下约束：

- **并发：** 不同文档也不能在多个线程同时调用 PDFium。`asyncio.to_thread()` 不提供串行保证。建议使用独立 PDF 工作进程池；若先用互斥锁，则必须是覆盖进程内所有 PDFium 入口的共享锁，而不是每文档锁。后者会把本进程 PDF 调用串行化，需要评估吞吐量。[线程约束](https://pypdfium2.readthedocs.io/en/stable/python_api.html#incompatibility-with-threading)
- **资源：** document/page/textpage/bitmap 存在原生生命周期。显式关闭，且不能在父句柄关闭后使用子对象；跨进程传路径、bytes 和普通结果数据，工作进程自己打开文档。这是根据上游句柄规则得出的实现建议。[内存管理](https://pypdfium2.readthedocs.io/en/stable/python_api.html#memory-management)
- **文本：** `get_text_range()` 限于 UCS-2，且文本位置不总与原始字符索引一一对应；全文优先 `get_text_bounded()`。不能用返回字符串下标直接配字符几何。PDFium 不自带词、行、段落布局分析。[文本实现](https://pypdfium2.readthedocs.io/en/stable/_modules/pypdfium2/_helpers/textpage.html)、[布局说明](https://pypdfium2.readthedocs.io/en/stable/python_api.html#pypdfium2.PdfTextPage)
- **页面几何：** `get_*box()` 除 `get_bbox()` 外，不继承页面树父节点中的 box；`get_bbox()` 返回 MediaBox 与 CropBox 的交集。有效 CropBox 解析、非零原点、旋转与 `/UserUnit` 应列入验证，而不能直接把 API 返回值替换已有持久化几何。[页几何实现](https://pypdfium2.readthedocs.io/en/stable/_modules/pypdfium2/_helpers/page.html)

PDFium 原生批注 API 仍标为 experimental。官方可创建类型包含 highlight/underline/strikeout/squiggly/text/freetext/ink/square/circle，但列表不含 line；识别出某个 subtype 常量，不代表能够创建该类型。因此 **pypdfium2 单包不能作为当前 line/arrow 导出的完整方案**。[PDFium fpdf_annot.h](https://pdfium.googlesource.com/pdfium/+/refs/heads/main/public/fpdf_annot.h)

发布时应携带所选 wheel 内 PDFium 及其第三方许可证，更新 THIRD_PARTY/容器 notices；不要只记录包装层 SPDX。官方默认构建与 V8/XFA 构建也不同，本项目无需求时优先普通 wheel。[二进制许可要求](https://pypdfium2.readthedocs.io/en/stable/readme.html#licensing)、[构建选项](https://raw.githubusercontent.com/pypdfium2-team/pypdfium2/5.14.0/README.md)

## pypdf：标准批注类型覆盖与低层路径

pypdf 的批注都是 `DictionaryObject`，官方明确允许补充未封装功能。`PdfWriter.add_annotation()` 接受字典，将对象注册到页面 `/Annots` 并设置 `/P`；其实现没有通用外观生成步骤。[批注 API](https://pypdf.readthedocs.io/en/stable/modules/annotations.html)、[写入实现](https://pypdf.readthedocs.io/en/stable/_modules/pypdf/_writer.html#PdfWriter.add_annotation)

| 本项目类型 / 扩展类型 | pypdf 高层 API | 标准 PDF 写入路径 |
| --- | --- | --- |
| `highlight` | `Highlight` | `/Subtype /Highlight`，`/Rect`、`/QuadPoints` |
| `underline` | 无专用类 | 同类 markup 字典，`/Subtype /Underline`，`/QuadPoints` |
| `strikeout` | 无专用类 | `/Subtype /StrikeOut`，`/QuadPoints` |
| squiggly（当前不需要） | 无专用类 | `/Subtype /Squiggly`，`/QuadPoints` |
| `note` | `Text`，可配 `Popup` | `/Subtype /Text`、`/Contents`；图标可配 `/Name` |
| `free_text` | `FreeText` | `/Subtype /FreeText`、`/Contents`、`/DA`、`/DS`；还需核验字体和外观 |
| `ink` | 无专用类 | `/Subtype /Ink`、`/InkList`，每条笔画为一组交替 x/y 坐标 |
| `rectangle` | `Rectangle` | PDF 标准名 `/Square`，不要求长宽相等 |
| `ellipse` | `Ellipse` | PDF 标准名 `/Circle` |
| `line` | `Line` | `/Subtype /Line`、`/L` 端点、`/LE` 端点样式 |
| `arrow` | 基于 `Line` 补字典 | `/LE [/None /ClosedArrow]` 或 `/OpenArrow`；并非独立 `/Arrow` subtype |

高层构造与字段依据：[pypdf markup 源码](https://pypdf.readthedocs.io/en/stable/_modules/pypdf/annotations/_markup_annotations.html)；标准键与补全依据：[PDFium 的 QuadPoints/InkList 定义](https://pdfium.googlesource.com/pdfium/+/refs/heads/main/public/fpdf_annot.h)、[Adobe PDF 1.7，Table 8.33 Ink](https://opensource.adobe.com/dc-acrobat-sdk-docs/pdfstandards/pdfreference1.7old.pdf)、[ISO 32000-1:2008，12.5.6.7 与 Table 176 line ending](https://opensource.adobe.com/dc-acrobat-sdk-docs/pdfstandards/PDF32000_2008.pdf)。低层路径是标准格式与 pypdf 扩展机制的组合推导，需要项目原型验证，不属于上游对所有查看器效果的保证。

样式、作者和标识等可通过标准键补充，例如 `/C`、`/IC`、`/CA`、`/BS`、`/T`、`/NM`。坐标应先转换为标准 PDF user space，再写 `/Rect`、quad、端点及笔画；旋转/CropBox 下需要使用同一个转换器。[Adobe PDF 1.6 批注通用键与样式](https://opensource.adobe.com/dc-acrobat-sdk-docs/pdfstandards/pdfreference1.6.pdf)

**外观流是迁移验收门槛。** 仅写 `/Subtype`、几何和颜色，不等于已经生成 `/AP /N`。上游 FreeText 构造器写 `/DA`、`/DS`，并不等同于完整嵌入中文字体。实现应核验中文/多行自由文本、透明度、箭头、手写和线宽；需要时自己生成带字体资源的 Form XObject 外观，同时保留标准批注语义。将内容扁平化成页面图形会失去批注编辑能力，不应默认视为等价替换。这里是根据构造器和写入源码作出的工程判断。[FreeText 构造器](https://pypdf.readthedocs.io/en/stable/_modules/pypdf/annotations/_markup_annotations.html#FreeText)、[Adobe 的 annotation appearance 说明](https://opensource.adobe.com/dc-acrobat-sdk-docs/library/plugin/Plugins_3D_samples.html#setting-the-annotation-appearance)

## 其他候选的使用边界

**pikepdf/qpdf** 擅长结构编辑与修复，官方明确不渲染页面，pikepdf 也不实现文本提取。它可通过低层字典和 stream 写入标准批注，已有 Annotation wrapper 能读 appearance 等属性，但不能据此把它当成完整批注作者工具。[pikepdf 功能边界](https://pikepdf.readthedocs.io/en/latest/)、[文本边界](https://pikepdf.readthedocs.io/en/latest/topics/content_streams.html#extracting-text-from-pdfs)、[Annotation API](https://pikepdf.readthedocs.io/en/latest/api/models.html#pikepdf.Annotation)

MPL-2.0 是文件级 copyleft，与 AGPL 的网络交互条款不同；分发 pikepdf 时仍需保留许可并使受 MPL 覆盖的源码可得，修改其文件也须遵守 MPL。独立应用文件不会因使用它就自动变为 MPL。项目若追求全部宽松许可，优先 pypdf；若接受 MPL 且更看重 qpdf 对象编辑，则比较 pikepdf 方案。[pikepdf LICENSE 第 3 节](https://raw.githubusercontent.com/pikepdf/pikepdf/main/LICENSE.txt)、[Mozilla FAQ Q8–Q12、Q17](https://www.mozilla.org/en-US/MPL/2.0/FAQ/)

**pdfminer.six/pdfplumber** 可以在未来需要词行重建、字体属性、表格识别时补充。pdfplumber 0.11.10 自身已经依赖 pypdfium2，不能把它理解为一个独立渲染引擎。这两者当前不作为一次性替换的主方案。[pdfminer.six 官方说明](https://github.com/pdfminer/pdfminer.six)、[pdfplumber 依赖](https://raw.githubusercontent.com/jsvine/pdfplumber/v0.11.10/requirements.txt)

**Apache PDFBox** 值得在“不希望自行维护批注外观流”的前提下对照验证。它是 Apache-2.0 的 Java PDF 库，支持文本提取、渲染和编辑；3.x 有 FreeText、Ink、Underline、StrikeOut 等专用类，FreeText 源码提供 `constructAppearances()` 并调用外观生成器。Python 侧可通过自定义 Java CLI/工作进程接入；现成 CLI 的 extract/render 命令并不等于已实现 Quirebase 的批注导出。代价是 Java 部署、进程通信和另一套构建产物，本次没有测性能或验证十种批注等价性。可选 JBIG2/JPEG2000 图像组件需按实际选定的 artifact 另核对许可。[项目能力与许可](https://pdfbox.apache.org/)、[3.x 批注类型](https://pdfbox.apache.org/3.0/migration.html)、[FreeText 外观生成源码](https://raw.githubusercontent.com/apache/pdfbox/trunk/pdfbox/src/main/java/org/apache/pdfbox/pdmodel/interactive/annotation/PDAnnotationFreeText.java)、[可选依赖说明](https://pdfbox.apache.org/3.0/dependencies.html)

**不推荐的迁移方向：** Poppler/pdftoppm 或基于它的 Python 包装仍需处理 GPL；Ghostscript 官方开源路径仍为 AGPL/commercial。包装层是 MIT 不会替底层引擎改许可。把 MuPDF 改成命令行进程也不应被当作许可免责结论。[Poppler 官方维护者镜像 COPYING](https://raw.githubusercontent.com/tsdgeos/poppler_mirror/master/COPYING)、[Ghostscript 官方许可](https://ghostscript.readthedocs.io/en/gs10.05.0/LanguageBindings.html#licensing)

**备选：** 保留 PyMuPDF 并向 Artifex 询价，是功能迁移量最小的路线；授权范围、SaaS、分发与费用以书面合同为准。PDF.js 为 Apache-2.0，可作为 JavaScript 路线，但不是 Python 端这些调用的直接替换，而且项目已有前端 PDFium，不建议仅为此次迁移再换前端引擎。[PyMuPDF 许可](https://pymupdf.readthedocs.io/en/latest/about.html#license-and-copyright)、[Artifex 商业许可](https://artifex.com/licensing)、[PDF.js LICENSE](https://raw.githubusercontent.com/mozilla/pdf.js/master/LICENSE)

## 本地实测

使用仓库 [`tests/oa_corpus.json`](../../tests/oa_corpus.json) 中三份公开论文，共 34 页；通过现有下载脚本校验大小和 SHA-256。安装与原型均位于 `/private/tmp`，没有改 `pyproject.toml`、`uv.lock` 或业务代码。环境为 macOS arm64、Python 3.14.5；PyMuPDF 1.28.2、pypdfium2 5.14.0（PDFium 156.0.8076.0）、pypdf 6.21.1、Pillow 12.3.0。

### 全文与页面框

每次计时包含打开文档、全篇文字提取和页面框读取，不含导入、网络、PNG 编码和数据库。每库同一进程串行运行 3 次，取中位数；这是单机、小语料可行性结果，不能外推为生产吞吐量。PyMuPDF 使用当前实现对应的 `get_text("text")` 和页面框转换；PDFium 使用 `get_text_bounded()`，统一 CRLF 并清除 NUL；pypdf 使用 `extract_text()` 和 `page.cropbox`。

| 样本 | 页数 | PyMuPDF：秒 / 字符数 | pypdfium2：秒 / 字符数 | pypdf：秒 / 字符数 |
| --- | --- | --- | --- | --- |
| PMC5334499 | 8 | 0.0418 / 38,214 | 0.0187 / 37,998 | 0.2391 / 38,310 |
| PMC10335462 | 10 | 0.0477 / 57,759 | 0.0184 / 57,207 | 0.1156 / 57,671 |
| PMC10670526 | 16 | 0.0564 / 70,265 | 0.0164 / 70,312 | 0.1625 / 70,270 |

三库均符合语料 manifest 的页数、最低字符数和关键词条件，页面框均有正宽高。PDFium 在本样本中没有表现出文本提取速度阻碍，但三者文本并不相同；这些基础检查不能证明多栏阅读顺序、中文、公式或 DOI 完全等价。

### 渲染与坐标

PDFium 对全部 34 页以 `scale=0.2` 渲染均得到正尺寸位图，三份首屏缩略图均生成有效 PNG。这里没有宣称像素与 PyMuPDF 相同，也没有做图片质量评分。

使用 300×400pt 人工 PDF、非对称有效 CropBox `[20,50,280,370]`，分别测试 0/90/180/270°：当前算法、pypdf `cropbox`、PDFium `get_cropbox()` 坐标均一致。但两个扩展样本证明不能直接替换现有页面几何读取：

| 样本 | 当前实现 / pypdf | PDFium `get_cropbox()` | PDFium `get_bbox()` |
| --- | --- | --- | --- |
| CropBox 仅定义在 `/Pages` 父节点 | `[20,50,280,370]` | `[0,0,300,400]`，落回 MediaBox | `[20,50,280,370]` |
| CropBox 超出 MediaBox | `[-20,-30,320,430]` | `[-20,-30,320,430]` | `[0,0,300,400]`，被取交集 |

因此建议通过 pypdf 或 pikepdf 显式解析有效继承页面框，保持原始 CropBox 的含义；PDFium 的可视边界不能直接代替 `FileRevision.page_geometry`。

### 批注可见性

在空白页分别调用 pypdf 的 `Highlight`、`Text`、`FreeText`、`Rectangle`、`Ellipse`、`Line` 高层构造器，再 `add_annotation()` / 保存 / 重新读取：六种均存在相应 `/Annots` 对象，但均未生成 `/AP`。

用 PDFium `render(scale=1, draw_annots=True)` 重新渲染这份 PDF，观察到 `FreeText(text="Visible text")` 仅有边框，文本区域没有非白像素；Line 所在区域同样全白。这是本次默认构造器样本在 PDFium 下复现的缺口，不代表所有查看器或自行补齐外观流后的结果。PDFium 原生 `FPDFAnnot_IsSupportedSubtype(FPDF_ANNOT_LINE)` 实测返回 false，与官方创建类型列表一致。

可在临时环境用以下依赖组合复现，不需要安装为项目依赖。PDFium 的 page、textpage、bitmap 用 `contextlib.closing()` 或 `try/finally: close()` 关闭；本次版本只有 document 提供这里使用的上下文管理接口。

```bash
uv run --no-project --with pymupdf==1.28.2 --with pypdfium2==5.14.0 \
  --with pypdf==6.21.1 --with pillow==12.3.0 python probe.py
```

下面的最小 `probe.py` 复现 FreeText 外观问题；输出对象结构与 `freetext.png` 需要一起检查，不能仅据 `/Contents` 存在判定成功：

```python
from contextlib import closing

import pypdfium2 as pdfium
from pypdf import PdfReader, PdfWriter
from pypdf.annotations import FreeText

writer = PdfWriter()
writer.add_blank_page(width=300, height=400)
writer.add_annotation(
    page_number=0,
    annotation=FreeText(text="Visible text", rect=(30, 170, 150, 210)),
)
writer.write("freetext.pdf")
annotation = PdfReader("freetext.pdf").pages[0]["/Annots"][0].get_object()
print(annotation["/Contents"], "/AP" in annotation)
with pdfium.PdfDocument("freetext.pdf") as document:
    with closing(document[0]) as page:
        with closing(page.render(scale=1, draw_annots=True)) as bitmap:
            image = bitmap.to_pil()
            try:
                image.save("freetext.png")
            finally:
                image.close()
```

本次未覆盖扫描件 OCR、大型损坏 PDF、完整 CJK 字体、`/UserUnit`、签名、所有样式组合和并发工作进程；没有以这些实测结果宣称迁移已经完成。

## 增加 PDF 批注导入需求后的评估

参考分支：`codex/pdf-import-annotations`，提交 **481f21425b490076c08d18d7c9cbafa4a252612a**。需求以该提交的实际实现、测试及 ADR 为准，分支规划文档中的待确认事项不替代实现。[分支 PDF 实现](https://github.com/Jadeiin/quirebase/blob/481f21425b490076c08d18d7c9cbafa4a252612a/src/quirebase/documents/pdf.py)、[回归测试](https://github.com/Jadeiin/quirebase/blob/481f21425b490076c08d18d7c9cbafa4a252612a/tests/test_pdf_service.py)、[分支 ADR-0010](https://github.com/Jadeiin/quirebase/blob/481f21425b490076c08d18d7c9cbafa4a252612a/docs/adr/0010-canonical-annotations-and-embedpdf-adapter.md)

### 需要替代的实际行为

| 分支能力 | 实际约束 | 候选实现方向 |
| --- | --- | --- |
| `preserve` | 保留源文件和原生批注；不创建数据库批注 | 保留原对象，继续使用渲染引擎 |
| `strip` | 派生 PDF 删除页面 markup，保留 Link/Widget 和页面中已扁平化内容 | pypdf/pikepdf 操作 `/Annots` 与关联对象 |
| `import` | 解析可映射的十种类型，再执行相同剥离，写入 private canonical Annotation | 对象层解析 + Documents 规范化和事务 |
| FreeText 格式校验 | 检查实际外观 span 的字体、字号、颜色；与 `/DA` 颜色对照 | PDFium AP 对象读取，或另写内容流解释器 |
| 签名与文件大小 | 检测已签名 PDF 后降为 preserve；派生文件仍受大小限制 | 保持原分流和保存后校验，不因更换 writer 绕过 |
| durable 恢复 | pending→ready 时写入批注，重试幂等；取消时等待 PDF 工作结束再释放文件 | 保留工作流边界，更换底层引擎 |

范围有几项重要限定：回复（`/IRT`）、富文本（`/RC`）、可选内容（`/OC`）、非矩形文字 quad、混合 FreeText 样式、复杂线条测量/字幕等被诊断跳过；`selected_text` 固定为 `None`。导入批注归执行 Import 的 User、private scope、新 UUID，源 PDF 作者和原生对象标识不直接映射为用户/主键。`import` 的剥离覆盖全部原生 markup，**包括解析时诊断 skipped 的 Stamp 等未支持类型**；不会因为跳过解析就自动保留该原生标记。原始对象保持不变。这些是沿用分支需求，不在本次调研中扩展为回复恢复、精确 quote 提取或任意 PDF 批注无损往返。[解析与剥离](https://github.com/Jadeiin/quirebase/blob/481f21425b490076c08d18d7c9cbafa4a252612a/src/quirebase/documents/pdf.py#L455)、[工作流提交与归属](https://github.com/Jadeiin/quirebase/blob/481f21425b490076c08d18d7c9cbafa4a252612a/src/quirebase/documents/workflows.py#L574)

### 导入强化了对象读写层的必要性

pypdf 的 `/Annots → get_object()` 可以读取全部这些标准 subtype；Underline、StrikeOut、Ink 缺少高层构造器，不代表读不了。`/Rect`、`/QuadPoints`、`/InkList`、`/L`、`/LE`、`/RD`、`/C`、`/IC`、`/CA`、`/BS`、`/F`、`/Subj` 等字段均可从字典解析，pikepdf 同样可以。十种类型如何映射、何时拒绝、如何限额和诊断仍由 Documents 决定。[pypdf 官方读取方法](https://pypdf.readthedocs.io/en/stable/user/reading-pdf-annotations.html)、[pikepdf 对象模型](https://pikepdf.readthedocs.io/en/latest/topics/objects.html)

剥离需要区分 API 语义：PyMuPDF `delete_annot()` 会连同关联 Popup、response annotations 等一并删除；pypdf `remove_annotations()` 主要按 subtype 删除 `/Annots` 条目和对应对象槽，PDFium `FPDFPage_RemoveAnnot()` 也没有同等的关系清理。替代实现需显式覆盖关联对象，保留 Link/Widget 及 AcroForm 的有效引用，不能调用删除所有 annotations 的快捷方法。[PyMuPDF 删除行为](https://pymupdf.readthedocs.io/en/latest/page.html#Page.delete_annot)、[pypdf 删除实现](https://pypdf.readthedocs.io/en/stable/_modules/pypdf/_writer.html#PdfWriter.remove_annotations)、[PDFium 实现](https://pdfium.googlesource.com/pdfium/+/refs/heads/main/fpdfsdk/fpdf_annot.cpp)

PDFium 能读取 Line 端点、markup quads、ink paths，也能跟随部分关联批注；“不能创建 Line”不等于“不能读取 Line”。但它的公共批注 API 不提供通用字典/数组遍历，单靠它处理 `/LE`、`/RD`、资源与各种拒绝条件会更绕。因此，pypdf/pikepdf 在这里应是核心结构层，而不只是导出时的辅助库。[PDFium 批注 API](https://pdfium.googlesource.com/pdfium/+/refs/heads/main/public/fpdf_annot.h)

### 新增的主要难点：FreeText 的真实外观

分支 `_free_text_format()` 调用 `Annot.get_text("dict")` 查看实际 span，允许 Helvetica、Times-Roman、Courier 的受限格式，并拒绝混合样式。只解析 `/Contents`、`/DA`、`/DS` 无法等价复现：默认声明与 `/AP /N` 真正绘出的文字可以不同。[分支格式校验](https://github.com/Jadeiin/quirebase/blob/481f21425b490076c08d18d7c9cbafa4a252612a/src/quirebase/documents/pdf.py#L182)

两条经过源码和局部实测支持的路径：

- **pypdf AP 文本提取：** `page.extract_xform_text(ap, visitor_text=...)` 可读取 Form XObject 中的文字、字体字典和原始字号；颜色需要解析操作符/图形状态，实际字号还受矩阵影响。不能仅凭 visitor 的 font size 就宣称与 MuPDF 的实际 span 完全等价。[公开提取接口](https://pypdf.readthedocs.io/en/stable/_modules/pypdf/_page.html#PageObject.extract_xform_text)
- **PDFium AP 对象：** `FPDFAnnot_GetObjectCount/GetObject` 在本次 PDFium build 中能读取 FreeText AP；配合 `FPDFTextObj_GetFont/GetFontSize`、`FPDFFont_GetBaseFontName`、`FPDFPageObj_GetFillColor/GetMatrix` 获取实际绘制对象属性。`IsObjectSupportedSubtype()` 虽返回 Ink/Stamp，当前源码的 GetObject 并未执行同样的 subtype 限制，不能据此错误排除 FreeText 读取。这里涉及 experimental API 和文档/实现口径差异，需固定 build 并以回归测试约束。[实际实现](https://pdfium.googlesource.com/pdfium/+/refs/heads/main/fpdfsdk/fpdf_annot.cpp)、[对象属性 API](https://pdfium.googlesource.com/pdfium/+/refs/heads/main/public/fpdf_edit.h)

还需区分语义色与外观色：PDFium `FPDFAnnot_GetColor()` 遇到 AP 会失败，不能把失败直接变成默认黑色；应从字典读取 `/C` 等语义字段，并在必要时从 AP 对象读取实际颜色。[GetColor 的限制](https://pdfium.googlesource.com/pdfium/+/refs/heads/main/public/fpdf_annot.h)

### 针对分支的新增实测

沿用前述隔离环境版本，并实际加载分支的 `parse_pdf_annotations()`。构造非对称 CropBox `[20,50,280,370]` 的人工样本，每页包含十种业务批注、一个不支持的 Stamp、一个 Link 和一个文本 Widget，分别测试 0/90/180/270°。

| 检查 | 结果 |
| --- | --- |
| 分支基线解析 | 四种旋转各产出十种业务批注，Stamp 被诊断 skipped |
| pypdf 读取 | 能读到所有相应 subtype 和底层标准字段，包括 `/InkList`、`/QuadPoints`、`/L`、`/LE` |
| pypdf 剥离 | 四种旋转均移除全部样本 markup/Popup，保留一个 Link、一个 Widget |
| pikepdf 剥离 | 同上，四种旋转均保留 Link/Widget |
| 内容与源文件 | 两种 writer 均保持正文内容流、CropBox、旋转及源文件 SHA-256；保存结果能重新打开 |
| 普通 FreeText AP | pypdf 得到 `Visible text`、Times-Roman、18pt；PDFium 得到 Times-Roman、18pt、RGBA `[255,0,0,255]` |
| `/DA` 为红色、AP 改为蓝色 | 分支诊断 `FreeText span color differs from /DA`；PDFium 实际读到 `[0,0,255,255]` |
| AP 混合 18/24pt、`/DA` 仍为 18pt | 分支诊断 `mixed FreeText formatting is unsupported`；PDFium 实际读到两个不同字号对象 |

这些结果证明“底层字典可读取、基本剥离可保持正文、实际 AP 样式可取得”，没有实现或验证完整的替代 canonical parser。剥离原型删除页上所有非 Link/Widget subtype（包括 Popup）；未据此宣称所有异常引用、回复图和 orphan 对象都已覆盖。

比较正文时还发现一个需要调整验收方法的细节：本样本 PyMuPDF `page.get_text()` 会包含 FreeText 和 Stamp AP 的文字，剥离后这些文字自然消失。因此应区分“正文流不变”和“全文提取字符串完全相同”，不能把后者机械当作剥离成功条件。

尚待验证的重点是 nested Form、非单位矩阵、缺失/只有图像的 AP、多 FreeText 与缺失/重复 `/NM` 的对象对应、完整关联清理、签名降级和资源预算。保留严格诊断规则，不应遇到无法解释的样式就静默套默认值。

### 对最终选型的影响

**继续优先验证 Python 组合，不因加入导入就强制切换 PDFBox。** 建议在同一组分支样本上并列比较 `pypdfium2 + pypdf` 和 `pypdfium2 + pikepdf`：前者整体许可更宽松，后者复用现有 qpdf 对象/流处理能力但接受 MPL。两者都需要维护 canonical 转换、诊断与外观生成；本次结果不足以用性能或解析鲁棒性为两种 writer 排出胜负。

PDFBox 的优先级比单纯全文替代时更高，因为 `PDFStreamEngine.showAnnotation()/processAnnotation()` 提供 AP 解释基础，FreeText 类又有外观生成器，可能同时减少导入检查与导出 AP 的自维护代码。是否值得引入 Java，应通过同一批导入/导出样本衡量实现复杂度，不能仅据 API 清单作决定。[PDFBox AP 解释](https://raw.githubusercontent.com/apache/pdfbox/trunk/pdfbox/src/main/java/org/apache/pdfbox/contentstream/PDFStreamEngine.java)、[FreeText 外观生成](https://raw.githubusercontent.com/apache/pdfbox/trunk/pdfbox/src/main/java/org/apache/pdfbox/pdmodel/interactive/annotation/PDAnnotationFreeText.java)

## 建议的落地顺序

1. **先验证批注完整路径。** 用 pypdf/pikepdf 对照现有十种 Annotation，验证导入规范化、严格诊断、剥离及 Link/Widget 保留，再生成可编辑的标准批注和外观流；通过 EmbedPDF/PDFium 及另一阅读器验证 FreeText、字体、箭头、手写、透明度和多段高亮。若 AP 解释与生成的维护代价过高，比较 PDFBox 或 Artifex 商业授权。
2. **再替换 Documents 内的读取与渲染。** 保持当前函数结果和领域所有权，解析有效 CropBox，规范换行与 NUL；选择显式串行锁或独立工作进程，并保证临时源文件在实际读取结束前有效。新文本提取结果需验证 Library Search、DOI Import 和推荐流程。
3. **最后移除依赖并更新说明。** 替换测试中用 PyMuPDF 创建/验证 PDF 的路径，更新 `doctor`、依赖锁、THIRD_PARTY、README、部署/测试文档及 ADR-0004；在发布 wheel/容器中检查最终 notices 和实际依赖链。如果目标还包括项目重许可，另行处理 YAKE 与自有代码授权。

迁移验收至少复用 `tests/test_pdf_service.py` 和 OA 语料测试，并补页面框继承/超界、非对称裁剪、密码/空文档、十种批注可见性、保留源批注与源文件哈希、并发及 durable retry。当前 alpha 政策无需为旧 PyMuPDF API 增加兼容层，但新实现在并发、重试和恢复中仍必须正确。

## 许可结论的边界

PyMuPDF 与 MuPDF 官方当前均提供 AGPL 与商业许可；替换两者可以去掉这一项依赖要求，但 Quirebase 的自身授权不会随删除 import 自动改变。若计划允许闭源分发或闭源 SaaS，应把“移除强 copyleft 依赖”和“项目重许可”作为两项明确工作。后者还需要确认贡献者版权和已有代码授权；过去按 AGPL 发出的版本也不会因未来换依赖自动改为新许可。[PyMuPDF 官方](https://pymupdf.readthedocs.io/en/latest/about.html#license-and-copyright)、[FSF 关于版权人与多重授权的 FAQ](https://www.gnu.org/licenses/gpl-faq.en.html#HeardOtherLicense)、[AGPL 第 2 节](https://www.gnu.org/licenses/agpl-3.0.dbk)

YAKE 是已知的第二个 AGPL 来源，应与此项并列处理，不把这次调研扩大为无限依赖审计。[YAKE v0.7.3 LICENSE](https://raw.githubusercontent.com/INESCTEC/yake/v0.7.3/LICENSE) 直接声明 AGPLv3-or-later，发布元数据与许可文件出现不一致时，应保留准确的文件级证据并向权利方确认。本文记录技术与许可事实；具体分发、网络服务以及重许可义务，需结合实际交付方式确认。

## 查阅版本与证据时效

所有在线资料查阅于 2026-10-19；以下是实际观察到的版本，而非假设固定 `stable/latest` 永远指向该版本。

| 组件 | 本次在线观察 | 主要证据 |
| --- | --- | --- |
| pypdfium2 | PyPI 5.14.0，2026-10-04；stable 文档构建 5.14.0+1.g0e77f15c，PDFium 156.0.8076.0 | [PyPI](https://pypi.org/project/pypdfium2/)、[API version](https://pypdfium2.readthedocs.io/en/stable/python_api.html#version) |
| pypdf | PyPI/API 6.21.1，2026-10-17；批注源码 stable 页当次缓存仍标 6.20.1 | [PyPI](https://pypi.org/project/pypdf/)、[API](https://pypdf.readthedocs.io/en/stable/modules/annotations.html)、[markup 源码](https://pypdf.readthedocs.io/en/stable/_modules/pypdf/annotations/_markup_annotations.html) |
| pikepdf | 文档 10.17.0；当前要求 Python 3.11+ | [官方文档](https://pikepdf.readthedocs.io/en/latest/) |
| qpdf | stable 文档 12.4.2；不代表 pikepdf wheel 恰好内置此版 | [官方文档](https://qpdf.readthedocs.io/en/stable/overview.html) |
| pdfminer.six | 发布 20260107；latest 文档为开发构建 20260108.dev6+ga18de2a9c | [官方 releases](https://github.com/pdfminer/pdfminer.six/releases)、[文档](https://pdfminersix.readthedocs.io/en/latest/) |
| pdfplumber | PyPI 0.11.10，2026-06-15 | [PyPI](https://pypi.org/project/pdfplumber/) |
| YAKE | 固定官方标签 v0.7.3 的 LICENSE | [发布标签](https://github.com/INESCTEC/yake/releases/tag/v0.7.3)、[LICENSE](https://raw.githubusercontent.com/INESCTEC/yake/v0.7.3/LICENSE) |
