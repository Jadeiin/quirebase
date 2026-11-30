# Object Store materialize 与 streaming body 的适用边界

研究日期：2026-10-27。代码基线：`f908da0`。
核对版本：obstore 0.12.0、PyMuPDF 2.0、Advanced Alchemy 1.12.0、
FastAPI 0.162.0、Starlette 1.10.0、AnyIO 4.15.1、stream-zip 0.0.84。
本文为研究结论，不改变业务实现或已接受的架构决策。

## 结论

**现有 6 处业务 `materialize()` 调用都不能直接替换为 streaming body：它们最终都调用
PyMuPDF，而 PyMuPDF 2.0 的 Python 接口不接受异步流或任意 seekable reader。**
可以改成“完整下载到内存，再解析”，但这仍是全量缓冲；它省去的是 S3 输入临时文件的
写入和后续文件访问，不会让 PDF 解析随下载逐块开始，也不会减少这次全量下载的网络字节。
本地后端的 `materialize()` 已直接返回原文件路径，没有临时复制可省。
依据：[当前实现](../../src/quirebase/core/storage.py#L259)、[PyMuPDF 输入接口][pymupdf-open]。

建议保留目前的分工：

- 文件转发、Range 下载、未修改的 ZIP 成员：使用 streaming body；当前已经如此。
- 本地 PDF 处理：继续使用原文件路径。
- S3 上的大 PDF、内存有限或并发较高的处理：继续使用 scoped temporary file。
- S3 上的小 PDF、临时盘开销明显且有明确内存预算时：可评估完整内存缓冲，作为有阈值的优化。
- 仅读第一页的场景：远程随机读取有潜在价值，但 obstore 的 seekable reader 不能直接交给
  当前 PyMuPDF；需要单独验证解析器接口与 Range 访问方案。

这也符合已接受的 [ADR 0007](../adr/0007-obstore-object-data-plane.md#decision)：
HTTP/ZIP 使用流，PyMuPDF 使用本地原路径或 S3 临时下载。若调整 PDF 输入策略，应同步该决策。

## 当前数据路径和全部调用点

[`ObjectResponse.body`](../../src/quirebase/core/storage.py#L74) 的类型是
`AsyncIterable[bytes]`，由 [`ObjectStore.get()`](../../src/quirebase/core/storage.py#L229)
暴露 obstore 的 `GetResult` 或 `BytesStream`。
`materialize()` 在非本地后端上已经逐块消费这个 body、写入临时文件，下载结束后才交出路径；
退出 context 时删除临时文件。它没有先把完整对象放进 Python `bytes`。
本地分支只检查原文件存在并返回路径，不调用 `get()`。

| 调用点 | 实际用途 | 能否直接使用 body | 有意义的替代方案 |
| --- | --- | --- | --- |
| [`documents/revisions.py:125`](../../src/quirebase/documents/revisions.py#L123) | 暂存 PDF 的结构、密码及页数检查 | 不能；`validate_pdf_container()` 调用 `pymupdf.open(path)` | 小文件完整缓冲；或另行设计上传时校验与存储的协调 |
| [`documents/workflows.py:205`](../../src/quirebase/documents/workflows.py#L194) | 结构校验、全文/几何提取、缩略图 | 不能；三个处理函数各自打开 PDF | 保留一次 materialize 后复用；另行评估一次打开 Document 完成三项工作 |
| [`library/imports.py:550`](../../src/quirebase/library/imports.py#L546) | DOI/arXiv 标识符提取 | 不能；调用链到 `read_pdf_metadata()`，读取文档元数据及第一页布局、链接 | 小文件缓冲；有随机访问能力的解析器适配属于更大范围研究 |
| [`documents/bundles.py:227`](../../src/quirebase/documents/bundles.py#L204) | ZIP 内有可导出批注的 PDF | 不能；先修改 PDF，再生成成员内容 | 输入可完整缓冲；输出仍需生成，不是原字节转发 |
| [`documents/bundles.py:528`](../../src/quirebase/documents/bundles.py#L486) | 单个带批注 PDF 下载 | 同上 | 输入完整缓冲；大文件仍宜使用路径 |
| [`documents/workflows.py:664`](../../src/quirebase/documents/workflows.py#L588) | 持久化 Annotation Export Artifact | 同上；生成文件后还要上传对象存储 | 输入、输出分别评估缓冲；保留对象身份与 durable step 语义 |

`_inspect_pdf_object()` 的三次 `pymupdf.open()` **共用一次 materialize**，不等于三次 S3
下载。[校验、全文提取、元数据、缩略图实现](../../src/quirebase/documents/pdf.py#L101)
均以 `Path` 为入口；[批注导出](../../src/quirebase/documents/pdf.py#L203)
通过 `document.save(output, garbage=4, deflate=True)` 生成新文件。

已经使用 streaming 的路径包括：

- [普通 PDF 与单段 HTTP Range 响应](../../src/quirebase/web/api/documents.py#L131)。
- [无实际可导出批注的 PDF ZIP 成员](../../src/quirebase/documents/bundles.py#L221)，以及
  [Attachment ZIP 成员](../../src/quirebase/documents/bundles.py#L313)。
- [无批注的单 PDF 导出](../../src/quirebase/documents/bundles.py#L550)。

因此，即使传入 `include_annotations=True`，如果筛选后没有批注，相关 bundle/单 PDF
导出仍会直接传输原 body，无需额外优化为 streaming。

## “stream”在这几个接口里的不同含义

### 异步 body：真正的逐块消费

obstore `GetResult` 可以异步迭代；`BytesStream` 是逐块读取接口。
适合转发、流式上传、摘要计算、ZIP 成员压缩等能按顺序消费数据的操作。
但它不是可随意重放、seek 或供多个解析阶段共同使用的完整文件。
上游接口与默认行为见 [GetResult/BytesStream][obstore-get]。

当前版本 `GetResult.__aiter__()` 默认使用 **10 MiB 最小块大小**；
`ObjectStore.get(chunk_size=...)` 实际把参数传成 `min_chunk_size`，不是硬性最大值。
因此 streaming 的内存应按传输块、SDK 缓冲及下游缓冲计算，不能宣称固定为 64 KiB 或严格
不超过指定 `chunk_size`。小对象也可能到接近完整下载时才交出第一块。
来源：obstore 0.12.0 随包 `_get.pyi:217–239` 与 [官方接口][obstore-get]。

### PyMuPDF stream：完整内存区域

[`Document(..., stream=...)`][pymupdf-open] 接受内存中的文档。
本机 2.0 源码 `pymupdf/__init__.py:2967–2994` 的行为为：

- `bytes`、`memoryview`：接受。
- `bytearray`：转换成 `bytes`。
- `io.BytesIO`：调用 `getvalue()` 取得完整内容。
- 其他类型：抛出 `TypeError`。

随后调用 MuPDF 的 `fz_open_memory()`，并在 Document 上保留输入引用。
所以把 `response.body` 传给 `stream=` 不成立；用 `BytesIO` 包装也需要先收齐完整 PDF。
把各块收进列表再 `b"".join(...)`，会在合并时同时持有分块和完整结果，增加峰值内存。

obstore 的 `GetResult.bytes_async()` 返回实现 buffer protocol 的 `obstore.Bytes`。
探针确认 `memoryview(await result.bytes_async())` 可被 PyMuPDF 2.0 接收；
这有机会避免再转换成 Python `bytes` 的那份复制，但仍然完整保有输入，且不代表整个解析流程
零复制。当前 Core facade 不暴露该方法；若采用，应在 Core 内提供中性缓冲接口，遵守
[只有 Core storage 导入 obstore 的边界](../../pyproject.toml#L393)，不让业务模块访问 `_store`。

### seekable reader：远程按范围读取，但不是现成替代品

obstore 提供 [`open_reader()` / `ReadableFile`][obstore-reader]，内部使用 `get_range`
填充缓存，seek 时清空缓存，默认缓存 1 MiB。然而 PyMuPDF 2.0 的上述构造器类型检查不接受
它，也不接受一般 `BufferedRandom` 作为 `stream=`。只增加 `read/seek/tell` 包装不够。

对于未来接受此类 reader 的解析器，Range 访问可能降低“只取元数据、第一页或少数页面”的
下载量；代价是更多请求、往返延迟和缓存设计。上游明确提示远程 reader 会受首字节延迟影响，
顺序扫描更适合 `get()`，多段读取可考虑 `get_ranges()`。
仅读第一页也不能直接等同于只下载文件头；当前 `read_pdf_metadata()` 仍通过完整文档接口
取得 XMP、布局与链接。[当前调用链](../../src/quirebase/library/identifiers.py#L129)。

## 不同条件下的优劣

下表中的“大/小”和“并发高/低”应以部署内存预算和真实文件分布确定，当前尚无基准支持
设定一个通用大小阈值。

| 条件 | 建议 | 优点 | 代价或限制 |
| --- | --- | --- | --- |
| LocalStore，任何现有 PDF 处理 | 原路径 materialize | 不复制、不经对象流回读，保留 PDF 文件访问接口 | 路径只在约定作用域使用；对象保护仍由生命周期规则负责 |
| S3，小 PDF，低并发，内存富余 | 可评估完整缓冲 | 可省输入临时文件写入和文件管理；支持受控 buffer 复用 | 需要完整下载；输入至少 O(S) 内存；需改 PDF helper 接口 |
| S3，大 PDF、扫描件或内存紧张 | 临时文件 materialize | 不强制把完整输入长期留在应用缓冲中；同一路径可重复打开 | 需要临时空间和 I/O；仍有 SDK 分块与 PDF 解析内存 |
| S3，多请求/多工作流同时解析 | 优先临时文件；缓冲须有总预算 | 降低完整输入缓冲随并发累加的压力 | 磁盘占用也随活动文件累计；只设单文件阈值不够 |
| 普通下载、附件转发、无批注 ZIP | streaming body | 无完整输入临时文件，可逐块向下游发送并产生反压 | 长时间持有上游响应；中途失败可能只留下不完整下载 |
| 带批注 PDF、带批注 ZIP | 随机访问输入 + 生成输出 | 保持当前修改 PDF 的完整语义 | 替换输入落盘不能自动消除输出临时文件或变成渐进 PDF 输出 |
| 只要元数据/第一页 | 当前仍用路径，或小文件完整缓冲 | 与当前 PyMuPDF 直接兼容 | 真正节省网络字节需另一种 Range/解析器集成，不能只换 body |
| 临时盘很慢、空间不足 | 受预算限制的内存缓冲值得验证 | 把输入存储成本移到 RAM | 可能把磁盘瓶颈换成 OOM；若临时目录在 tmpfs，原方案本身也占内存 |
| S3 与客户端速度差很大 | 评估签名下载、timeout 和块大小 | 原文件签名下载可减少应用代理开销 | 签名不适用于尚未生成的带批注文件；需符合现有授权及部署条件 |

这里的临时文件只限制**输入存储方式**，不保证整个处理恒定内存：全文字符串、页面几何、
解压资源和缩略图仍会额外占用内存。
当前默认 `max_pdf_bytes` 为 250 MiB；若完整缓冲 4 个达到此大小的输入，仅输入内容就约
1 GiB，尚未计算转换复制、SDK、文本、图像及其他请求。
这只是容量计算，不代表所有路径并发都等于 4：Documents 队列为每 worker 2、全局 4，
Import 队列全局 2，而 HTTP 及其他队列还可能同时活动。
来源：[大小配置](../../src/quirebase/core/config.py#L31)、
[队列配置](../../src/quirebase/core/workflows.py#L523)。

## 延迟、重试与资源生命周期

**解析开始时间。** 当前 S3 materialize 和完整缓冲都必须等输入完整到达。
缓冲能否更快取决于临时文件开销、下载速度、复制和解析成本，不能仅据“没有落盘”推导
总体性能收益。路径方案也不等于每次解析都必然重新从物理盘读取完整文件。

**慢消费者与 timeout。** 当前 S3 配置 `client_options.timeout="5m"`。
obstore 的 overall timeout 从连接开始持续到 response body 完成，`BytesStream` 文档也明确
提示必须在 timeout 内取完最后一块。直接转发时，下游速度可能延长上游响应的存活时间；
先下载临时文件则能把上游下载与之后的慢速下游传输分开，但代价是等待与存储。
这不意味着应该把所有下载改成 materialize；原文件可优先考虑现有的
[`sign_download()`](../../src/quirebase/core/storage.py#L195)，并按部署验证超时策略。
来源：[timeout 定义][obstore-timeout]、[BytesStream 提示][obstore-get]、
[当前 S3 配置](../../src/quirebase/core/storage.py#L129)。

**中途失败。** body 是一次性的读取资源；发生部分读取后失败，不能靠再次遍历同一个
body 保证从头重试，应重新 `get(key)`。目前 materialize 不提供下载续传或持久缓存：
当前 scope 的临时文件会清理，step 再执行时重新获取对象。
已经完成并 checkpoint 的操作由 DBOS 恢复；输入流、本地临时路径不应成为 durable 参数。
依据：[ADR 0008](../adr/0008-dbos-workflows-and-owned-uuid-objects.md)、
[对象生命周期与恢复契约](../architecture/object-lifecycle.md#upload-and-processing)。

**取消。** ZIP 当前有专门的
[`_bridge()` / `_ActiveReads`](../../src/quirebase/documents/bundles.py#L108)
和 [`_zip_body()`](../../src/quirebase/documents/bundles.py#L339)，跟踪读取任务并在取消时
关闭具备 `aclose` 的迭代器。这不能推导为每个 obstore 原生 body 都有 `aclose`；
0.12.0 的 `GetResult`、`BytesStream` 没有公开此方法。
任何替换方案都应核对未读完响应、取消和异常时的所有权，而不是只验证成功读完。

PDF 校验还存在后台线程的资源寿命：取消 await 不会自动终止已经运行的同步解析。
[`stage_pdf()`](../../src/quirebase/documents/revisions.py#L123) 已等待校验任务停止后再清理源对象。
改成内存输入仍需保证输入 buffer 在解析结束前有效，不能去掉这类等待和清理协议。
另有独立限制：[PyMuPDF 官方不支持多线程并发使用][pymupdf-processes]；
现有 `asyncio.to_thread()` 的执行策略值得单独评估，切换 path/buffer 不能解决该问题。

## 更值得优先验证的优化

1. **减少同一检查内的重复打开。** `_inspect_pdf_object()` 一次下载后依次校验、提取和
   生成缩略图，但分别打开 Document。可以测量统一一次打开、串行完成这些工作的收益；
   它不要求完整输入缓冲，也不应跨线程共享同一个 Document。
2. **衡量 PDF Import 的跨阶段重复下载。** 当前 S3 导入成功且被确认的文件，正常路径可
   在暂存校验、标识符提取、确认后的 Revision inspection 三个阶段分别完整下载。
   改用 bytes 仍会下载三次。若网络是瓶颈，应研究哪些结果可在保留 durable、权限及确认
   语义的前提下复用，而不是只更换缓冲介质。
   来源：[暂存循环](../../src/quirebase/library/imports.py#L424)、
   [标识符提取](../../src/quirebase/library/imports.py#L546)、
   [确认附加时入队检查](../../src/quirebase/documents/revisions.py#L192)。
   其中单个 Import preparation 内逐文件提取是顺序执行；不能把每批最多 50 个文件当成
   50 个同时缓冲。[工作流循环](../../src/quirebase/library/workflows.py#L306)。
3. **若临时盘确为瓶颈，增加有界小对象缓冲。** 保留 local path 与大文件 temp fallback；
   大小检查覆盖实际累计字节，不只相信 HEAD；同时限制进程内所有活动 buffer 总量。
   缓冲能力应留在 Core，PDF source 的 path/buffer 适配留在 Documents。
4. **先测再选阈值。** 比较本地、S3 同区、远端 S3；小论文、含图 PDF、接近 250 MiB 的
   扫描件；单任务与混合 HTTP/worker 并发。记录端到端耗时、首个输出字节、RSS 峰值、
   临时空间、网络字节及 GET 次数，并覆盖损坏文件、加密文件、取消、断流和 step 重试。

## 验证记录与边界

本次执行了行为探针与现有相关测试，没有连接真实 S3，也没有测量生产网络或性能收益。

| 验证 | 结果 |
| --- | --- |
| LocalStore 的 `materialize()` 统计 `get()` 次数 | 0；返回原路径，退出后源文件仍存在 |
| 不设置 `local_root` 的 ObjectStore，底层仍为 LocalStore | 进入非本地下载分支，调用一次 `get()`；返回新临时文件；正常退出和受控异常均删除临时文件、保留源文件。仅验证分支语义，不等同于 S3 集成 |
| 生成一页有效 PDF，作为 PyMuPDF `stream=` 输入 | `bytes`、`bytearray`、`BytesIO`、`memoryview` 成功；`GetResult`、`BytesStream`、`ReadableFile`、`BufferedRandom`、`obstore.Bytes` 本体均 `TypeError` |
| 完整缓冲后 `memoryview(await result.bytes_async())` | 成功打开一页 PDF；证明内存缓冲可行，不证明渐进解析或零复制 |
| LocalStore 上默认异步读取 25 MiB | 块大小为 10、10、5 MiB；显式最小 4 MiB 时为六块 4 MiB 和一块 1 MiB。不能据此断言所有后端都有相同最大块大小 |
| 对已转换成 stream 的原 `GetResult` 再迭代 | `ValueError: Result has already been disposed.`；不能重放或共享给多个消费者 |

执行命令：

```sh
.venv/bin/pytest -q tests/test_storage.py \
  tests/test_library_bulk_permissions.py::test_streaming_bundle_cancellation_releases_object_stream
```

结果：**14 passed，10 skipped**。跳过项为未配置测试 endpoint/bucket 的 S3 合约测试；
通过项包括本地对象读写、Range、PyMuPDF materialize 和 ZIP 取消释放测试。
没有为本次文档研究添加永久测试或修改业务代码。

## 上游一手来源

官方在线文档使用 `latest` URL；上述结论另与当前环境实际安装的版本源码核对。

- [PyMuPDF Document 构造器][pymupdf-open]；本机源码
  `.venv/lib/python3.14/site-packages/pymupdf/__init__.py:2967–2994`。
- [obstore GetResult / BytesStream][obstore-get]；本机
  `obstore/_get.pyi:178–239,242–264`。
- [obstore Buffered file / ReadableFile][obstore-reader]；本机
  `obstore/_buffered.pyi:14–70`。
- [obstore ClientConfig timeout][obstore-timeout]；本机
  `obstore/_store/_client.pyi:148–157`。
- [PyMuPDF 多进程与线程限制][pymupdf-processes]。

[pymupdf-open]: https://pymupdf.readthedocs.io/en/latest/document.html#Document.__init__
[pymupdf-processes]: https://pymupdf.readthedocs.io/en/latest/recipes-multiprocessing.html
[obstore-get]: https://developmentseed.org/obstore/latest/api/get/
[obstore-reader]: https://developmentseed.org/obstore/latest/api/file/#obstore.ReadableFile
[obstore-timeout]: https://developmentseed.org/obstore/latest/api/store/config/#obstore.store.ClientConfig.timeout
