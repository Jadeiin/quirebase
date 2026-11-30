# FastMCP 的 JSON Schema 类型转换能否替换 Commonmeta 模型

日期：2026-10-25。**技术上可以由同一份 Commonmeta schema 动态构造 Python 类型，但不建议替换当前后端 Work 模型链路。** 锁定版本的 FastMCP 转换器不是现有生成模型的等价实现；实际探针发现校验放宽、URI 改写和嵌套类型信息丢失。其优势主要适用于运行时才知道的工具 schema。当前 Commonmeta 是已锁定、需要静态类型和稳定 HTTP 契约的领域数据。[Q1][Q2][Q3][F1]

本次只读产品代码并运行临时探针，没有增加依赖或修改生产转换。环境为 Python 3.14.5、FastMCP 4.1.0、Pydantic 2.14.1、commonmeta-schema 1.0.1、jsonschema-rs 0.58.6、datamodel-code-generator 0.86.0。结论限定这些版本；没有做性能或内存对照。

2026-10-27 清理复核：保留动态转换器的原始反例；当前 Commonmeta schema 已为 1.0.3、
Commonmeta 为 0.312。本轮没有重跑探针，不能把旧 schema 的案例数当作新版本验证结果。
当前类型与保真契约见[元数据说明](../architecture/item-metadata-json.md)。

## 先区分三种转换

| 层次 | 当前实现 | FastMCP 能替换的范围 |
| --- | --- | --- |
| 官方 JSON Schema → Python 类型 | 构建时由 `datamodel-code-generator` 生成 `work_models.py`，生成的 Work 继承 `WorkContract`。 | 运行时可生成适合 Pydantic `TypeAdapter` 的类型；需要另外适配模型调用方式、校验和序列化，不能直接等价替换。[Q1][Q2][F1] |
| Work 输入校验、JSON 保真与业务写入 | `WorkContract` 调用官方 JSON Schema validator；序列化递归省略未填写的 None；Library 再验证并施加标题、日历日期和大小要求。 | 转换器只提供其支持的类型和约束；不会自动继承这些行为，也不能据此移除官方 validator 或 Library 业务规则。[Q2][Q4] |
| Provider / BibTeX / RIS / CSL ↔ Commonmeta | `commonmeta-py` readers/writers、格式适配及语义保留逻辑。 | 不在其能力内。根据 schema 构造类型不会推导来源字段映射、引用格式或作者角色转换。[Q2][Q3][Q5] |

`work_models.py` 当前约 1,537 行、47,957 字节，是自动生成产物；生成脚本不手写 Commonmeta 字段。替换能省去生成文件、开发依赖和 CI 生成校验步骤，不能表述为省掉了 1,500 行手写领域逻辑。[Q1][Q6]

## FastMCP 实际返回什么

入口是 `fastmcp.utilities.json_schema_type.json_schema_to_type(schema)`，另有带缓存的 `json_schema_to_type_adapter(schema)`。返回类型取决于对象 schema：有属性且 `additionalProperties is True` 时构造动态 `BaseModel`；Commonmeta 的封闭对象 `additionalProperties: false` 走标准库 dataclass 路径。对 Work 的实际输出是 dataclass，不能直接调用现有 `Work.model_validate()` / `.model_dump()`。[F1][F2]

FastAPI 可以使用 dataclass；问题是当前 Work 已作为 Inquiro 公共类型、多个 HTTP 请求/响应模型和 Library 写入入口使用，替换需要改变这些调用及导出契约。[Q4][Q7] `json_schema_to_type` 也没有与当前生成参数等价的自定义基类、`uri=string`、全局 strict 和 extra-forbid 选项。[Q1][F1][F2]

## 同一官方 Work schema 的实测

探针与当前生成脚本一样，从官方 schema 选择 `$defs.work` 及其可达定义，保留本地 `$ref` 上下文。`json_schema_to_type` 和 `TypeAdapter` 构造均成功，根对象仍有 29 个字段。因此问题并非无法识别顶层 `id`、`type`、`title`，而是行为和深层契约发生变化。[Q1][F3]

统一基准为 `{"id":"urn:uuid:00000000-0000-0000-0000-000000000001","type":"Preprint","title":"Example"}`；每项只加入或替换表中字段。用官方 `validate_work`、当前 `Work.model_validate` 和 FastMCP 类型的 `TypeAdapter.validate_python` 分别验证；输出统一 `mode="json", exclude_none=True`，以 JSON 文本比较避免 Python 的 `True == 1` 混淆。

| 输入变体 | 官方校验 / 当前 Work | FastMCP 类型 | 结果影响 |
| --- | --- | --- | --- |
| 最小有效 Work | 通过 / 通过 | 通过 | 保留字段值。 |
| `title: 123` | 拒绝 / 拒绝 | 拒绝 | 控制样本：基本 string 约束仍有效。 |
| 根对象多 `custom_fields` | 拒绝 / 拒绝 | 通过 | 未知字段在输出中被丢弃。 |
| `description: null` | 拒绝 / 拒绝 | 通过 | 显式 null 与未提交字段混淆，排除 None 后消失。 |
| `files[0].size: "12"` | 拒绝 / 拒绝 | 通过 | 字符串被转成整数 12。 |
| `files[0].size: true` | 拒绝 / 拒绝 | 通过 | 布尔值被转成整数 1。 |
| `type: Person` 的 contributor 缺 `person` | 拒绝 / 拒绝 | 通过 | 忽略 discriminator 对应的条件必填。 |
| contributor 的 `person: 123` | 拒绝 / 拒绝 | 通过 | Person 内部类型放宽。 |
| contributor 的 `person: {}` | 拒绝 / 拒绝 | 通过 | Person 的至少一个身份/姓名字段要求丢失。 |
| Person 有 `name`，再多 `secret: 1` | 拒绝 / 拒绝 | 通过 | Person 深层多余字段得以保留。 |
| `funding_references: [{}]` | 拒绝 / 拒绝 | 通过 | 至少一个资助字段要求丢失。 |
| funding 有 `funder_name`，再多 `surprise: 1` | 拒绝 / 拒绝 | 通过 | funding 的对象结构和多余字段限制丢失。 |
| Work `id: "https://EXAMPLE.org"` | 通过且保留 / 同左 | 通过 | 输出改为 `https://example.org/`。 |
| `files[0].url: "https://EXAMPLE.org"` | 通过且保留 / 同左 | 通过 | URL 同样改写。 |
| 完整有效 Person contributor | 通过 / 通过 | 通过 | 该简单对象值可保留。 |

15 个案例中，当前 Work 与官方 validator 的接受/拒绝一致；FastMCP 额外接受了 10 个无效案例，另改写了 2 个有效案例的 URI。这里只是针对已发现差异的探针，不是随机样本，不能据此计算整体失败概率。

临时探针及详细输入/输出位于 `/private/tmp/quirebase-fastmcp-commonmeta-contract-probe.py` 和同名 `.json`。核心路径可以直接复核：

```python
from fastmcp.utilities.json_schema_type import json_schema_to_type
from inquiro.work import work_schema
from pydantic import TypeAdapter

schema = work_schema()
contract = {key: schema[key] for key in ("$schema", "$id", "$defs")}
contract["$ref"] = "#/$defs/work"
adapter = TypeAdapter(json_schema_to_type(contract))
value = adapter.validate_python({
    "id": "https://EXAMPLE.org",
    "type": "Preprint",
    "custom_fields": {},
})
print(adapter.dump_python(value, mode="json", exclude_none=True))
# id 被改写为 https://example.org/，custom_fields 被丢弃。
```

该短例保留全部官方定义，正式探针另外验证了与当前生成脚本一致的可达定义子集，两者都有上述差异。

## 差异对应的源码原因

- **额外字段与 strict：**封闭对象由 `make_dataclass` 构造，没有设置 extra-forbid；数字由 Python `int`/`float` 生成，也没有当前 codegen 的 Strict 类型选项。由 TypeAdapter 验证时会按默认 Pydantic 转换规则处理。[F2][F4]
- **`anyOf` 不是完整的 JSON Schema 交集：**Person、Affiliation、Funding 都是“对象属性 + `anyOf` 内仅 required 列表”。转换器先将 `anyOf` 分支各自转为类型，缺少 `type` 的 `{"required":[...]}` 落为 Any，没有保留旁边的对象属性约束。实际生成 schema 中 `contributor.person` 是 `anyOf: [{}, {"type":"null"}]`，`funding_references.items` 是 `{}`；这也会削弱后续 OpenAPI/TypeScript 的字段信息。[F3]
- **条件必填：**Contributor 的 `if type == Person → then required person → else required organization` 不在转换实现的分支中，单纯生成字段无法覆盖它；现有模型也依赖官方 validator 保住这些规则。[Q2][F3]
- **URI：**`format: uri` 映射为 Pydantic `AnyUrl`；当前生成脚本特意设置 `uri=string`，由官方 validator 检查 URI 合法性并保留原文。二者目标不同，单纯在 FastMCP 类型前保留官方 validator 也不能阻止后续 AnyUrl 改写。[Q1][Q2][F4]

一般能力方面，转换器支持本地 JSON Pointer `$ref`、缓存和部分递归引用；支持 enum/const、基础长度/数字/数组约束。它没有完整实现 `oneOf`、`allOf`、`not`、`if/then/else`，不支持的 regex 会告警后不执行该 pattern。**Commonmeta Work 的上述实测问题主要来自 `anyOf`、条件必填、extra、strict 与 URI；entity 根里的 `oneOf/allOf` 不在 Work 可达子集中，不能拿它们冒充 Work 实际失败的原因。** 当前官方 Work 的 regex 也没有触发降级，未把该一般限制记为实际失败。[F1][F3][F4]

## 优劣与建议

| 方面 | 改用 FastMCP 动态类型 | 保留当前生成模型 |
| --- | --- | --- |
| 生成步骤和产物 | 省去静态模型文件、codegen 开发依赖和生成检查；schema 在运行时变化时更方便。 | 多一个可重复生成步骤和生成产物；schema/产物差异可在代码审查和 CI 中发现。[Q1][Q6] |
| 静态类型 | 运行时函数结果不能直接作为 mypy 可理解的 Work 类型，需额外 stub 或较弱类型声明。 | 已提交类可用于参数注解、字段检查、IDE 导航和重构。静态探针中，生成 Work 可检查 `work.id`，动态赋值作参数注解则报 `valid-type`/`attr-defined`。 |
| 校验和保真 | 基本约束可复用，具体探针存在上述放宽和归一化；仍需官方 validator 及额外适配。 | 官方 validator 保留组合条件与 format 规则，严格生成字段和 serializer 保留当前 JSON 行为。[Q1][Q2] |
| HTTP 契约 | FastAPI 支持 dataclass，但调用方式、嵌套 schema、schema 名称及导出类型需重新核对。 | 当前 Work 直接用于请求和响应，已生成前端类型。[Q3][Q7] |
| 依赖归属 | 应用虽已有 FastMCP，独立 Inquiro 目前没有；替换会让中立元数据包依赖工具框架。 | 运行时保持 Commonmeta/schema/Pydantic/validator，生成器只为开发依赖。[Q1][Q8] |
| 性能 | 有原生 class/TypeAdapter 缓存；增加运行时转换工作。 | 也有 Pydantic 导入建模和 validator 缓存成本。本轮未测两者优劣，不能由生成文件长短推断速度。[Q2][F1] |

**建议继续使用现有生成 Work + 官方 validator。** FastMCP 转换器适合对动态 MCP 工具输入/输出生成临时验证类型；若未来要改 Work 链路，应先提出独立的动态领域类型设计，明确静态类型、URI 原文、条件校验、None 序列化及 OpenAPI 如何保持，再做完整契约对照。仅在外侧加 `BeforeValidator(validate_work)` 能恢复部分拒绝行为，不能同时解决 URI 改写、静态类型和 HTTP schema 缺失，维护工作很可能从生成步骤转移到自定义适配中。

## 一手来源

- [Q1] [Commonmeta 生成脚本](../../scripts/generate-commonmeta-models.py)：Work 可达定义选择、Strict 类型、extra-forbid、URI 字符串、自定义基类、重复生成检查。
- [Q2] [Work 契约与转换](../../packages/inquiro/src/inquiro/work.py)：`WorkContract`、`work_schema`、`_validator`、`validate_work`、`read_work`；官方格式验证、JSON 复制、省略 None 和上游 reader 调用。
- [Q3] [Work 架构契约](../architecture/item-metadata-json.md) 与 [Commonmeta ADR](../adr/0015-commonmeta-work-and-duplicate-suggestions.md)：生成模型、领域语义、精确标识符/URI、格式转换和模块职责。
- [Q4] [Library 写入校验](../../src/quirebase/library/_metadata.py)：`metadata_write`、`metadata_from_item`。
- [Q5] [Commonmeta 格式适配](../../packages/inquiro/src/inquiro/_commonmeta_adapters.py) 与 [bibliography formats](../../packages/inquiro/src/inquiro/bibliography/formats.py)：reader/writer 语义与已知上游差异。
- [Q6] [生成模型](../../packages/inquiro/src/inquiro/work_models.py)、[生成校验 CI](../../.github/workflows/ci.yml) 和 [开发依赖](../../pyproject.toml)。
- [Q7] [HTTP schema](../../src/quirebase/web/api/library_schemas.py)：`metadata: Work` 用于请求和响应。
- [Q8] [Inquiro 包依赖](../../packages/inquiro/pyproject.toml) 与 [模块职责](../architecture/modules.md)。
- [F1] [锁定本地 FastMCP 转换器](../../.venv/lib/python3.14/site-packages/fastmcp/utilities/json_schema_type.py)：`json_schema_to_type`（279 起）、`json_schema_to_type_adapter`（367 起）、LRU 缓存和转换预算；版本由 [uv.lock](../../uv.lock) 固定。本轮事实以实际安装的锁定源码及探针为准。
- [F2] 同文件 `_object_schema_to_type`（662–701）、`_build_pydantic_model` / `_build_dataclass`（973–1125）：dataclass 与 BaseModel 的选择、optional None、extra 行为。
- [F3] 同文件 `_resolve_ref`（407–415）、`_convert_schema`（743–840）：本地引用、`anyOf` 优先处理和缺省 Any。
- [F4] 同文件 `FORMAT_TYPES`（150–160）、`_create_string_type` / `_create_numeric_type`（432–538）：format 映射、regex 降级、数值类型构造。
