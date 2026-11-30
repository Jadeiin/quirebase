# Library 作者多选与 search_items 简化评估

研究日期：2026-10-28。检查基线：`bdbf0d8c36a8f4a699e9a80e506004c3961e68e5`。
一手来源为本仓库源码、测试、已接受 ADR，以及本机 FastAPI 0.162.0、Pydantic 2.14.1
的最小行为探针。本文区分基线行为和本轮建议；实施结果以当前源码及架构契约为准。

## 结论

可以适当简化，最有价值的是让 `search_library` 直接接收已有的 `LibraryFilter`，
删除 HTTP 筛选对象的逐字段展开及业务入口的再次组装。作者多选用一个结构化姓名条件集合，
每个姓名条件使用独立 Contributor `EXISTS`，并以 AND 组合；保留其它过滤条件。
这两项集中修改 Library 的筛选接口，不需要新建查询框架、持久化作者实体或数据库迁移。
依据：[基线业务入口][baseline-catalog]、[HTTP 入口][baseline-http]、[领域术语][glossary]。

作者多选采用用户明确要求的 AND：选择 A、B 后只返回同时包含 A 和 B 的 Item。
作者、关键词和类型候选均继续描述筛选后的当前结果页；可继续选择共同署名者。
无需移除精确作者条件，也无需另算未筛选作者候选。此前 OR 假设及相关候选设计已纠正。
[候选查询][baseline-facets]、[页面契约][baseline-contract]。

本轮已落地：`search_library` 直接接收 `LibraryFilter`，结构化作者条件集中在
[`library/filters.py`](../../src/quirebase/library/filters.py)。HTTP 通过
[`LibrarySearchQuery`](../../src/quirebase/web/api/library_schemas.py) 统一声明筛选、分页和排序；
`authors: Json[tuple[AuthorFilter, ...]]` 交给 FastAPI/Pydantic 解析和定位错误，已删除手动
`validate_json` 与异常转换。作者候选保留全部精确作者条件，已选作者通过独立筛选标签保留和移除。
前端 URL、saved views、预览与返回链接保存完整作者集合；HTTP、MCP 和真实后端浏览器流程
已验证。两条列表读取路径均校验分页；聚合查询进一步提取仍留作后续权衡。

## 当前调用链与职责

```text
Library URL / 查询状态
  → GET /workspaces/{workspace_id}/items
  → Web library_filters：HTTP 解析，构造 LibraryFilter
  → Web search_items：展开 LibraryFilter
  → Library search_library：再次构造 LibraryFilter
  → _library_query：Workspace/Project/Import Batch 检查与全部谓词
  → _ordered_library_query：排序、空值位置、Item.id 稳定次序
  → Core select_page：过滤后总数 + 分页读取
  → item_summary / item_search_view：响应摘要
```

`get_library_facets` 已经直接接收 `LibraryFilter`，并复用 `_library_query` 和
`_ordered_library_query`；作者补全也复用 `_library_query`，但只传 Project 范围。
生产代码中 `search_library` 的直接调用入口是 Web 的 `search_items`，其余直接调用主要在测试。
因此，把业务入口收敛到筛选值对象能删除明确的往返转换，而不会迫使多个生产调用者重新理解
筛选内部实现。[业务入口][baseline-catalog]、[facets][baseline-facets]、
[作者补全][authors]、[前端请求][queries]、[分页机制][persistence]、[摘要投影][summary]。

Library 应继续拥有授权、过滤组合和元数据语义；Web 保留 JSON/Query 解析与响应格式转换；
Search adapter 只提供 SQLite/PostgreSQL 的全文投影。这符合
[ADR 0002][adr-modules]、[Module policy][modules] 与 [ADR 0012][adr-http]。
不能为了省去参数映射，把 FastAPI `Query` 或 HTTP 请求模型直接放进 Library。

## 作者条件的数据形状与 SQL 语义

推荐一个 Query 字段 `authors`，其值为 JSON 编码的姓名条件数组。例如：

```json
[
  {"last_name": "Smith", "first_name": "John"},
  {"last_name": "研究 Council & Co.", "first_name": ""}
]
```

业务侧使用不可变的结构化值，例如 `tuple[AuthorFilter, ...]`，姓名条件保留以下区别：

| 值 | 意义 |
| --- | --- |
| 未提供作者集合或空集合 | 没有精确作者限制 |
| `first_name: "John"` | 精确比较 family / given 两个值 |
| `first_name: ""` | 精确选择没有 given 部分的署名，包括机构、单字段姓名 |
| `first_name` 缺省或 `null` | 只限制 family / literal 值；保留基线已有的按姓精确筛选能力 |

原始精确值不能只在请求侧做 `trim` 或大小写归一化。Contributor 的展示名与筛选值分开，
`first_name: ""` 也不能按“无值”删除。分号、百分号、下划线、中文和 `&` 都是合法姓名内容，
因此不应使用分隔符拆姓名，也不应使用两个位置关联的数组。
[基线姓名投影及谓词][baseline-json]、[署名摘要投影][summary]、[精确值回归测试][baseline-tests]。

选择多位作者的语义为：

```text
其它条件
AND 对每个所选姓名：
    EXISTS 一个 Contributor：
        roles 包含 Author
        AND 此 Contributor 满足该姓名条件
        AND（没有 author 文本，或此 Contributor 符合 author 文本）
```

每个姓名条件各自匹配一个 Author credit，再对这些存在条件取 AND。不能把所有姓名条件
放在同一个 Contributor 上要求同时相等，也不能改成 OR。重复姓名先去重；同一个 credit
可以满足重叠的仅姓和完整姓名条件。`EXISTS` 避免共同署名或重复署名造成 Item 重复和总数膨胀。
作者文本与每个精确姓名仍需匹配同一 credit，防止跨署名误配。
[谓词实现][baseline-json]、[combined-author-cross-credits 等测试][baseline-tests]。

署名是 record-local credit，姓名匹配不建立共享研究者身份。数组元素无需新增 Author ID，
也无需拆出共享作者表；那会引入本任务没有提出的身份、合并及生命周期问题。
[Contributor 定义][glossary]、[Commonmeta 决策][adr-work]。

## HTTP 表示的本机探针

本机框架版本下，不能仅凭 Python 类型可表达就假设 Query 参数可用。使用一个临时
FastAPI 应用、`httpx2.AsyncClient` + `ASGITransport`，以及 `FastMCP.from_fastapi` +
内存 `Client.call_tool` 验证了以下形状；没有连接外部服务，也没有修改生产代码。

| 形状 | 实测结果 |
| --- | --- |
| 直接参数 `Annotated[Json[list[AuthorFilter]], Query()]` | 路由注册时报 `AssertionError: Query parameter 'authors' must be one of the supported types` |
| 直接参数 `Annotated[list[Json[AuthorFilter]], Query()]` | 同上 |
| Query 模型字段 `authors: Json[list[AuthorFilter]] = '[]'`，整个模型放入 `Query()` | 非空作者数组 HTTP 200，正确解析为结构化姓名；生成的 MCP tool 接收 JSON 字符串并成功调用 |
| Query 模型字段 `Json[tuple[AuthorFilter, ...]]`，`Field(default="[]", validate_default=True)` | 缺省、空数组、多个作者正常；自动生成嵌套 schema 与 Query 422 |
| Query 模型字段 `Json[tuple[AuthorFilter, ...]] \| None` | 本轮实施探针遇到列表提取后 `json_type` 422，不能与上一形状等同 |
| 字符串 Query + `TypeAdapter.validate_json`，捕获错误并转为 `RequestValidationError` | 非空作者、空集合、未提供均 HTTP 200；错误字段类型和非法 JSON 返回 Query 422 |

当前采用的原生模型形状如下，直接产生业务需要的不可变作者集合：

```python
@dataclass(frozen=True)
class AuthorFilter:
    last_name: str
    first_name: str | None = None


class LibraryQuery(BaseModel):
    authors: Json[tuple[AuthorFilter, ...]] = Field(default="[]", validate_default=True)


@app.get("/items")
async def items(filters: Annotated[LibraryQuery, Query()]):
    return filters.authors
```

对 `authors='[{"last_name":"研究 & Council","first_name":""}]'`，HTTP 与生成的
MCP tool 均返回正确姓名值。OpenAPI 参数类型仍是 **string**，附带
`contentMediaType: application/json` 与数组 `contentSchema`；MCP 调用者也需发送 JSON
字符串，而不是直接发送对象数组。FastMCP 的调用结果证明这条字符串通路可执行，不证明
所有客户端都会展示或解析嵌套 `contentSchema`。
补测两种可用形状的空集合、未提供参数、仅姓条件均成功；`last_name: 12` 与损坏 JSON
均返回 HTTP 422。当前模型原生定位嵌套错误，例如
`["query", "authors", 0, "first_name"]`。缺省、`authors=` 或 `authors=[]` 均表示无精确作者限制；
空字符串由 FastAPI 的序列参数提取规则视为未提供，损坏 JSON 及错误字段类型仍被拒绝。
JSON 编码的默认值 `"[]"` 配合 `validate_default=True`，保证直接构造模型时同样得到 tuple。

原因可在本机 `fastapi/dependencies/utils.py:806–829` 核对：`_is_json_field` 仅识别
field metadata 顶层的 `Json`，以此避免 `MultiDict.getlist`；union 包裹后的字段可能走
列表提取。直接复杂 Query 参数还有该文件 `analyze_param` 的标量/序列形状检查。
这些是所测版本和注解形状的结论，不应推广为所有 FastAPI 版本的限制。

实现选择了非 optional 的 `Json[tuple[...]]` Query 模型；无需自定义 validator、JSON 解析器或
手工构造 `RequestValidationError`。这是 FastAPI 的 [Query Parameter Models][query-model-docs]
与 Pydantic 的 [Json 类型][json-type-docs] 组合；[默认值校验][default-validation-docs] 保证默认集合
也遵循该类型。模型通过显式 `to_filters()` 适配业务值，Library 不依赖 HTTP 请求模型。

实际检查还发现 FastMCP 在 `contentSchema` 内保留 `#/components/schemas/...`，但工具根节点没有
OpenAPI components，导致完整工具 schema 出现悬空引用。MCP 现有转换处将残留引用转换为
`#/$defs/...`，合入该操作所需定义，再由原生 `compress_schema` 清理未用定义；不展开 schema，
不改变作者 Query 字符串和实际调用路径。OpenAPI、生成类型、Query 422、独立工具 schema
以及真实 MCP 调用均覆盖。[MCP 生成器][mcp]、[ADR 0004][adr-mcp]、
[现有 schema 合约测试][mcp-tests]。

## 可直接做的简化与需另行权衡的方向

| 方向 | 判断与原因 |
| --- | --- |
| `search_library(..., filters=LibraryFilter(), *, limit, offset, sort, direction)` | 优先做；删除现有值对象展开/重建，并与 facets 接口一致 |
| 精确姓名双参数 → `authors` 结构化集合 | 本次功能需要；直接表达作者条件的 AND，避免平行数组错配 |
| 两条读路径共用分页校验 | 可顺手做；基线 facets 验证 `1 <= limit <= 100`、`offset >= 0`，search_library 依靠 HTTP 校验，直接业务调用缺少同样保护 |
| 所有 HTTP 筛选字段收敛为 Web Query 模型 | 已做；筛选、分页、排序共用一个声明，保留 Web → Library 的显式适配 |
| 抽取 facets / 作者补全的分组署名查询 | 有少量重复，但先等本轮作者候选语义确定；只有能集中 family/given/display 分桶规则时才值得提取私有构建函数 |
| 合并 `/items` 与 `/items/facets` | 暂不做；UI 只在展开筛选时加载 facets，默认列表请求没有必要支付所有聚合成本 |
| 用 `search_index.search()` 取代 `matching_item_ids()` | 不可直接替换；前者有排名与默认 200 条上限，后者返回数据库侧无上限集合，再与授权和元数据条件组合 |
| 为筛选增加 Repository / Query service 层 | 无必要；当前 `_library_query` 已集中授权与过滤，增加转发层不会隐藏额外复杂度 |
| 删除现有文本搜索、组织条件或改成任意过滤 DSL | 本次无证据支持；各条件有独立用途与权限语义，隐藏到通用字符串会增加调用者知识负担 |

分页差异见 [业务入口][baseline-catalog]、[facets 校验][baseline-facets]。
署名分组重复见 [作者补全][authors] 与 [facets][baseline-facets]。
按需加载、结果缓存键及错误收敛见 [前端请求][queries] 和 [页面契约][baseline-contract]。
两种全文接口的语义见 [Search protocol][search-protocol]、[SQLite][sqlite]、[PostgreSQL][postgres]；
`matching_item_ids` 使用 `UNION` 合并元数据和 PDF 命中，避免同一 Item 因多个 File Revision 重复。

## 作者候选契约与验证重点

保留“当前真实结果页作者”候选，用户继续选中作者时得到共同署名者的交集。
作者候选、关键词和类型均应用完整筛选、排序及分页规则，不另建排除作者条件的候选查询。
已选作者不在结果页时，仍可通过独立筛选标签取消。作者条件变化重置结果分页，保留其它
筛选、排序、page size、preview 和返回上下文。
[候选查询][baseline-facets]、[URL 状态实现][filters]。

验证应集中在现有业务、HTTP 和 UI seams：

- 真实 SQLite/PostgreSQL 数据上验证所有所选作者 AND、其它条件 AND、跨 Contributor 不误配、
  机构/单字段名/仅姓条件，以及共同署名只计一个 Item。
- 结果和候选同时验证 Workspace/Project 可见性及已提交 Import Batch 限制，
  不让扩大候选集合绕过授权。[授权测试][baseline-tests]、[Import Batch 测试][import-tests]。
- Query 非法 JSON、错误字段类型、有效空数组和未提供值应有明确 HTTP 合约；
  更新 OpenAPI TypeScript 类型，并实际调用一次 MCP 作者多选。
- UI 验证点选添加、再次点选取消、单个已选条件移除、清空、刷新/浏览器历史、
  saved views 和 Item 返回链接；跨不同作者的连续选择应有一条端到端验证。

本研究没有运行仓库完整回归，也没有测量查询延迟或吞吐量。多个作者 `EXISTS` 的
实际成本仍需按真实数据量与执行计划衡量；
本文结论是接口复杂度和行为正确性判断。

[baseline-catalog]: https://github.com/Jadeiin/quirebase/blob/bdbf0d8c36a8f4a699e9a80e506004c3961e68e5/src/quirebase/library/catalog.py
[baseline-http]: https://github.com/Jadeiin/quirebase/blob/bdbf0d8c36a8f4a699e9a80e506004c3961e68e5/src/quirebase/web/api/library.py
[baseline-facets]: https://github.com/Jadeiin/quirebase/blob/bdbf0d8c36a8f4a699e9a80e506004c3961e68e5/src/quirebase/library/facets.py
[baseline-json]: https://github.com/Jadeiin/quirebase/blob/bdbf0d8c36a8f4a699e9a80e506004c3961e68e5/src/quirebase/library/_json_queries.py
[baseline-contract]: https://github.com/Jadeiin/quirebase/blob/bdbf0d8c36a8f4a699e9a80e506004c3961e68e5/docs/architecture/application-http-boundary.md#application-and-protocol-contract
[baseline-tests]: https://github.com/Jadeiin/quirebase/blob/bdbf0d8c36a8f4a699e9a80e506004c3961e68e5/tests/test_facets.py
[glossary]: ../../GLOSSARY.md
[modules]: ../architecture/modules.md
[adr-modules]: ../adr/0002-business-capability-modular-monolith.md
[adr-http]: ../adr/0012-svelte-application-and-http-boundary.md
[adr-work]: ../adr/0015-commonmeta-work-and-duplicate-suggestions.md
[adr-mcp]: ../adr/0004-research-intelligence-mcp-and-agent.md
[authors]: ../../src/quirebase/library/authors.py
[author-http]: ../../src/quirebase/web/api/items.py
[queries]: ../../frontend/src/lib/features/library/queries.ts
[filters]: ../../frontend/src/lib/features/library/filters.ts
[persistence]: ../../src/quirebase/core/persistence.py
[summary]: ../../src/quirebase/library/_metadata.py
[search-protocol]: ../../src/quirebase/search/protocol.py
[sqlite]: ../../src/quirebase/search/sqlite.py
[postgres]: ../../src/quirebase/search/postgres.py
[mcp]: ../../src/quirebase/mcp/server.py
[mcp-tests]: ../../tests/test_mcp.py
[import-tests]: ../../tests/test_import_library.py
[query-model-docs]: https://fastapi.tiangolo.com/tutorial/query-param-models/
[json-type-docs]: https://docs.pydantic.dev/latest/api/types/#pydantic.types.Json
[default-validation-docs]: https://docs.pydantic.dev/latest/concepts/fields/#validate-default-values
