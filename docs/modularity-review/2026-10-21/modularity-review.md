# Modularity Review — 后端依赖注入评估

**Scope**: Quirebase Python 后端、Inquiro 外部 I/O 接口、资源装配与相关测试；不涉及前端设计。
**Date**: 2026-10-21
**Baseline**: `9b3fff9`，结合当前工作区代码进行静态分析。

2026-10-27 按 `f908da0` 复核：HTTP 仍通过默认 `get_db()` 绑定数据库，
`create_app()` 只接受 `mcp_session_factory`；`ObjectStore.sign_download()` 仍读取全局设置。
两项改进尚未实施，保留本稿；原行号和测试数量为历史记录。冷启动 backend 注册故障另已由 `dd715ae` 修复，
现有[冷启动测试](../../../tests/test_storage_startup.py)覆盖该故障，不能与此处配置一致性问题混为一谈。

## Executive Summary

Quirebase 是管理研究文献、文件与协作数据的模块化单体，Web 与独立 worker 共用业务能力。当前模块职责总体清楚，HTTP 请求、数据库会话、外部 Provider 和持久工作流已有多种依赖注入形式。值得增加的是启动处的资源装配与少量外部 I/O 替换入口，尤其 HTTP/MCP 数据库工厂的一致绑定，以及对象存储配置的自洽性。现有证据不足以支持引入通用 DI 容器，或全面改为 Service／Repository／UnitOfWork 层次。

## 评估口径与约束

这里的依赖注入指调用方提供依赖对象或工厂，普通函数参数和构造参数就能实现；它不要求增加抽象类或安装容器。接口抽象解决调用方需要了解什么，资源装配解决谁创建、共享和关闭对象，两者应分别判断。

按仓库约定，以单一业务上下文、一个部署单元及独立 worker 进程为前提；团队分工没有额外信息，不假设需要跨团队或多服务治理。分析在模块层面比较[共享知识的强度](https://coupling.dev/posts/dimensions-of-coupling/integration-strength/)、跨模块[变更距离](https://coupling.dev/posts/dimensions-of-coupling/distance/)与合理预期的[变化概率](https://coupling.dev/posts/dimensions-of-coupling/volatility/)。外部 Provider 的实现可能变化较多，核心数据库技术和本地纯函数则没有充分的替换需求。未发现证明多应用隔离故障的现有测试，不把潜在限制描述为已发生的线上问题。

约束来自 [ADR 0002](../../adr/0002-business-capability-modular-monolith.md)、[ADR 0006](../../adr/0006-async-runtime-and-persistence.md)、[ADR 0008](../../adr/0008-dbos-workflows-and-owned-uuid-objects.md)、[ADR 0014](../../adr/0014-advanced-alchemy-persistence.md) 和 [Module policy](../../architecture/modules.md)。业务命令拥有事务、授权、Search 同步、Audit 和持久任务提交；真实外部系统需要可替换接口，本地实现保持具体，直到实际需求证明额外接口值得存在。

## 当前已经具备的设计

| 位置 | 代码证据 | 判断 |
| --- | --- | --- |
| HTTP 请求 | [web/api/dependencies.py:14](../../../src/quirebase/web/api/dependencies.py) 注入 User、AsyncSession、WorkspaceContext | 已有请求级 DI，业务模块不依赖 FastAPI |
| 业务用例 | [library/item_metadata.py:39](../../../src/quirebase/library/item_metadata.py) 接收 AsyncSession，并在内部执行权限检查、SQL、Search、Audit、enqueue 与 commit | 已有参数注入，依赖具体 SQLAlchemy 并不等于没有 DI |
| Provider 网络交换 | [inquiro/runtime.py:97](../../../packages/inquiro/src/inquiro/runtime.py) 提供 `with_exchange()`；[tests/provider_helpers.py:38](../../../tests/provider_helpers.py) 接入测试交换实现 | 生产与测试有真实替换需求，现有接口足够 |
| 工作流客户端 | [core/workflows.py:99](../../../src/quirebase/core/workflows.py) 定义 `DurableOperations`；同文件第 304 行的 `DBOSAdapter(client)` 接收客户端 | 抽象已经存在，改进点在资源绑定 |
| Library Search | [search/engine.py:17](../../../src/quirebase/search/engine.py) 根据当前 Session 方言选择 SQLite／PostgreSQL 实现 | 两个真实实现已有内部接口，无需向所有用例传播选择细节 |
| 对象存储 | [core/storage.py:112](../../../src/quirebase/core/storage.py) 以 ObjectStore 隐藏 Local／S3 数据面 | 外部行为已有统一接口，需要检查配置与资源归属 |

## Coupling Overview

| Integration | [Strength](https://coupling.dev/posts/dimensions-of-coupling/integration-strength/) | [Distance](https://coupling.dev/posts/dimensions-of-coupling/distance/) | [Volatility](https://coupling.dev/posts/dimensions-of-coupling/volatility/) | [Balanced?](https://coupling.dev/posts/core-concepts/balance/) |
| --- | --- | --- | --- | --- |
| Web／MCP／测试 → 数据库与全局设置 | [Functional](https://coupling.dev/posts/dimensions-of-coupling/integration-strength/)：共同假设一组进程级资源 | 跨入口与 Core，模块层面较高 | 装配与测试配置中等；数据库技术本身较低 | 局部需要注意：资源绑定分散 |
| 业务用例 → SQLAlchemy 与本模块查询 | [Model](https://coupling.dev/posts/dimensions-of-coupling/integration-strength/)：持久映射和并发条件 | 查询与命令就地维护，较低 | 业务规则可能演进，SQLAlchemy 替换需求低 | 基本平衡，保留直接使用 |
| Library → Inquiro | [Contract](https://coupling.dev/posts/dimensions-of-coupling/integration-strength/)：Candidate、查询与受控错误 | 跨独立工作区包，中等 | 外部 Provider 实现中高 | 基本平衡，已有交换层替换入口 |
| Documents → ObjectStore → 全局设置／AA backend 注册 | 外部为 [Contract](https://coupling.dev/posts/dimensions-of-coupling/integration-strength/)，内部仍有 [Functional](https://coupling.dev/posts/dimensions-of-coupling/integration-strength/) 配置假设 | 跨业务、Core 与第三方注册表 | 当前单配置较低，配置隔离需求出现时上升 | 接口合理，实例配置一致性需补齐 |
| 业务用例 → DurableOperations | [Contract](https://coupling.dev/posts/dimensions-of-coupling/integration-strength/)：持久提交与查询语义 | Web client 与独立 worker 进程 | 工作流业务可演进，DBOS 生命周期约束稳定 | 现有接口合理，绑定方式可改善 |
| 业务用例 → Search | [Contract](https://coupling.dev/posts/dimensions-of-coupling/integration-strength/)：当前事务内维护派生投影 | 跨模块，方言选择集中 | 两个适配器已确定，选择机制变化低 | 保留当前内部工厂 |

## Issue: 应用与测试的资源绑定分散

**Integration**: Web／MCP／CLI／worker／测试 → Core 资源工厂
**Severity**: Significant（维护性问题，不是已证实的生产故障）

### Knowledge Leakage

[core/database.py:144](../../../src/quirebase/core/database.py) 在导入时构造数据库配置、engine 和 sessionmaker；这不等于立即建立数据库连接。[core/config.py:90](../../../src/quirebase/core/config.py)、[core/storage.py:307](../../../src/quirebase/core/storage.py) 和 [core/workflows.py:462](../../../src/quirebase/core/workflows.py) 则通过进程级缓存获取资源。

[web/app.py:145](../../../src/quirebase/web/app.py) 只允许提供 `mcp_session_factory`，HTTP 的 `get_db()` 仍使用默认全局工厂。[tests/app_helpers.py](../../../tests/app_helpers.py) 因而必须另设 `dependency_overrides[get_db]`。这是[隐式共享知识](https://coupling.dev/posts/dimensions-of-coupling/integration-strength/)：测试需要知道两个入口的查找位置才能把它们绑定到同一数据库。

### Complexity Impact

[tests/conftest.py:132](../../../tests/conftest.py) 通过 patch `DBOSAdapter.from_settings` 和清缓存替换工作流客户端；第 196 行起的数据库 fixture 同时改环境变量、清设置及存储缓存、绑定 datasource，并 patch 工作流模块导入的 sessionmaker。资源修改的影响分散在多个位置，增加了判断测试隔离和关闭顺序所需的上下文。这是当前已经可见的维护成本；同进程多套配置只是潜在使用场景。

### Cascading Changes

新增入口、改变资源初始化时机或为测试选择另一数据库，都可能要求同步修改工厂参数、FastAPI overrides、缓存清理及 worker 绑定。[web/app.py:218](../../../src/quirebase/web/app.py) 还根据 MCP 工厂的对象身份决定是否释放默认 engine，说明资源所有权没有完整表达在应用装配入口上。

### Recommended Improvement

先统一 `create_app` 的数据库工厂绑定，使 HTTP 与 MCP 都使用提供的工厂；在 lifespan 明确 engine 的拥有者和关闭责任。Core 提供可由 Settings 创建的资源工厂，Web、CLI、worker 在各自启动处选择和绑定资源，以[显式接口](https://coupling.dev/posts/dimensions-of-coupling/integration-strength/)减少调用方必须理解的全局查找规则。

每个请求或并发任务继续创建独立 AsyncSession；注入 session factory 不意味着共享 Session。DBOS datasource、注册与执行仍由 worker 进程拥有，不承诺通过 `create_app` 参数化就能实现多个 DBOS runtime 的隔离。代价是少量启动与清理代码；收益应以测试 fixture 简化和入口配置一致来衡量。资源集合可以由启动代码持有，但不要把可随意 `get()` 的大对象向所有业务函数传递，否则只是移动了全局查找器。

## Issue: ObjectStore 的实例配置尚未完全自洽

**Integration**: ObjectStore → Settings 与 Advanced Alchemy storage registry
**Severity**: Minor（单配置部署可以接受，局部改进明确）

### Knowledge Leakage

[core/storage.py:122](../../../src/quirebase/core/storage.py) 的 `from_settings(settings)` 接受显式配置，但第 199、203 行的 `sign_download()` 又读取全局签名开关与有效期。第 117、118 行还把每个实例注册到固定的 `documents` backend key。对象的实际行为因此不完全由构造输入决定，保留了对进程配置与注册表的[隐式依赖](https://coupling.dev/posts/dimensions-of-coupling/integration-strength/)。

### Complexity Impact

维护者可能误以为传入 Settings 后对象就已隔离，实际上签名行为还受另一个全局读取点影响。即使引入容器，只要内部仍读取这些全局值，实例隔离也不会自动成立。当前默认路径使用同一份 Settings，本评估不推断该路径已经发生错误。

### Cascading Changes

使用不同配置创建存储实例、为签名测试设置短有效期，或试图让同一进程操作两套存储，都需要理解构造配置、签名读取与 AA backend 注册的共同约束。这里的[变化概率](https://coupling.dev/posts/dimensions-of-coupling/volatility/)当前较低，因此适合随局部修改处理。

### Recommended Improvement

由 ObjectStore 实例保留它实际需要的签名开关和有效期，统一构造与执行时的配置来源。另行明确 AA backend 注册属于进程启动，还是支持受控的实例隔离；在解决注册语义前，不宣布支持同进程任意多个独立存储实例。保持现有 ObjectStore 接口，不再增加只做转发的 ObjectStoreService／Repository。代价有限，也不需要新依赖。

## 其他位置的取舍

| 位置 | 建议 | 原因与限制 |
| --- | --- | --- |
| ProviderRuntime | 保留现有 `with_exchange()` 与 Library 内部构造入口 | 已有真实测试实现；Library 继续拥有运行时的创建、关闭与异常转换 |
| Provider 配置生命周期 | 每次业务操作解析有效配置，再构造所需 runtime | [operations/settings.py:100](../../../src/quirebase/operations/settings.py) 支持数据库覆盖；启动时固定一个 Provider 单例可能使运行时凭据更新失效 |
| 任意远程附件下载 | 下次修改时可增加模块内部的 resolver／client factory 注入 | [tests/test_remote_documents.py:13](../../../tests/test_remote_documents.py) 目前 patch DNS 和 HTTP client。可改善测试入口，但尚无证据要求立即重构；保留 [documents/remote.py:119](../../../src/quirebase/documents/remote.py) 每次重定向新建连接池和目标重新校验的语义 |
| Search | 保留 `search_index(db)` | 由当前数据库方言选择可避免不匹配；同事务投影语义比消除一处工厂调用重要 |
| 数据库存取 | 保留具体 AsyncSession 与用例内 SQLAlchemy | Repository 接口会增加查询、CAS、锁顺序和事务语义的表达成本；没有真实的第二套持久机制需求 |
| Access、Audit、纯校验与本地工具函数 | 保持直接调用 | 固定策略与业务职责没有可替换需求；为制造并发交错而设置的测试 hook 不等于需要公开 DI 接口 |
| 推荐引擎 | 暂保留现有配置选择，只有模型加载或资源复用需求得到验证再调整 | YAKE／KeyBERT 已有内部工厂；不把潜在性能优化当作全面 DI 的理由 |

## 实施顺序与验收标准

1. 优先做两项小改动：HTTP/MCP 共用显式 session factory；ObjectStore 构造与签名采用一致配置。前者用同一测试数据库验证两个入口，后者验证显式配置不受另一份默认设置干扰。
2. 若资源装配仍持续增加测试成本，再集中设置、存储与 durable client 的启动绑定。验证创建、取消、失败和关闭路径；只在明确支持的资源范围内测试实例隔离。
3. 外部 I/O 模块出现重复测试 patch 或真实新实现时，增加小范围函数参数／构造参数注入；不要求每个内部函数接收全部依赖。

DBOS 工作流输入与 checkpoint 继续只包含可恢复的业务数据、UUID 和对象描述。Session、HTTP client、资源集合与请求时 WorkspaceContext 不进入持久输入。每次执行重新取得会话，并按命令和事务锁要求重新读取授权事实。`enqueue_in_transaction` 必须继续使用业务命令的当前事务，不能由容器统一提交或另开无关事务。

普通 fake 的用途是控制返回值、失败与时序，不能代替真实数据库、事务和恢复验证。例如 [tests/conftest.py:63](../../../tests/conftest.py) 的 fake `enqueue_in_transaction()` 丢弃 db，因此不能证明提交原子性；相关改动仍需保留真实 DBOS 恢复测试及 SQLite／PostgreSQL 并发验证。

只有当依赖图、作用域管理与自动装配的重复劳动明显超过显式工厂的维护成本时，才重新评估 DI 容器。当前未看到这一必要性，也不建议把增加 DI 数量当作架构目标。

## 验证与范围限制

本次未修改业务代码。执行 `.venv/bin/python -m pytest -q tests/test_architecture.py tests/test_persistence_architecture.py`，结果为 **27 passed in 1.89s**。这验证了当前相关架构约束，没有验证任何尚未实现的 DI 方案；未运行完整行为测试、PostgreSQL 集成或真实恢复测试。

---

_This analysis was performed using the [Balanced Coupling](https://coupling.dev) model by [Vlad Khononov](https://vladikk.com)._
