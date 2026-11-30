# 书目导入格式归一化：Citation.js 与替代方案

调研日期：2026-10-20。代码基线：`8b9f138b89fcbedb8b325ef63cf04c40790c8f99`。
这是方案调研与临时样例验证，没有实施导入接口迁移。

2026-10-27 清理复核：方案仍未实施，保留原始保真实验。当前 Commonmeta 已升级至 0.312，
下文 0.309 的输入限制和最新版本比较属于历史快照；现行支持范围以[元数据契约](../architecture/item-metadata-json.md)为准。

## 结论

**可以把后端书目导入入口从 BibTeX、RIS、CSL-JSON、Commonmeta 四种，收敛到
CSL-JSON 和 Commonmeta 两种，同时保留用户导入 BibTeX、RIS 等文件的能力。**
条件是把原格式解析交给一个明确的转换实现，并让浏览器、命令行与其他调用方经过同一套转换约定。
只在前端增加 Citation.js，而后端继续维护原有全部解析路径，会增加两套行为需要对齐的成本。

对当前 Quirebase，优先验证 **Citation.js 的按需插件 + 浏览器 Worker + 可复用的命令行入口**。
其主要收益是减少后端原格式解析、改善导入预览和增加格式覆盖；不是取消全部元数据转换。
CSL-JSON 到官方 Commonmeta Work 的映射仍需解决。当前样例证实了可行性，也发现姓名、引用键、
部分成功与字段保真的回退，尚不适合直接替换。

如果主要需求是后端或命令行批量接收原文件，**Pandoc 是应当并列验证的候选**。
如果目标是维持 Python 技术栈并减少适配代码，可以继续评估 Commonmeta 的其他实现；本次实测没有
证明升级到最新版 Python/Rust 实现就能删掉现有防御适配。

## 1. 现状：后端负担主要来自哪里

| 当前部分 | 代码证据 | 归一化后能否减少 |
| --- | --- | --- |
| 四种书目格式的识别、拆条和解析 | [formats.py](../../packages/inquiro/src/inquiro/bibliography/formats.py#L37) | 可以移除服务器上的 BibTeX/RIS 原文解析分支 |
| 上游字段、姓名、类型与日期映射的修复 | [_commonmeta_adapters.py](../../packages/inquiro/src/inquiro/_commonmeta_adapters.py#L94) | 只能减少对应原格式部分；CSL → Work 的问题仍在 |
| 官方 Work 校验与写入策略 | [work.py](../../packages/inquiro/src/inquiro/work.py#L79)、[Library 导入](../../src/quirebase/library/imports.py#L156) | 后端保留 |
| Import Batch 预览、诊断、确认提交和重试 | [imports.py](../../src/quirebase/library/imports.py#L689) | 后端保留 |
| BibTeX/RIS/CSL 导出及引用格式化 | [formats.py](../../packages/inquiro/src/inquiro/bibliography/formats.py#L195) | 独立需求，不能随导入解析一起删除 |
| Provider Lookup、标识符导入、PDF 导入 | [HTTP 导入适配器](../../src/quirebase/web/api/imports.py) | 不属于这次书目文件格式归一化 |

当前固定的 `commonmeta-py==0.309` 存在具体的输入限制：RIS 连字符值、续行、关键词和编辑者会被
本地适配拒绝，以避免上游静默丢失；CSL 的 `software`、`article-magazine`、`article-newspaper`
也有类型保护。详见 [当前限制说明](../architecture/item-metadata-json.md)。

因此，主要目标应当是减少我们负责维护的解析与语义修复，而不是假设小型书目文件的解析 CPU
已构成瓶颈。本次没有测量线上负载、吞吐或 CPU 降幅。

## 2. 候选方案比较

版本和发布时间来自 2026-10-20 直接读取的 npm/PyPI registry；官方网页可能仍展示较旧版本。
下表的“支持”描述项目提供的输入能力，不等于经过完整保真验证。

| 方案 | 输入与输出、运行位置 | 许可证与维护线索 | 对 Quirebase 的判断 |
| --- | --- | --- | --- |
| **Citation.js** | 模块化插件读取 BibTeX/BibLaTeX、RIS、EndNote tagged 等，归一化为 CSL-JSON；支持浏览器与 Node | 核心、BibTeX、RIS 插件均为 0.9.0，2026-09-18 发布，MIT | 浏览器本地导入优先候选；需解决本次发现的保真与错误恢复问题 |
| **Pandoc** | 官方手册列出 `bibtex`、`biblatex`、`ris`、`endnotexml` 输入及 `csljson` 输出；命令行程序 | GPL-2.0-or-later；单独核对采用版本的许可与打包方式 | 服务器/CLI 批量转换候选；部署增加二进制，保真尚未实测 |
| **commonmeta-py / commonmeta-rs** | 直接读取书目格式并生成 Commonmeta；Python 库或 Rust 的 Python 绑定 | 最新核实为 Python 0.311、Rust 0.9.90，MIT | 与内部 Work 模型最接近，但本次实测仍有数据丢失与类型问题 |
| **@retorquere/bibtex-parser** | Better BibTeX 使用的 Bib(La)TeX 解析器；提供 TypeScript、WASM 入口，输出解析记录 | 12.1.10，2026-10-19 发布；包声明 ISC，包内 LICENSE 为 MIT | BibTeX 保真方向的专项候选；还需 RIS 解析和 CSL/Commonmeta 映射，不能独自统一全部输入 |
| **rispy** | Python RIS 读写，输出字段字典，可定制标签映射 | 0.10.0，2025-05-23 发布；本次只核实了 registry 和用途 | 适合局部替换 RIS tokenizer；仍需语义映射，不会减少服务器接受的格式数量 |
| **astrocite** | BibTeX/RIS 等解析为 CSL-JSON，模块可独立使用 | 0.16.4，2020-11-12 发布，MIT | 思路相近，发布长期停滞；当前优先级低于 Citation.js |
| **Zotero translation-server** | `/import` 解析上传内容，输出 Zotero API JSON，再映射到 Work | 服务采用 AGPL；需部署 Node/Docker 等运行环境 | 功能广，但增加 Zotero → Work 映射；与减轻 AGPL 压力的方向不符，不作为默认方案 |

来源：

- Citation.js：[官方格式/运行环境说明](https://citation.js.org/)、
  [core registry](https://registry.npmjs.org/%40citation-js%2Fcore)、
  [BibTeX 插件 registry](https://registry.npmjs.org/%40citation-js%2Fplugin-bibtex)、
  [RIS 插件 registry](https://registry.npmjs.org/%40citation-js%2Fplugin-ris)。
- Pandoc：[官方输入/输出格式](https://pandoc.org/MANUAL.html#general-options)、
  [书目转换示例](https://pandoc.org/demos.html)、
  [许可证](https://github.com/jgm/pandoc/blob/main/COPYING.md)、
  [包许可声明](https://github.com/jgm/pandoc/blob/main/pandoc.cabal)。
  `endnotexml` 来自本次所读官方手册，落地时应对选定二进制执行 `--list-input-formats` 确认。
- Commonmeta：[Python registry](https://pypi.org/pypi/commonmeta-py/json)、
  [Rust Python 绑定 registry](https://pypi.org/pypi/commonmeta-rs/json)、
  [绑定 API](https://pypi.org/project/commonmeta-rs/)。
- Retorquere：[上游 README](https://github.com/retorquere/bibtex-parser)、
  [registry](https://registry.npmjs.org/%40retorquere%2Fbibtex-parser)。本次还直接读取了
  [12.1.10 发布包](https://registry.npmjs.org/@retorquere/bibtex-parser/-/bibtex-parser-12.1.10.tgz)
  的 `package.json` 与 `LICENSE`，确认许可标注不一致；不要只根据 registry 生成最终许可清单。
- rispy：[PyPI](https://pypi.org/project/rispy/0.10.0/)、
  [registry](https://pypi.org/pypi/rispy/json)。
- astrocite：[发布方说明](https://www.npmjs.com/package/astrocite)、
  [registry](https://registry.npmjs.org/astrocite)。
- Zotero：[translation-server 的 API](https://github.com/zotero/translation-server/blob/master/README.md)、
  [服务许可证](https://github.com/zotero/translation-server/blob/master/COPYING)。

补充排除：`commonmeta-ts@0.1.0` 的发布内容主要是标识符/编码、schema 等工具，未提供这里所需的
完整 BibTeX/RIS → Work 转换，不能因为同名就当成 Python/Rust 转换器的浏览器等价物。
来源：[发布包元数据](https://registry.npmjs.org/commonmeta-ts)。

### 选型时需要保留的区别

- Citation.js 的 `plugin-enw` 面向 EndNote tagged，并不表示支持 EndNote XML；格式名相似不代表互通。
- Citation.js 有 DOI、PubMed 等插件，但远程元数据查询与本地文件转换是不同能力，不必为本次导入一起引入。
- CSL style engine（如 citeproc）主要负责引用渲染，不承担 BibTeX/RIS 文件解析，不能单独解决本题。
- 原始文献库迁移还包括集合、标签、笔记、附件及关联关系；支持一个书目导出格式不等于支持完整 Zotero/
  EndNote/Citavi 文献库迁移。PDF 原生 Annotation 也仍是独立能力。

## 3. Citation.js 小样例实测

环境：Bun 1.4.3、`@citation-js/core@0.9.0`、`@citation-js/plugin-bibtex@0.9.0`、
`@citation-js/plugin-ris@0.9.0`；Python 3.14.5 与项目原有 `commonmeta-py==0.309`。
JavaScript 转换实际运行于 Bun，结果提交给当前 `parse_bibliography_records(..., "csl-json")`；
没有写入业务数据库。

| 样例 | 当前原格式入口 | Citation.js → 当前 CSL 入口 | 意义 |
| --- | --- | --- | --- |
| RIS 标题含 `Long-term`、KW、ED | 拒绝：上游连字符值会截断 | 关闭 graph 后可接受一条；标题、关键词保留，但这个混合方言样例的 ED 编辑者丢失 | 能扩大可用输入，但“成功导入”不能代表全部字段保真 |
| RIS `N2` 摘要有续行 | 拒绝：无法保留续行 | 可接受一条，摘要为 `First line continued line` | 证明外部 parser 可以绕开当前原文 tokenizer 的限制 |
| BibTeX 引用键、机构作者、姓名前缀/后缀、富文本 | 接受；保留 `StableKey2024`、机构及姓名信息 | 接受，但当前 CSL 入口未保存引用键；机构变成人，姓名的 `von` / `Jr` 在到 Work 的链路中丢失 | 替换会导致现有正确行为回退，需要专门适配 |
| BibLaTeX `@software`，含版本 | 原入口拒绝该样例 | Citation.js 能生成 `type=software`，当前 CSL 适配仍拒绝 | 前端认识某类型，不等于后端能正确存储它 |
| 好记录 + 坏语法记录 + 好记录 | 保留两条有效记录，并报告中间坏条 | 默认整个输入抛错；核心 `strict:false` 返回空列表 | 不能把关闭 strict 当作部分成功机制 |
| CSL `article-magazine` | 当前 CSL 类型保护拒绝 | 经 Citation.js 仍被后端拒绝 | 不会消除 CSL → Work 的上游映射问题 |

**所有成功的默认 Citation.js 输出还带有 `_graph`。** 当前后端的 CSL schema 不允许该扩展字段，
会直接拒绝。使用 `generateGraph:false` 可避免这个具体问题；如果要留原文与转换来源，应该放在导入
包络的独立位置，不能混进 CSL 记录再假设后端接受。

BibTeX 样例的 Citation.js 输出已有 `id` 与 `citation-key`，值均为 `StableKey2024`。
丢失原因是当前 CSL 分支给 `ParsedRecord.citation_key` 传入 `None`。必须显式传递 Citation Key；
不能把所有 CSL `id` 都当成引用键，更不能让它替代 Work 标识符或 Item UUID。

样例中的 `file`、`x_custom` 没有成为 Citation.js 输出的结构化 CSL 字段。默认 graph 虽可带原文，
也不等于它们已变成附件或可查询的领域信息。当前原路径同样声明不保留任意自定义字段。

### 浏览器构建验证

只导入 core、BibTeX、RIS，未引入 CSL 渲染或远程查询插件：

```js
import { Cite } from '@citation-js/core'
import '@citation-js/plugin-bibtex'
import '@citation-js/plugin-ris'

export function parseBibliography(text) {
  return new Cite(text, { generateGraph: false }).data
}
```

Bun 的 `--target browser --minify` 构建成功：86 个模块，171,424 bytes，gzip 后 44,660 bytes。
这是这个最小入口的构建结果，没有完成浏览器 Worker 运行与产品 E2E 验证，也不是整站体积预测。
0.9.0 core 的 npm 元数据要求 Node `>=22.12.0`；在 CLI 复用时需要考虑运行时版本。

### 复现实验的关键输入

以下输入分别覆盖上述 RIS、姓名与部分成功问题，可直接配合前面的 JavaScript 入口复查：

```ris
TY  - JOUR
ID  - StableRIS2024
TI  - Long-term DNA study
AU  - Smith, Jane
ED  - Editor, Ada
KW  - molecular biology
DO  - 10.1234/dna.2024
PY  - 2024
ER  -
```

```bibtex
@article{StableKey2024,
  title = {A \textit{DNA} study and {RNA}},
  author = {{Acme, Research and Development} and von Last, Jr, First},
  editor = {Editor, Ada},
  year = {2024},
  doi = {10.1234/dna.2024},
  file = {files/paper.pdf},
  x_custom = {keep me}
}
```

```bibtex
@article{good,title={Valid one},year={2024}}
@article{broken,title= }
@article{last,title={Valid last},year={2025}}
```

完整临时输入、JavaScript 结果、当前后端结果和最新 Commonmeta 结果保存在本机
`/private/tmp/quirebase-citationjs-20261020/`；临时目录不作为长期文档依赖，主要结果已记录在上表。

## 4. 新版 Commonmeta 能否直接替换

另外将 `commonmeta-py==0.311`、`commonmeta-rs==0.9.90` 安装到临时目录，未修改项目依赖声明。
没有用升级后的环境覆盖现有项目虚拟环境。

Python 0.311 的 `ris_meta` 实测仍把 `TI  - Long-term DNA study` 解析为 `TI: "Long"`，
也未合并摘要续行。其可选 Rust backend 并不意味着所有普通 `Metadata` 读写操作都自动使用 Rust；
发布包的 `commonmeta/backend.py` 把它定位为额外的后端能力，普通书目 reader 仍有 Python 实现。

Rust 0.9.90 通过 `commonmeta_rs.convert(from_, "commonmeta", input)` 实际返回的结果：

| 同一输入 | 观察 |
| --- | --- |
| 前述 RIS 混合方言样例 | 保留 DOI、作者、关键词；没有保留 `TI` 标题和 ED 编辑者 |
| RIS `TI` + `N2` 续行样例 | 缺少标题与摘要，Work `id` 为空字符串 |
| BibTeX 机构作者与富文本 | 机构识别正确；标题仍含 `\textit{DNA}`，姓名前缀/后缀没有完整保留 |
| BibLaTeX `@software` | 生成 `Software`，保留版本，是相对当前原入口的改进 |
| 三条中一条坏语法 | 整个转换报 parse error；该 API 本身是单记录接口 |
| CSL `article-magazine` | 生成 `Preprint`，出现语义类型变化 |

这些是样例观察，不是对所有输入的穷尽评价；尤其单记录接口不应该被当成完整批处理器。
当前证据支持把 Rust 实现作为后续候选，不支持直接替换后删除现有保护。

还需考虑平台：0.9.90 的 PyPI 发行文件只有 Python 3.14+ 的 macOS ARM64 与 Linux x86-64 wheels。
仓库当前声明 Python 3.12+；本机刚好使用 3.14，不代表项目全部部署环境可用。该版本 registry
未列出 sdist，不能直接假定其他平台会自动从源构建。
来源：[Python registry](https://pypi.org/pypi/commonmeta-py/json)、
[Rust registry](https://pypi.org/pypi/commonmeta-rs/json) 与本次安装的同版本发行内容。

## 5. 建议的输入边界

```mermaid
flowchart LR
    A[用户的 BibTeX / RIS / 其他书目文件] --> B[浏览器或 CLI 转换适配]
    B --> C[CSL-JSON + 引用键 + 来源 + 诊断]
    C --> D[后端 CSL 到 Commonmeta]
    E[原生 Commonmeta Work] --> F[后端校验与写入策略]
    D --> F
    F --> G[Import Batch 预览与确认]
    G --> H[创建 Item]
```

### 后端保留两种书目表示

1. **CSL-JSON**：外部生态的归一化入口。Citation.js、Pandoc 都可输出，不需要为每个工具再加一个
   后端原格式 reader。
2. **Commonmeta**：官方 Work 的原生输入与保真交换路径。这里的保真指 Work 快照，不包含完整
   Workspace、Item Citation Key、标签、附件和 Annotation 的备份恢复。

只保留 Commonmeta 一个入口并非不可以，但前提是调用方已有足够可靠的 Work 转换器。
Citation.js 没有直接解决 CSL → Commonmeta；把这层也搬到客户端，会让每个入口承担另一套映射。
现阶段保留两个入口更符合现有代码与 [ADR 0015](../adr/0015-commonmeta-work-and-duplicate-suggestions.md)。
本建议不改变 Item.work 的存储模型。

### 归一化结果需要明确承载的信息

除 CSL/Commonmeta 数据外，转换适配需要提供以下事实，传输结构可在实施时定义：

- 原文件格式、记录序号或位置、来源中的记录 ID、转换器名称与版本。
- 独立的 `citation_key`；来源记录 ID、Work ID 与 Item UUID 保持各自语义。
- 文件级和记录级诊断，涵盖无法解析、降级类型、未知字段、富文本转换等；允许有效记录继续预览。
- 如果迁移范围包含附件，单独给出附件匹配信息；不会把 BibTeX `file` 字符串自动当作已上传文件。

后端仍校验 schema、大小和记录数量，并执行 Workspace 授权、Work 写入策略、Citation Key 校验和
Import Batch 确认提交。前端成功解析是预处理结果，不替代这些后端职责。
来源和诊断作为导入信息保留，不需要塞入官方 Work schema 的自定义字段。

### 能删除的代码与仍然需要的代码

迁移完成后可以删除服务器书目上传路径中的 BibTeX/RIS 识别、拆条、raw reader 及只为它们服务的
输入修复；CSL 入口、Commonmeta 校验、Library 导入业务逻辑仍保留。

当前 `SUPPORTED_FORMATS` 同时供导入和导出使用，收窄导入时应拆开支持列表，避免一起删掉导出能力。
`bibtexparser` 目前还参与 BibTeX 导出，`commonmeta-py` 还服务 Provider 与其他 Work 转换，不能因为
移走两个导入分支，就声称可以移除整个依赖。`citeproc` 的引用渲染也不受本题取代。

如果确认浏览器、CLI 和 API 调用方都能提交归一化记录，alpha 阶段可以明确移除原文件 HTTP 入口；
没有必要仅为假设中的旧客户端长期保留第二套解析器。若产品仍要求直接上传 BibTeX/RIS 到 HTTP API，
就应把选定转换器作为服务器入口适配；此时减少的是自维护实现，格式转换计算仍在服务器执行。

## 6. 建议的选型顺序与验收依据

1. **先确定后端输入约定为 CSL-JSON + Commonmeta**，与具体 parser 分开作决定。
2. **优先补齐 Citation.js 原型的保真与错误恢复**：至少覆盖本次机构作者、姓名、Citation Key、
   RIS ED/A2 混合方言、坏条隔离、类型降级和未知字段诊断；浏览器 Worker 和 CLI 运行同一适配。
3. **用同一批真实导出文件对照 Pandoc**。本机未安装 Pandoc，本次没有做其转换保真或性能实测。
   批量/服务器需求强时，它可能比额外维护 JavaScript 运行层更简单；由实测决定。
4. 若 Citation.js 的 BibTeX 语义不足，再专项比较 Retorquere 的解析结果；不要同时引入多套完整
   parser 来掩盖没有明确归属的转换规则。
5. 达到当前正确行为、明确接受哪些有损转换后，再收窄服务器入口并删除原 reader。判断减负的依据是
   被删除的解析/修复路径和维护责任，而不只是新增支持格式的数量。

真实文件应至少来自 Zotero、EndNote、Mendeley 和 Paperpile 的实际导出，核对标题富文本、机构作者、
人名前后缀、编辑者、日期、DOI、页码、关键词、引用键及附件引用。此处是后续验收建议，未声称已经
完成跨产品真实文件回归。

## 7. 依赖评估的范围

本次核实了候选包的 registry 身份、用途、发布时间与上文明确列出的许可，并检查了 Citation.js 的
直接依赖和最小浏览器构建。Citation.js 核心与两个插件在 registry 列出的维护者均为 `larsgw`。
[OpenSSF Scorecard 快照](https://api.scorecard.dev/projects/github.com/citation-js/citation-js)
日期为 2026-10-12，总分 3.8，Maintained 10、Code-Review 0、Dangerous-Workflow 10；
这些是自动化信号，不应单独作为是否采用的结论。

直接包的 OSV 批量查询遇到网络 HTTP/2 错误，本次不声称完成了完整漏洞审计。最终引入依赖时还需
按锁定版本检查传递依赖与许可；上面的格式能力和实测结论不依赖“没有漏洞”这一假设。
