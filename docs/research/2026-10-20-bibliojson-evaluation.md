# BiblioJSON 替代 Citation.js 的适用性

调研日期：2026-10-20。评估对象：npm `bibliojson@4.1.0`，对应上游
[`v4.1.0` / `23eaeb76c78868841d14d8175631e504a509ddef`](https://github.com/fiduswriter/BiblioJSON/tree/23eaeb76c78868841d14d8175631e504a509ddef)。
本次只做源码调研和独立临时目录中的样例验证，没有替换依赖、修改应用行为或运行浏览器测试。

## 结论

**BiblioJSON 能减少部分 Bib(La)TeX 适配，但不能据此删掉当前大部分 normalize/export 防御代码。**
原生处理普通 DOI/URL 的下划线、查询参数比之前有问题的本地 writer 好，
`@string{bad = }` 也不会使有效兄弟记录全部失败；这些是明确的改善。
但 HTML 实体、富文本范围、错误恢复、引用键、页码和日期仍有问题，还会增加 CSL 类型覆盖与字段丢失问题。
若维持当前的格式覆盖和数据保真要求，维护工作会转向另一组适配。

它适合继续作为 **BibLaTeX 专项候选**，不能作为当前 Citation.js 多格式双向转换的等价替换。
尤其是 RIS/EndNote 等只支持导入；补齐导出需要另一套实现。
本次样例没有证明“换库后可以显著减少总代码量”，也没有对两者计算可直接比较的缺陷率。

## 1. 实际能力与接入成本

以下根据发布版 [README](https://github.com/fiduswriter/BiblioJSON/blob/23eaeb76c78868841d14d8175631e504a509ddef/README.md)、
[公开入口](https://github.com/fiduswriter/BiblioJSON/blob/23eaeb76c78868841d14d8175631e504a509ddef/src/index.ts) 与
[API 文档](https://github.com/fiduswriter/BiblioJSON/blob/23eaeb76c78868841d14d8175631e504a509ddef/API.md) 区分方向，
不能把 npm 描述中的格式列表理解为全部双向支持。

| 能力                                         | BiblioJSON 4.1.0                                                         |
| -------------------------------------------- | ------------------------------------------------------------------------ |
| BibTeX/BibLaTeX 导入                         | 有，解析为自有 BiblioJSON AST，支持变量、crossref、错误/警告、原文与偏移 |
| CSL-JSON 导入/导出                           | 有，需要经过自有 AST；导出实际为按 ID 索引的对象                         |
| BibLaTeX 导出                                | 有；未提供独立的传统 BibTeX writer                                       |
| RIS、ENW、PubMed NBIB                        | 有导入，没有对应导出器                                                   |
| EndNote XML、Citavi                          | 有导入，没有对应导出器                                                   |
| DOCX/ODT 引文提取                            | 有 XML 内容解析器；调用方仍需解包文件并提供相关 XML                      |
| CFF、Hayagriva、Refer、RefWorks、Zenodo      | 未在发布版公开入口提供相应转换器                                         |
| Commonmeta                                   | 未提供；现有 CSL ↔ Work 投影仍然需要                                     |
| CSL style/citeproc 格式化文本                | 未提供；`CSLExporter` 生成元数据，不是引用渲染器                         |
| 网页逐页采集、Zotero translation-server 插件 | 未提供；读取文档内嵌 Zotero 数据不等于网页采集                           |

内部 AST 能表达 BibLaTeX 比 CSL 更多的信息，包括独立的名称结构、EDTF 日期、富文本节点和原始字段。
但 Quirebase 仍存 Commonmeta Work 时，链路会变成原格式 → BiblioJSON → CSL → Work。
AST 中保住的信息不代表经过 CSL 和 Work 后仍可恢复，README 的保真目标不能直接视为全链路保证。

接入方面，[package.json](https://github.com/fiduswriter/BiblioJSON/blob/23eaeb76c78868841d14d8175631e504a509ddef/package.json)
提供 ESM、CommonJS、TypeScript 声明和浏览器产物，声明 Node `>=22`，直接运行依赖只有 `xregexp`。
这可以减少插件数量；本次未测生产构建大小、浏览器运行性能或 Worker 集成。
XML 入口还需核对 DOM 环境，例如
[CitaviXmlParser](https://github.com/fiduswriter/BiblioJSON/blob/23eaeb76c78868841d14d8175631e504a509ddef/src/import/citavi-xml.ts)
会在 `DOMParser` 不存在时抛错。

导出选项也不能直接替换现有能力。
[BibLaTeX writer](https://github.com/fiduswriter/BiblioJSON/blob/23eaeb76c78868841d14d8175631e504a509ddef/src/export/biblatex.ts)
只有 `traditionalNames` 和 `exportUnexpectedFields`；
[CSL writer](https://github.com/fiduswriter/BiblioJSON/blob/23eaeb76c78868841d14d8175631e504a509ddef/src/export/csl/index.ts)
只有 `escapeText`、`useEntryKeys`、`language`、`exportUnmappedFields`，另有记录选择参数 `pks`。
字符集策略、字段次序、缩进、换行和当前保留大小写/数学公式的约定，若继续支持，仍需要应用适配；
也可以明确收窄这些选项。现有按 `published` 等字段排序的规则仍由应用负责。

## 2. 对照本轮五条 review

样例直接调用发布包，没有套用现有 Citation.js adapter，避免把本地逻辑的问题误算给候选库。

| 已有问题                        | BiblioJSON 样例结果                                                                     | 判断                                                         |
| ------------------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| DOI/URL 普通字符被 TeX 转义     | `10.1234/a_b` 与 `https://example.org/a_b?first=one&second=two#part_1` 原样写出并可回读 | 这组样例改善，可以少一部分修复                               |
| 坏 `@string` 污染共享声明前缀   | `@string{bad = }` 产生警告，后面的两条有效 article 均保留                               | 这个具体回归无需本地拆条绕过；未闭合声明仍吞掉后续记录       |
| `&lt;i&gt;` 被误当实际标签      | 不会重现那个标签解析异常，但 BibLaTeX 写成 `Use {\&}lt;i{\&}gt; in HTML`                | 仍输出 HTML 源码拼写，未实现所需显示语义                     |
| `&alpha;`、`&ndash;` 等命名实体 | BibLaTeX 写成 `{\&}alpha;-decay {\&}ndash; theory`                                      | 仍需完整、按文本节点工作的实体处理                           |
| 合法引用键在中性格式被全局拒绝  | CSL 保留 `Smith 2024`；BibLaTeX 也直接写出这个键，其自身 parser 无法正常回读            | 中性格式应直接序列化；语法限制和诊断仍由相应 writer 边界负责 |

其中共享声明前缀、全局引用键检查本来就是本地适配策略的问题，不能全部归因为 Citation.js 上游缺陷。
换库可以改变相关实现路径，不能代替修正应用约定。

标识符的改善也有边界：
[BibLatexExporter 的 verbatim/URI 分支](https://github.com/fiduswriter/BiblioJSON/blob/23eaeb76c78868841d14d8175631e504a509ddef/src/export/biblatex.ts#L119-L122)
直接删除所有 `{`、`}`。样例 `https://example.org/a{b}c` 写为 `https://example.org/abc`，且没有相关诊断。
是否接受这些字符应遵循应用的输入约定，不能在转换中静默改值。

## 3. 仍需适配或向上游修复的代表问题

这些是针对现有约定的样例结果，不是对所有格式的穷尽测试。

| 场景            | 输入 → 实测输出                                                                     | 上游原因/应用影响                                           |
| --------------- | ----------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| CSL 页码范围    | `page: "123-128"` → CSL 与 BibLaTeX 均为 `123128`                                   | 范围分层与 exporter 的预期不一致，丢失分隔符                |
| 富文本范围      | `<span style="font-variant:small-caps;">ABC</span> Rest` → small-caps 覆盖到 `Rest` | 关闭 span 被跳过，标记继续影响后文                          |
| 保持大小写范围  | `<span class="nocase">NASA</span> Title` → 整个 `NASA Title` 都在 nocase 中         | 同类关闭 span 问题                                          |
| 文本标题大小写  | `The Title of My NASA API Study` → `The title of my NASA API study`                 | CSL exporter 主动转 sentence case，无法直接当透明标准化步骤 |
| 期刊名大小写    | `Journal of XML Science` → `Journal of XML science`                                 | 同样进入 sentence case，缺少专门的保真开关                  |
| 常见语言标签    | `language: "en-US"`、`"de-DE"` → 字段被丢弃，出现 `unknown_field_value`             | importer 将输入小写化后与含大写地区码的映射比较             |
| CSL 日期区间    | `[[2020,1,2],[2023,10,20]]` → `[[2020,1,2]]`                                        | CSL importer 只读取区间第一端                               |
| CSL 文本日期    | `issued.literal: "forthcoming"` → 无 issued，BibLaTeX 为 `date = {}`                | 缺少 literal 日期路径                                       |
| 引用键稳定性    | CSL 外层键为 `123`、`正常2024`，作者 Smith/2024 → `Smith2024`                       | 库会合成引用键；不能直接用结果覆盖用户键                    |
| 重复 Bib 引用键 | 两条 `Smith2024` → `CSLExporter(useEntryKeys:true)` 仅保留后一条                    | 调用时需用稳定内部 ID，单独保留原引用键                     |
| 错误隔离        | 未闭合 `@string` → 后续有效记录均消失；未闭合 article 可能吸收下一条                | 原生恢复不满足任意坏记录下的逐条预览保证                    |
| RIS 续行/编辑者 | 连续 abstract 行丢续行；`ED` 未识别而 `A2` 可作 editor                              | 同样需要支持边界、预处理或上游改进                          |

源码依据：
[CSLParser 的字段映射、日期、富文本处理](https://github.com/fiduswriter/BiblioJSON/blob/23eaeb76c78868841d14d8175631e504a509ddef/src/import/csl.ts)、
[CSLExporter 的标题和范围处理](https://github.com/fiduswriter/BiblioJSON/blob/23eaeb76c78868841d14d8175631e504a509ddef/src/export/csl/index.ts)、
[引用键生成](https://github.com/fiduswriter/BiblioJSON/blob/23eaeb76c78868841d14d8175631e504a509ddef/src/import/tools.ts)、
[RISParser](https://github.com/fiduswriter/BiblioJSON/blob/23eaeb76c78868841d14d8175631e504a509ddef/src/import/ris.ts)。
HTML 实体要按文本节点解码一次，保留真正标签与转义文字的区别；整体字符串先解码再解析会重引入已有 review 问题。

另用当前 Commonmeta 所带 CSL schema 的 45 个类型构造最小记录，执行 CSLParser → CSLExporter：
30 个仍输出原类型，15 个报 `unknown_type` 而没有记录。
拒绝项包括 `document`、`entry`、`event`、`standard`、`review`、`review-book`、`periodical` 等；
这 15 个最小输入直接经过当前后端都可接收。
因此，把已有 CSL 记录也统一经过候选库会收窄覆盖。

即使类型通过，类型字段白名单仍会丢合法业务数据：`dataset` 的作者和版本在此次样例中被丢弃并产生
`unknown_field` 警告，而原始记录直接进入当前后端可保留。
不应把“返回了一个相同类型的记录”当作转换通过。

候选库之后仍接现有 Commonmeta reader 时，`article-magazine`、`article-newspaper` 仍触发现有上游不可靠转换保护。
软件类型在当前适配后可通过；这些结果再次说明前端换库不能自动移除后端 UPSTREAM 修复。

## 4. 最小复现方式

在仓库之外的临时目录安装，避免修改应用依赖；本次运行环境为 Bun 1.4.3，解析到 `xregexp@5.1.3`。
不需要浏览器、Playwright 或完整上游测试套件。

```sh
mkdir -p /private/tmp/bibliojson-check
cd /private/tmp/bibliojson-check
npm init -y
npm install --ignore-scripts --save-exact bibliojson@4.1.0
```

保存为 `probe.mjs`，用 Node ≥22 执行 `node probe.mjs`，或执行 `bun probe.mjs`：

```js
import {
  BibLatexParser,
  BibLatexExporter,
  CSLParser,
  CSLExporter,
} from "bibliojson";

const parser = new CSLParser({
  K: {
    id: "K",
    type: "article-journal",
    title: "&alpha;-decay &ndash; theory",
    page: "123-128",
  },
});
const entries = parser.parse();
console.log(
  new CSLExporter(entries, false, {
    useEntryKeys: true,
    escapeText: false,
  }).parse(),
);
console.log(new BibLatexExporter(entries).parse());
// CSL page: "123128"；BibLaTeX 的 title 保留 HTML 实体源码拼写。

for (const declaration of ["@string{bad = }", "@string{bad = {unclosed"]) {
  const bib = new BibLatexParser(
    declaration +
      "\n" +
      "@article{first,title={First}}\n@article{last,title={Last}}",
  );
  const result = bib.parse();
  console.log(Object.keys(result.entries), result.errors, result.warnings);
}
// 闭合但缺值的声明仍保留两条 article；未闭合的声明没有保留记录。
```

`useEntryKeys` 控制输出 ID，`escapeText` 控制文本节点 HTML 转义。
后者应结合源格式选择；把它改成 `true` 不会解码 CSL 输入中的实体，反而会再次转义其中的 `&`。
CSL 已有的中性数据无需为调用这个库而额外往返。

自家 parser 对自家 writer 回读相同字符串仍不足以证明保真。
例如 `&alpha;` 自循环保留了 HTML 拼写，但 BibLaTeX 的显示字符并不是预期的 `α`。
这些探针没有运行 TeX/citeproc 渲染器，也没有测量性能。

## 5. 维护、测试和许可

这不是仅开发数月的新项目。发布版 README 明确说明原名为 `biblatex-csl-converter`；
[旧包 registry](https://registry.npmjs.org/biblatex-csl-converter) 的首次发布时间为 2016-11-15，
旧包已有 138 个发布版本，新包是在 2026-07-13 改名发布 4.0.0。
[新包 registry](https://registry.npmjs.org/bibliojson) 的 4.1.0 于 2026-09-10 发布；
npm 当前列一位维护者，上游仓库未归档。
改名后的依赖数量和下载量不能单独代表整个项目的历史采用情况。

测试基础比小型临时转换器充分：发布版树中有 1,466 个 fixture 文件，
其中 Bib/CSL 导入与导出占绝大多数；RIS、ENW、NBIB 各只有一个输入/期望输出文件对。
文件数不是测试用例数或覆盖率。
[导出测试](https://github.com/fiduswriter/BiblioJSON/blob/23eaeb76c78868841d14d8175631e504a509ddef/test/export.ts)
会比较 CSL 和 BibLaTeX fixtures，
[roundtrip 测试](https://github.com/fiduswriter/BiblioJSON/blob/23eaeb76c78868841d14d8175631e504a509ddef/test/roundtrip.ts)
另有基本记录、富文本、日期区间三个样例。
[CI](https://github.com/fiduswriter/BiblioJSON/blob/23eaeb76c78868841d14d8175631e504a509ddef/.github/workflows/test.yml)
在 Node 24 上运行 lint/coverage 并编译浏览器 bundle，没有浏览器执行矩阵。
README 也明确提醒专有软件的转换验证依赖有限样例。

调研时有 8 条公开未关闭 issue，包括
[nocase 嵌套 #104](https://github.com/fiduswriter/BiblioJSON/issues/104)、
[忽略 LaTeX 命令时提供诊断 #82](https://github.com/fiduswriter/BiblioJSON/issues/82)、
[保留源文件格式 #132](https://github.com/fiduswriter/BiblioJSON/issues/132)。
issue 仍打开只表明维护事项未关闭，不代表每条描述在当前版本均已复现。

许可证是 [LGPL-3.0](https://github.com/fiduswriter/BiblioJSON/blob/23eaeb76c78868841d14d8175631e504a509ddef/LICENSE)，
与当前 Citation.js 的 MIT 不同；本仓库为 AGPL-3.0-only，此处不是已知的许可阻断项。
Quirebase 当前采用 AGPL-3.0-only，本次没有发现许可证名称本身构成替换阻碍。
本次未完成依赖漏洞审计，未将 registry 签名视为构建来源证明，也不根据过时的维护评分判断当前是否弃置。

## 对当前方案的建议

若后续决定限定为 BibLaTeX 和少量导入格式，可把 BiblioJSON 的原生 parser 与现有方案做专项比较，
重点看是否能删掉拆条、变量和 verbatim 修复，并先向上游解决页码、实体及 span 闭合问题。
CSL-JSON/Commonmeta 的中性导入导出应直接经过现有领域校验或序列化，避免无必要的往返转换。

若继续要求多格式双向支持、稳定引用键、逐条诊断和现有富文本保真，直接替换不能解决维护负担；
更有效的决策仍是明确支持范围，以及哪些转换能力由主应用或未来扩展承担。
本次评估不改变现有职责、接口或依赖。
