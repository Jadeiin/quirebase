# EmbedPDF 批量 PDF 导入：API 与粗测边界

日期：2026-10-28。针对仓库已安装的 `@embedpdf/engines`、`@embedpdf/models`、
`@embedpdf/pdfium` **2.15.1**；不把上游正在发展的 v3 API 混入本次测量。
实际行为以本地发布包的类型、JS 和 sourcemap 为准；
[官方 v2.15.1 发布记录](https://github.com/embedpdf/embed-pdf-viewer/releases/tag/v2.15.1)
对应提交 `176ec6d`。

## 当前后端究竟做什么

[pdf.py](../../src/quirebase/documents/pdf.py) 的成本包括：容器校验、第一页布局和 Info/XMP/链接、
全文、所有页的 CropBox、128 像素宽 PNG。实际标识符选择见
[identifiers.py](../../src/quirebase/library/identifiers.py)：优先认定左侧竖排 arXiv 水印，
再依次检查 XMP、出版商链接、Info、带明确标签的首页 DOI；正文参考文献不能充当文档标识。
这比“抽取第一页字符串并匹配 DOI”严格。

[workflows.py](../../src/quirebase/documents/workflows.py) 还执行 Object Store 读取、
临时 PNG 写入与上传；Import preview 的标识符提取和确认后的 File Revision inspection 是不同阶段。
Provider、数据库、DBOS、全文检索投影和推荐模型不是 PDF 引擎本身。
[ADR 0009](../adr/0009-durable-import-and-object-maintenance.md)
要求保留服务端的持久执行与重试语义；
[ADR 0010](../adr/0010-canonical-annotations-and-embedpdf-adapter.md)
明确源文件批注只读显示，不导入 canonical Annotation，故本次不应额外扫描所有页批注。

## 可直接实现的对应功能

官方明确允许直接调用 engine 读取元数据、提取文本和导出渲染结果，毋须挂载完整 viewer。
([官方 Svelte engine 指南](https://www.embedpdf.com/docs/svelte/headless/engine))

| 后端产物 | EmbedPDF 2.15.1 对应能力 | 测量注意 |
| --- | --- | --- |
| 容器及页数 | `openDocumentBuffer({id, content}, {normalizeRotation:false})`；`doc.pageCount` | 打开成功不代表全部页内容均可解析；密码和空文档策略须保持一致 |
| Info | `getMetadata(doc)` | 包括 custom Info；不包含 XMP |
| 首页布局探索 | `getPageGeometry(doc, doc.pages[0])`，配合首页文本 | 得到 glyph/run 几何；不是 MuPDF line/block/direction 的等价结构 |
| 首页链接 | `getPageAnnotations(doc, doc.pages[0])` 筛选 URI action | 用于出版商链接；不需要导入全部批注 |
| 全文 | 每页 `extractText(doc,[page.index])` 后自行拼接 | 使用后端 `"\n\f\n"` 分页符并去 NUL；两引擎阅读顺序/空白可能不同 |
| 页 CropBox | `doc.pages[].boxes.crop` | 顺序转换为 `[left,bottom,right,top]`；无需 `getPageGeometry` |
| 首图 PNG | `renderPage(doc,first,options)` | 见下方 0.5 缩放陷阱 |

对应实现和模型参见发布包
`frontend/node_modules/@embedpdf/engines/dist/lib/pdfium/engine.d.ts`、
`@embedpdf/models/dist/pdf.d.ts`，以及
[上游 v2 engine 源码](https://github.com/embedpdf/embed-pdf-viewer/blob/v2/packages/engines/src/lib/pdfium/engine.ts)。

最小 worker 用法：

```ts
import { createPdfiumEngine } from '@embedpdf/engines/pdfium-worker-engine';

const engine = createPdfiumEngine(wasmUrl, {
  fontFallback: null,
  encoderPoolSize: 0,
});
const doc = await engine.openDocumentBuffer(
  { id: crypto.randomUUID(), content: await file.arrayBuffer() },
  { normalizeRotation: false },
).toPromise();
try {
  const pages = [];
  for (const page of doc.pages) {
    pages.push((await engine.extractText(doc, [page.index]).toPromise()).replaceAll('\0', ''));
  }
  const first = doc.pages[0];
  const thumbnail = await engine.renderPage(doc, first, {
    scaleFactor: Math.min(2, 128 / first.size.width),
    dpr: 1,
    imageType: 'image/png',
    withAnnotations: true,
  }).toPromise();
  // fullText = pages.join('\n\f\n');  thumbnail 是 Blob。
} finally {
  await engine.closeDocument(doc).toPromise();
}
```

`renderThumbnailRaw` 将 `scaleFactor` 强制提高到至少 **0.5**，普通 612pt 页面会渲染成
306px 宽，远大于后端 128px。公平比较应直接调用 `renderPage`，并验证实际图像尺寸。
PyMuPDF 当前 `get_pixmap` 默认包含批注，因此示例显式启用 `withAnnotations`。
旋转页还要验证 `first.size.width` 与后端 `page.rect.width` 的一致性。
上述缩放行为来自本地 `direct-engine-*.js.map` 内的 `renderThumbnailRaw` 原始源码。

## 纯前端的功能差距

**XMP 是实质差距。** 本地 `PdfMetadataObject` 没有 XMP 字段，`getMetadata` 只读取 Info。
本地 `@embedpdf/pdfium/dist/index.d.ts` 的完整导出表也没有读取 catalog `/Metadata`
stream 的能力。不能以 `getMetadata` 当作 `read_pdf_metadata` 的完整替代。
上游也将 XMP 与 Info 作为独立内容讨论；这只是旁证，判断以安装版本的 API 为准。
([上游 XMP 议题](https://github.com/embedpdf/embed-pdf-viewer/issues/673))

**首页布局不能直接互换。** `getPageTextRuns` 返回文本、bbox、字体等，但没有 MuPDF 的
`block_index` 或 `direction`；`getPageGlyphs` 也没有角度字段。
低层绑定确有 `FPDFText_GetCharAngle`，要精确保留现有标识符规则，需另外实现底层读取、
分行分块及坐标转换，并运行现有标识符 fixture。`getPageTextRuns` 还逐字查询字体和颜色，
用于仅需位置的导入探索会增加无关工作。`getPageGeometry` 更合适作为探索性成本样本，
但仍不等价于已有标识符实现。
([PDFium 官方文字 API](https://pdfium.googlesource.com/pdfium/+/main/public/fpdf_text.h))

因此本轮能测出完整业务能力的保守方案是：**客户端负责全文、CropBox 和 PNG，服务端保留
原有 `extract_pdf_lookup_identifier` 及必要的容器校验**。前端额外采集 Info/首页几何/链接
可用于估算未来替换成本；应明确写为探索性结果，不能声称已经实现纯前端全等。
不建议为一次粗测临时拼一个仅识别简单 PDF 的 XMP 正则解析器。

## CropBox 语义核对

`PdfPageBoxes` 明确采用未旋转 PDF user space；`readPageBoxes` 将 native `FS_RECTF`
的 `left,top,right,bottom` 直接读成数值，不经过 viewer 顶左坐标。
官方 2.14.4 变更说明：`EPDF_GetPageBoxByIndex` 不加载或解析页内容，MediaBox 解析
page-tree inheritance，缺失 CropBox 时回退 MediaBox；未声明的 Bleed/Trim/Art 返回失败。
2.9.1 已修复 inherited MediaBox/CropBox 的 normalized page-size 读取。
([官方 PDFium changelog](https://github.com/embedpdf/embed-pdf-viewer/blob/v2/packages/pdfium/CHANGELOG.md),
[页原点修复 PR](https://github.com/embedpdf/embed-pdf-viewer/pull/658))

这与后端 `pdf_crop_box` 目标坐标系一致，普通有效 PDF 可以映射为
`[crop.left,crop.bottom,crop.right,crop.top]`。但这是语义核对，尚不能代替 fixture 实测：
非零或负 MediaBox 原点、继承 CropBox、旋转、`UserUnit`、越界或逆序矩形、损坏页树的容错
可能不同。应逐文件对比后端 geometry，至少检查已有
`test_geometry_preserves_pdf_crop_box_across_rotation` 所代表的场景。

## 资源计量中容易漏掉的成本

本地发布实现的观察：

- `RemoteExecutor.send` 使用 `worker.postMessage(request)`，没有 transfer list；
  `openDocumentBuffer` 随后 `malloc(fileBytes)` 并 `HEAPU8.set`。主线程 ArrayBuffer、
  worker 的 structured clone、WASM 文件副本可能同时存在，故不能只看 JS heap。
- 单个 engine 只有一个 PDFium worker；队列默认并发 1。`Promise.all` 并不会增加 PDF
  解析核心。多个 engine 才有多个 WASM 实例，也增加固定内存。
- page cache 默认 TTL 5 秒、最多 50 页；批处理每个文件结束后必须 `closeDocument`。
  释放 native 对象并不保证 WASM linear memory 或 OS RSS 立即缩小。
- 安装的 `pdfium.wasm` 为 **4,646,932 字节**。冷启动还含 worker JS、下载、编译、
  初始化；热测与冷测必须分开。默认字体 fallback 可能下载字体；本轮应按现有 viewer
  配置关闭，避免混入第三方网络和缺字字体下载成本。
- 全文和 PNG 仍要上传，源 PDF 也仍要持久存储；前端解析不会消除源 PDF 网络量和
  服务端持久化写入。只有业务明确不保留源 PDF 时才可能省掉这一项。

前两项源码分别见本地 `@embedpdf/engines/dist/lib/pdfium/web/worker-engine.js`
和 `pdf-engine-*.js.map`；cache 默认值见 `dist/lib/pdfium/cache.d.ts`。
官方也建议使用 worker 避免阻塞主线程；这只改变执行位置，并不意味着不占客户端 CPU。
([官方 engine 入门](https://www.embedpdf.com/docs/engines/introduction))

比较时应把“PDF 引擎测量”“上传和服务端接收”“Provider/数据库持久工作”分别报告。
同机浏览器和 Python 只能估计成本转移，无法模拟低端手机与独立云服务器的实际端到端时间。
OS 物理磁盘 IO、缓存命中、逻辑读取字节、网络字节也应分别命名，不能把文件大小当成实测磁盘读取。
