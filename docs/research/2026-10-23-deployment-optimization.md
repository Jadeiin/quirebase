# Quirebase 部署优化研究：静态前端、API 与 PWA

调研日期：2026-10-23。代码基线：`12799773bab5e4d704f1d7b25d02c5aa461b765b`。
本文是候选方案与实施建议，不是已接受的架构决策。本次只新增研究文档，并重新构建现有前端用于测量；没有修改运行时代码、依赖、数据库或部署配置。

## 1. 建议

优先推进 **静态前端独立交付、浏览器保持同源访问、渐进引入 PWA**：网关在一个 HTTPS Origin 下托管 UI，将 `/api/v1` 和 `/mcp` 转发给 Python；后台继续使用现有独立 worker。这样可以分别管理静态资源和 API 容量，并保留当前 Login Session 鉴权模型。

面向个人自托管保留 wheel/单镜像完整应用；面向团队增加分离部署配置。发布产物可以分开，初期仍由同一 Git commit 和版本号协调发布，不承担任意前后端版本混用的兼容成本。PWA 安装、离线应用壳、离线 PDF 阅读、离线编辑是不同交付阶段。

| 方向 | 本仓库的主要收益 | 主要成本 | 建议 |
| --- | --- | --- | --- |
| 网关托管静态 UI，API 同源反代 | 释放 Python 静态请求、独立压缩缓存和资源发布 | 路由、响应头、资源版本管理 | 第一阶段，团队部署优先 |
| API-only 启动和独立前端产物 | API 启动不再依赖 HTML，UI 修改可复用后端构建层 | 应用工厂、打包钩子、CI 改造 | 与上述方向配套 |
| PWA 安装及离线应用壳 | 桌面/手机入口、重复访问缓存、清晰的断网反馈 | manifest、安装引导、SW 更新管理 | 可与部署拆分独立推进 |
| 显式下载的离线 PDF | 出差、通勤时阅读选定资料 | 本地数据隔离、容量、权限与阅读器适配 | 明确需求后第二阶段 |
| 离线 Annotation / Item 写入 | 断网编辑与恢复 | 幂等协议、持久队列、冲突和权限重验 | 单独立项 |
| 外部对象存储与签名下载 | 大文件流量绕过 API，利于多主机部署 | 存储可达性、CORS、独立备份 | 先使用现有能力，按流量启用 |
| 就绪检查、worker 监测、恢复演练 | 区分进程存活和服务可用 | 小规模应用与运维工作 | 先于自动扩容 |
| API 跨域、SSR、新增微服务、Kubernetes | 特定托管/规模约束下有价值 | 扩大鉴权、运行时和发布复杂度 | 暂无证据支持作为默认方案 |

收益和优先级是基于代码结构的工程判断；本次没有真实流量、机器规格或云账单，不能给出节省百分比、QPS 或月成本结论。

## 2. 当前已经具备什么

| 现状 | 仓库证据 | 对方案的影响 |
| --- | --- | --- |
| Svelte 5 + SvelteKit 3 静态 SPA，根布局禁用 SSR | [vite.config.ts](../../frontend/vite.config.ts#L1)、[+layout.ts](../../frontend/src/routes/+layout.ts)、[package.json](../../frontend/package.json) | 拆部署无需重写前端，也无需新增 Node/Bun 常驻服务 |
| FastAPI 提供 API、MCP 和 SPA fallback | [app.py](../../src/quirebase/web/app.py#L147) | 主要耦合在 HTTP 组合和交付层，业务模块不需要拆成服务 |
| 构建时 UI 进入 wheel，Docker 的 assets stage 先构建 UI | [hatch_build.py](../../scripts/hatch_build.py#L6)、[Dockerfile](../../Dockerfile#L3) | 已有多阶段构建；需要在此基础上导出独立静态产物 |
| `create_app()` 无条件定位前端并读取 CSP；模块末尾直接建 app | [app.py](../../src/quirebase/web/app.py#L57)、[app.py](../../src/quirebase/web/app.py#L147) | 单删镜像里的 UI 会导致 API 导入/启动失败；生产没有正式 API-only 模式 |
| 浏览器 API 地址由 `location.origin` 构造，凭据是 `same-origin` | [client.ts](../../frontend/src/lib/api/client.ts#L175) | 同源反代能复用现有调用方式；`QUIREBASE_DEV_API_ORIGIN` 只配置开发代理 |
| 会话 Cookie 是 HttpOnly、SameSite=Lax；写请求检查精确 Origin | [session.py](../../src/quirebase/web/api/session.py#L43)、[auth.py](../../src/quirebase/web/api/auth.py#L117) | 拆容器、机器或发布流水线，不必拆浏览器 Origin |
| Compose 已有 PostgreSQL、一次性 migrate、web、独立 worker | [docker-compose.yml](../../docker-compose.yml#L33) | 不能把现有 worker 拆分或迁移作业当作待建的新能力 |
| 默认本地对象；支持外部 S3 和可选短时签名下载 | [部署手册](../DEPLOYMENT.md#object-storage)、[documents.py](../../src/quirebase/web/api/documents.py#L461) | 大文件优化可先做配置与验证，不必发明新的存储子系统 |
| `/healthz` 只返回固定 `status=ok`，worker 无 Compose 健康探针 | [health.py](../../src/quirebase/operations/health.py#L15)、[docker-compose.yml](../../docker-compose.yml#L95) | 当前健康状态无法证明数据库、队列消费或对象服务可用 |

[模块政策](../architecture/modules.md) 将系统定义为一个模块化单体。[ADR 0012](../adr/0012-svelte-application-and-http-boundary.md) 已接受 FastAPI 托管静态 UI 和一个完整发布产物。因此，独立托管应先更新该决策及[HTTP 边界契约](../architecture/application-http-boundary.md)，明确可选部署形态；本研究不直接覆盖已接受的决定。

## 3. 推荐拓扑：交付分离、浏览器同源

```mermaid
flowchart LR
    B[浏览器 / 已安装 PWA] --> G["HTTPS 网关<br/>library.example"]
    G -->|静态文件及页面| F[版本化 Svelte 静态产物]
    G -->|/api/v1 与 /mcp| A[FastAPI API]
    A --> D[("PostgreSQL<br/>业务数据与 DBOS")]
    W[独立 DBOS worker] --> D
    A --> O[(本地共享对象 / 外部 S3)]
    W --> O
    A -. 授权后短时 307 .-> B
    B -. 可选签名 GET .-> O
```

网关可以直接挂载静态产物，不要求再增加一个“前端业务服务器”。已有 Nginx/Traefik 等入口时复用它；没有入口的自托管可以考虑 Caddy，其官方功能包括证书申请续期和 HTTP 到 HTTPS 重定向。[Caddy Automatic HTTPS](https://caddyserver.com/docs/automatic-https)

### 3.1 三种运行形态

| 形态 | 组成 | 适合场景 |
| --- | --- | --- |
| 简易自托管 | HTTPS 反代 → 完整应用；单 worker；SQLite 或 PostgreSQL；本地对象 | 单机、个人、小团队；优先安装简单 |
| 团队默认候选 | 网关直接托管静态 UI → API；独立 worker；PostgreSQL；共享本地对象或 S3 | 需要分别发布和管理 UI/API，暂不追求多机 HA |
| 多主机部署 | 同源入口/CDN → 多 API 副本；多个有稳定身份的 worker；外部 PostgreSQL/S3 | 已观测到容量或可用性需求，且有运维能力 |

SQLite 和本地对象的单机形态仍有价值。不要只因为加入 PWA 就同时迁移 PostgreSQL/S3；跨主机部署时才应确保 API 与所有 worker 访问同一数据库和同一对象空间，并核实临时目录、导出目录和诊断命令的可写要求。[现有支持边界](../DEPLOYMENT.md#supported-platforms)、[配置目录](../../src/quirebase/core/config.py#L85)

### 3.2 网关路由与缓存契约

| 路径类别 | 处理 | 缓存 |
| --- | --- | --- |
| `/api/v1`、`/api/v1/*` | 保留完整路径转发 API；其余 `/api` 命名空间明确拒绝，避免完整后端包的 SPA fallback | 默认不进入共享缓存；保留后端私有缓存语义 |
| `/mcp`、`/mcp/*` | 转发当前 MCP 挂载，核实流式响应和超时 | 不缓存 |
| `/docs`、`/docs/*`、`/redoc`、`/openapi.json` | 转发 API；文档继续使用独立 CSP | 不与 UI fallback 混用 |
| `/healthz`，以及未来的 readiness | 转发 API，供探针使用 | 不缓存 |
| `/metrics` | 内部监测入口，保留管理员鉴权 | 不缓存 |
| `/_app/immutable/*` | 静态产物；缺失文件返回 404 | 内容哈希文件可 `public, max-age=31536000, immutable` |
| `/service-worker.js`、manifest、非哈希静态文件 | 显式静态路径；缺失时 404 | 短缓存/重验证，SW 脚本不设长期 immutable |
| 应用页面导航、`index.html` | 仅页面导航进入 SPA fallback | HTML 重验证，避免长期固定旧入口 |

这套隔离借鉴官方 SPA + API 路由模式，但需要结合以上 Quirebase 路径实现。不要使用会剥离 `/api` 前缀的规则；不要对 API 错误或缺失 JS/WASM 返回 `index.html`。SvelteKit 只生成 fallback，具体重写由托管层负责。[Caddy SPA 模式](https://caddyserver.com/docs/caddyfile/patterns#single-page-apps)、[SvelteKit SPA](https://svelte.dev/docs/kit/single-page-apps)

API upstream 应保留公开 Host，配置 `QUIREBASE_ALLOWED_HOSTS`、`QUIREBASE_EXTERNAL_ORIGIN=https://library.example` 和安全 Cookie。代理头的信任单独限定在受控代理；当前 Origin 校验显式使用 external origin，不能靠随意信任 `X-Forwarded-*` 替代。客户端 IP 还影响登录节流键，需验证代理后的实际来源。[鉴权实现](../../src/quirebase/web/api/auth.py#L117)、[登录实现](../../src/quirebase/web/api/session.py#L43)、[FastAPI HTTPS/代理头](https://fastapi.tiangolo.com/deployment/https/)

### 3.3 拆分前需要完成的改动

1. **正式 API-only 组合模式。** 配置或应用工厂参数控制是否挂载 UI；禁用后不调用前端目录/CSP 读取，API、文档、系统路由和 MCP 独立启动。不要用 `FASTAPI_ENV=development` 作为生产绕过开关；它当前仅为干净 checkout 的 OpenAPI 生成提供例外。[app.py](../../src/quirebase/web/app.py#L57)、[export-openapi.py](../../scripts/export-openapi.py#L13)
2. **分开导出产物。** CI 输出带 commit/version 的静态归档或静态镜像、后端运行产物和配套网关配置。现有完整 wheel 保留；若目标包括真正的无 UI wheel/镜像，需要明确新的构建模式并调整 Hatch 钩子。仅做流量分离时，可以先让网关读取同版静态产物，后端暂保留完整包，避免一次引入全部打包复杂度。
3. **迁移浏览器响应头。** 目前 FastAPI 中间件提供 CSP、`X-Frame-Options`、nosniff、Referrer Policy 和缓存策略。直接托管文件后，这些责任移到静态入口。CSP 的 inline script hash 应由同次构建导出，不能人工维护一个很快过期的副本；文档页的策略仍归 API。[app.py](../../src/quirebase/web/app.py#L68)、[app.py](../../src/quirebase/web/app.py#L155)
4. **保留安全的嵌入边界。** `frame-ancestors` 不支持通过 HTML meta 生效，不能认为复制 `index.html` 已迁移所有响应头；需用 HTTP CSP 或 `X-Frame-Options` 保留禁止嵌入的行为。[MDN frame-ancestors](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/frame-ancestors)
5. **定义原子发布和旧资源保留。** 新哈希文件先到位，再切换 HTML/SW；保留仍被长开页面引用的旧 chunks，避免用户在阅读或编辑期间触发动态 import 404。旧 UI 与新 API 是否还能配合需要显式规则：不兼容发布前提示保存/完成操作并更新。不能仅依靠 `/api/v1` 前缀假定 alpha 版本永远兼容。

### 3.4 为什么暂不默认拆成两个浏览器 Origin

`app.example` 调 `api.example` 仍是跨 Origin，即使它们在同一站点。现有客户端的 `credentials: same-origin` 不会带上这种跨源会话，需要显式 API base URL、`include`、API CORS 精确 allowlist 和 credentials 支持，并核实由 API 返回的相对 PDF URL、下载路径、会话/登录与错误处理。服务器的 unsafe Origin 检查也是独立条件；只加 CORS 不会改变它。[客户端](../../frontend/src/lib/api/client.ts#L175)、[PDF 路径](../../src/quirebase/web/api/documents.py#L430)、[FastAPI CORS](https://fastapi.tiangolo.com/tutorial/cors/)

两个 HTTPS 子域通常属于 same-site，不应机械地改成 `SameSite=None` 或把 Cookie 扩成父域。真正跨站的托管域名才额外面临 SameSite 和第三方 Cookie 限制；即使改为 `None; Secure`，也不能假定所有浏览器都会允许。[MDN Set-Cookie](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie)、[MDN CORS 凭据请求](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CORS#requests_with_credentials)

`QUIREBASE_MCP_ALLOWED_ORIGINS` 只控制 MCP，不能作为 Web API CORS 配置。把浏览器改成 localStorage 保存 Bearer Token 还会违背 ADR 0012 的既有选择。若外部托管平台支持同域路径转发，优先使用该机制；PWA 不要求前后端跨域。

## 4. 构建与下载方面的优化

### 4.1 当前构建测量

在现有已安装依赖上执行 `bun run --cwd frontend build` 和 `bun run --cwd frontend bundle:check`，均通过。以下是当前源码构建结果，不是网络测速或真实缓存命中数据；budget 脚本将依赖图内各文件 gzip 大小相加。

| 资源图 | 原始大小 | gzip 大小 |
| --- | ---: | ---: |
| 应用壳 | 772.4 KiB | 217.8 KiB |
| Library 路由 | 1111.9 KiB | 322.1 KiB |
| PDF reader 路由，包含其依赖和 WASM | 7608.3 KiB | 2850.0 KiB |
| 全部静态文件 | 8,819,781 bytes，179 个文件 | 未将此列当作首屏流量 |

单独的 PDFium WASM 为 4,646,932 bytes（约 4.43 MiB）；该文件 Python gzip 测量为 2,136,390 bytes。数据来自构建目录与[现有预算脚本](../../frontend/scripts/check-bundle-budget.ts)。Vite 仍提示部分 chunk 超过 500 kB；预算通过只说明当前拆包符合既定门槛。

**推断：** 优先在入口提供压缩、哈希缓存并维持按路由加载；不能把 8.82 MB 全量构建体积当作每次打开 UI 的下载量。SvelteKit 支持生成预压缩文件，Caddy 能直接供应 sidecar 压缩文件或动态压缩；具体压缩格式由选定入口确定。[SvelteKit precompress](https://svelte.dev/docs/kit/adapter-static#Options-precompress)、[Caddy file_server](https://caddyserver.com/docs/caddyfile/directives/file_server#syntax)、[Caddy encode](https://caddyserver.com/docs/caddyfile/directives/encode)

### 4.2 镜像与流水线

当前 Dockerfile 已使用 manifest 优先的依赖层、uv 缓存、非 editable 安装和 builder/runtime 分层，不应以“换多阶段构建”作为优化成果。可进一步将 Python 源、静态产物分别输入对应阶段，减少 UI-only 或 docs-only 修改对后端层的失效；收窄 `COPY . .`，核实本地构建排除了 `frontend/.svelte-kit`、依赖目录和无关资料。改动前后记录 context bytes、冷/热构建耗时与压缩镜像层大小。[当前 Dockerfile](../../Dockerfile#L18)、[uv Docker 官方说明](https://docs.astral.sh/uv/guides/integration/docker/#intermediate-layers)

第一阶段可以继续让 API、worker、migrate 使用同一个后端镜像，避免过早管理三套 Python 依赖。移除静态 UI 不等于能直接移除 PyMuPDF/CSL 等能力依赖：Web 仍有文档/导出路径，CLI 也注册业务工作流；裁剪前需要逐一验证入口和导入关系。[CLI](../../src/quirebase/cli.py#L12)

### 4.3 大文件交付

现有签名下载对每次 content API 调用重验权限，返回 `private, no-store` 的 307；默认签名 60 秒，可设 1–300 秒。它只卸载支持的 PDF/Annotation Export GET，不代表所有上传、附件和 ZIP 流量都已绕过应用。原文件流式路径已经支持 Range/ETag，优先验证现有功能后再引入直传或 CDN。[部署手册](../DEPLOYMENT.md#object-storage)、[PDF 内容接口](../../src/quirebase/web/api/documents.py#L461)

外部 S3 需要同时可被应用和浏览器访问，正确配置 GET/HEAD、Range/条件头和响应头暴露。Compose 自带 `garage:3900` 是内部地址，不能直接用于浏览器。签名存活期间无法保证成员撤权立即收回已发 URL；CDN/PWA 更不能把签名响应扩大为长期公共缓存。Garage 单节点、无 bucket versioning，现有 `backup` 又不支持 S3，因此对象服务备份必须另行验证，不能把迁到 S3 等同于自动获得高可用。[现有存储和备份约束](../DEPLOYMENT.md#object-storage)


## 5. PWA 分阶段方案

**建议先交付安装体验，再做小范围 App Shell 缓存；离线阅读独立立项，离线写入暂缓。**
PWA 可以在现有同源部署上实现；静态前端搬到独立服务也可以继续通过一个入口暴露同源 `/api/v1`。
PWA 本身不会减少 API、数据库和工作流运行需求，也不要求引入 SvelteKit SSR。
这些是结合当前静态 SPA 与 Cookie 边界的方案推断，见 [ADR 0012](../adr/0012-svelte-application-and-http-boundary.md#L7)、
[HTTP 合约](../architecture/application-http-boundary.md#L36)。

| 阶段 | 用户得到什么 | 范围与门槛 |
| --- | --- | --- |
| P0：可安装 | 主屏入口、独立窗口、正确图标和主题 | Web App Manifest、稳定 `id`、`start_url`、`scope`、图标；HTTPS；安装引导按浏览器能力呈现 |
| P1：壳缓存 | 弱网下较快启动；断网时明确说明连接状态 | 小范围公开静态资源缓存、更新提示、断网页面；API/PDF 不加入运行时缓存 |
| P2：主动下载只读资料 | 用户选择的 Item / File Revision 可离线阅读 | 专门下载管理、容量、用户/Workspace 隔离、离线授权政策、完整 PDF 和阅读器依赖 |
| P3：离线批注 | 本地草稿、重连提交与冲突处理 | 持久化 outbox、幂等与版本协议、撤权恢复、跨标签与跨设备冲突；作为独立产品功能设计 |

“可以安装”和“业务可离线使用”是两条独立能力线，安装入口及要求也因浏览器而异。
见 [MDN PWA 安装条件](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Making_PWAs_installable)。Apple 当前操作说明允许用户通过分享菜单
“Add to Home Screen / Open as Web App”安装网站；这不替应用建立数据同步逻辑。
见 [Apple iPhone 用户指南](https://support.apple.com/guide/iphone/open-as-web-app-iphea86e5236/ios)。

### 5.1 当前浏览器状态与离线缺口

- **源码事实：** QueryClient 仅建立内存远程状态缓存，默认 staleTime 30 秒；AppShell 首先查询 `/session`，
  没有成功的会话数据时显示查询失败页面。直接添加 SW 不能让登录后的业务页面离线启动。
  见 [+layout.svelte:9](../../frontend/src/routes/+layout.svelte#L9)、[AppShell.svelte:115](../../frontend/src/lib/app/AppShell.svelte#L115)。
- **源码事实：** 本次检索 `frontend/src` 和配置未发现已有 Service Worker、Web App Manifest 或 Query 持久化集成。
  工作流账本与界面偏好的 localStorage 使用不能据此解释为业务离线缓存。
- **源码事实：** 受 Cookie 鉴权的 API 响应默认 `private, no-store`；文件特例为 `private, no-cache`，
  HTML `no-cache`，哈希资源 `public, max-age=31536000, immutable`。
  见 [app.py:177](../../src/quirebase/web/app.py#L177)。SW 的应用缓存与 HTTP cache 是独立层，不能只依赖这些响应头约束 SW。
  见 [Google 缓存分层说明](https://web.dev/articles/service-worker-caching-and-http-caching)。

### 5.2 工具选择：优先核验 SvelteKit 3 原生能力

**官方事实：** SvelteKit 原生支持 `src/service-worker/index.ts` 的打包和自动注册；当前文档提供
`$app/manifest` 的 `immutable` / `assets` / `prerendered` 和 `$app/env` 的 `version`，可用于按部署建立缓存。
见 [SvelteKit Service workers](https://svelte.dev/docs/kit/service-workers)。

**兼容性发现：** 本仓库为 SvelteKit `^3.1.0`、Vite `^8.3.4`，见 [package.json](../../frontend/package.json)。
调研时 Vite PWA 官方 `@vite-pwa/sveltekit` main 为 1.1.0，声明 peer 只有 SvelteKit `^1.3.1 || ^2.0.1`，
内部依赖 `vite-plugin-pwa ^1.2.0`，见 [官方包源码](https://raw.githubusercontent.com/vite-pwa/sveltekit/main/package.json)。
其中 `vite-plugin-pwa` v1.2.0 tag 的 Vite peer 也只声明到 7，见 [tag 包源码](https://raw.githubusercontent.com/vite-pwa/vite-plugin-pwa/v1.2.0/package.json)。
这说明当前集成器没有声明支持本仓库版本；本次没有运行兼容实验，不能据此断言一定无法工作。
另外 `vite-plugin-pwa` main 已声明 Vite 8 peer，但不能把主分支能力直接等同于上述集成器实际安装结果。
见 [Vite PWA 主包源码](https://raw.githubusercontent.com/vite-pwa/vite-plugin-pwa/main/package.json)。

**建议：** P0 不依赖 PWA 构建插件；P1 优先做 SvelteKit 原生 SW 的小型验证，避免为壳缓存增加不受支持的适配层。
若后续需要 Workbox 的 Range、过期和运行时策略，再比较原生 SW 配合独立 Workbox 模块与已确认支持 Kit 3 的适配器。
不要同时启用两套自动注册。Vite PWA 的 SPA 文档还专门说明 fallback 在适配器阶段才生成，必须处理其 precache revision；
不能照搬普通 Vite SPA 配置。见 [Vite PWA SvelteKit / SPA](https://vite-pwa-org.netlify.app/frameworks/sveltekit.html#spa)。

### 5.3 P1 缓存与升级策略

**建议的默认规则：** 只允许公开静态资源进入 SW 缓存；导航 fallback 只匹配前端 HTML 导航。
排除 `/api`、`/mcp`、`/docs`、`/redoc`、`/openapi.json`、运维探针和任何外部对象存储 URL；
这些地址的错误响应不能被替换为 `index.html`。会话、邀请、授权投影和所有写请求走网络。
资源缓存名使用实例/应用前缀与构建版本，仅清理自身缓存，避免误删同 origin 其他应用。
版本化缓存与作用域规则依据 [SW 生命周期文档](https://web.dev/articles/service-worker-lifecycle)。

结合第 4.1 节构建测量，**推断：** 全量 precache 会主动下载当前通过路由和阅读器分块推迟的资源；初版应缓存最小壳和断网页，
阅读器/WASM 留待用户打开或明确下载离线包时缓存，单独设置缓存体积预算。
原生文档示例缓存全部 build files 只是示例，需要按本项目目标筛选。

**更新建议：** 新 SW 安装后等待；显示“有更新，保存后刷新”，检查表单草稿、上传和批注写入状态再激活与刷新。
不要默认每次发现版本就强制 `skipWaiting()` / `clients.claim()` 并重载。
官方说明新 SW 通常等旧客户端退出；强制跳过等待可能让旧页面后续请求被新 SW 处理。
见 [SW 生命周期](https://web.dev/articles/service-worker-lifecycle)、[Vite PWA 更新提示](https://vite-pwa-org.netlify.app/guide/prompt-for-update.html)。
当前阅读器已在离页前检查并 flush 内存写队列，PWA 更新也必须纳入同样的待写状态管理。
见 [EmbeddedPdfViewer.svelte:289](../../frontend/src/lib/pdf/EmbeddedPdfViewer.svelte#L289)。
发布还需保留旧哈希资源覆盖活跃旧页面、稳定 SW URL、验证 SW 脚本的 MIME 与缓存头，并演练回滚和禁用 SW。
这些是针对旧页面与新发布并存的工程建议，不能仅靠 CDN purge 解决。

### 5.4 P2 离线阅读：授权与 PDF 是主要工作量

**源码事实：** Workspace 是数据治理与授权边界；有效读取依赖当前 User 与当前有效成员身份，重加入创建新 membership generation。
见 [GLOSSARY.md:35](../../GLOSSARY.md#L35)、[GLOSSARY.md:47](../../GLOSSARY.md#L47)。
当前 Query key 包含 Workspace ID；确认访问丢失后会取消请求并清理对应缓存，以防迟到响应重新写回。
见 [keys.ts:4](../../frontend/src/lib/workspaces/keys.ts#L4)、[access-loss.ts:12](../../frontend/src/lib/features/workspaces/access-loss.ts#L12)。

**推断与建议：** 持久化缓存需要至少按实例/origin、User、Workspace、membership generation、数据格式版本隔离，
而不只是用 API URL 当键。项目私有/Project 批注等投影还需保留其来源范围；静态壳可以跨账号共享，研究数据不可以。
logout、401、权威 `workspace_unavailable`、离开 Workspace、账号切换要统一取消下载、清除内存和持久化数据，
并通知其他活跃标签页/窗口；网络错误不能冒充撤权。
SW 不能读取 HTTP-only Cookie 来自行判断当前用户，应由成功的在线会话建立显式用户上下文，默认拒绝缺失上下文的私有缓存读取。
下载前保存旧授权投影不能证明现在仍有权限；离线时无法实时得知服务器已撤权。
因此需要产品明确选择“仅在线读取”或“允许一段受控期限的离线副本”，并提供清除本地资料入口；
期限检查只能管理正常客户端，不能收回用户已经下载的明文文件。

**源码事实：** PDF endpoint 已先鉴权，再返回 ETag、`Accept-Ranges`、完整 200 或单段 206/416；
S3 路径可能返回 307 签名 URL。见 [documents.py:131](../../src/quirebase/web/api/documents.py#L131)、
[documents.py:476](../../src/quirebase/web/api/documents.py#L476)。文件内容不可变不代表访问授权永久有效。

**官方事实：** Cache API 的 `put` 明确拒绝 206；Workbox RangeRequestsPlugin 从已缓存响应中切出范围。
见 [Service Workers 规范 § Cache.put](https://w3c.github.io/ServiceWorker/#cache-put)、
[Workbox Range requests](https://developer.chrome.com/docs/workbox/modules/workbox-range-requests)。
**建议：** P1 直接绕过 PDF；P2 由“下载供离线使用”主动取得完整 200 PDF，验证大小/摘要后原子登记离线包，
使用内部稳定身份存储，读取时再按 Range 返回正确 206/416。不要把浏览时取得的单个 206 当完整文件，
也不要把带到期签名的 URL 作为长期身份。S3 下载需验证实际 CORS 与可读响应，拒绝 opaque response。
离线包还需包含必要的 Item 信息、批注只读快照、阅读器 JS/WASM，并区分快照时间与实时权限。

### 5.5 iOS 与后台能力边界

**官方事实：** iOS 17.2 起安装时会复制当前 Cookie，包括登录态；其他 local storage 不随安装复制，
安装后的 Web App 与浏览器网站数据不再持续共享。
见 [WebKit Safari 17.2 / Login cookies](https://webkit.org/blog/14787/webkit-features-in-safari-17-2/#web-apps)。
因此要实测“浏览器已登录→安装→首次启动”，以及浏览器/独立窗口分别退出；不能假定 localStorage 偏好、缓存和跨窗口事件天然共享。

**官方事实：** WebKit 默认存储为 best-effort，可能因容量和系统压力被逐 origin 清理；
`estimate()` 返回估算，`persist()` 由浏览器启发式决定，安装在主屏是其中因素。
Safari 17 起浏览器与独立 Web App 的单 origin 上限可至磁盘 60%，但这是上限而非可用空间承诺。
见 [WebKit 存储政策](https://webkit.org/blog/14403/updates-to-storage-policy/)。
Home Screen Web App 第一方域豁免 ITP 的 7 日脚本存储清理，但不代表免疫空间压力和用户清理。
见 [WebKit Tracking Prevention](https://webkit.org/tracking-prevention/#home-screen-web-application-domain-exempt-from-itp)。
**建议：** 有容量显示、配额错误处理和可重下载状态；大 PDF 使用用户可控上限/LRU，不承诺永久保留。

**官方事实：** Workbox Background Sync 仅默认重试网络异常；非原生支持浏览器降级为 SW 启动时尝试重放，
不是可靠后台守护程序。见 [Workbox Background Sync](https://developer.chrome.com/docs/workbox/modules/workbox-background-sync)。
**建议：** 所有平台以应用重新打开/恢复前台后的显式恢复为基线，后台同步只作增强；
不要将 iOS 后台持续下载、定时轮询或离线队列自动提交列为承诺。若引入通知，iOS/iPadOS 16.4 起的 Home Screen Web App
可请求 Web Push 权限，必须由用户交互触发；推送与持续后台运行是不同能力。
见 [WebKit Web Push](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/)。

### 5.6 离线写入为什么后置

当前批注串行队列只存在内存，使用服务端版本进行更新/删除/恢复，离页时等待 flush。
见 [annotation-writes.ts:72](../../frontend/src/lib/pdf/annotation-writes.ts#L72)、
[annotation-writes.ts:127](../../frontend/src/lib/pdf/annotation-writes.ts#L127)。
把 POST 请求放进 Workbox 队列不会自动解决：服务器已提交但客户端丢响应、撤权/冻结后重放、
旧版本冲突、删除后恢复、跨账号 Cookie 变化、重复提交和本地队列格式变化。
**建议：** P3 先明确领域命令 ID、去重与结果查询、持久化 outbox、冲突交互和恢复协议；
重连后先确认当前用户/成员身份与服务端版本，再按用户意图提交；过期登录与冲突停止重放，
可恢复草稿不能被缓存清理静默丢弃。保留现有“服务端权威结果与丢响应对账”的原则。

验收至少包括：两账号同设备、两个 Workspace、退出/撤权、iOS 安装与冷启动、配额耗尽、下载中断、
PDF 200/206/416 与 S3 跳转、旧标签跨版本、待写批注时升级、回滚、断网后恢复和缓存被系统清空。

## 6. 运行可靠性与扩容顺序

### 6.1 先分清存活、就绪和任务消费

保留轻量 `/healthz` 作为进程存活信号；另设 readiness 检查数据库连接、预期 schema 和必要的工作流基础设施，设置短超时。不要把 `doctor` 的对象清点放进高频 HTTP 探针；外部对象服务的检查可以使用单独低频诊断。worker 需要最后心跳/消费时间、队列最老等待时间、失败率和恢复状态，当前 `/metrics` 主要是状态计数和内容数量。[health.py](../../src/quirebase/operations/health.py#L15)、[doctor](../DEPLOYMENT.md#backups)

Compose 已在数据库健康、migrate 成功后启动 web/worker；保留迁移单独运行。`depends_on` 的成功条件管理启动顺序，不代替持续的依赖健康和失败恢复。新增静态服务即使已经可访问，也不能据此认定整站业务就绪。[当前 Compose](../../docker-compose.yml#L46)、[Docker 启动顺序](https://docs.docker.com/compose/how-tos/startup-order/)

### 6.2 Worker 身份和队列限制先于副本数

现有默认 executor ID 稳定，Compose 固定 `container_name` 防止误用 `--scale worker=N`。短期按手册添加具有不同稳定 ID 的 worker 服务；不要随机生成每次重启都会变化的身份，也不要让两个活跃进程复用同一 ID。永久移除一个 worker 时，先确认其任务完成或执行现有恢复命令。需要弹性节点时再评估外部恢复协调（例如 DBOS Conductor），不能假设 Docker 重启策略会接管另一 ID 的任务。[部署手册](../DEPLOYMENT.md#workers-and-recovery)、[DBOS recovery](https://docs.dbos.dev/production/workflow-recovery)

当前队列有明确上限：Documents 全局 4、单 worker 2、单 revision 分区 1；Library 和 Recommendation 全局 1；Import 全局 2。因此增加 worker 并不意味着这些任务的吞吐线性增长，尤其不能靠加副本越过有意设置的串行化与资源限制。先观测任务耗时、排队时间、CPU/RSS、数据库连接和对象 I/O，再决定调整队列或增加进程。[workflows.py](../../src/quirebase/core/workflows.py#L530)

### 6.3 升级同时涉及静态 UI、API、worker 和数据库

当前 worker 将 DBOS application version 设为 Quirebase `__version__`。已安装 DBOS 2.31.1 的 `_recovery.py` 按 executor ID 和当前 application version 查询待恢复任务；稳定 executor ID 本身并不能解决跨版本恢复。新旧版本不能仅依靠同一个数据库就任意接力。[Quirebase 运行配置](../../src/quirebase/core/workflows.py#L500)、[DBOS 版本升级机制](https://docs.dbos.dev/python/tutorials/upgrading-workflows#versioning)

第一阶段仍使用受控维护窗口：暂停新任务、确认上传握手与在途工作流状态、备份、运行单次迁移、检查、切换 API/worker/UI。对不兼容的工作流改动，优先在旧版本排空；不能以“alpha 无需兼容”掩盖仍在运行或重试中的同版工作。真正要求无中断升级时，才设计旧 worker 排空、队列版本路由与数据库兼容窗口。SDK 最新文档可能超过项目锁定版本，实现时应以 lockfile 和对应源码/API 为准。

静态资源回滚较容易，但数据库迁移、已提交命令和持久工作流不会随 HTML 回滚。发布使用明确版本/摘要并记录 commit，前后端产物可独立构建，但不承诺任意版本组合；同一个 application version 下也应避免混跑逻辑不兼容的不同构建。[现有升级规程](../DEPLOYMENT.md#upgrades)、[alpha 策略](../../AGENTS.md#alpha-compatibility-policy)

## 7. 建议实施顺序与验收

| 批次 | 可评审交付物 | 验收重点 |
| --- | --- | --- |
| A：同源静态托管 | 明确的新部署决策；网关路由/响应头契约；同版静态归档；Compose 可选部署配置 | 深链接刷新、API JSON 404、缺失资源 404、MCP、PDF/WASM/worker、登录 Origin、Cookie、CSP、缓存头 |
| B：API-only 与发布分离 | 不依赖前端目录的启动模式；后端与静态构建输入分离；配套 CI smoke | 无 HTML 时 API/MCP/文档能启动；完整 wheel 仍可安装；UI-only 修改的后端层复用；前后版本切换与旧 chunks |
| C：基础 PWA | manifest、图标、独立窗口、安装引导；原生 SW 最小验证后再交付小壳缓存 | Android/桌面安装；iOS 安装与会话；断网说明；API/PDF 不进 SW；待写状态下不强制刷新 |
| D：生产运行闭环 | readiness、worker/队列观测、备份与恢复演练；按需启用现有 S3 签名下载 | DB 断开不能被认作业务就绪；worker 故障后恢复；存储 CORS/Range；真实恢复可用 |
| E：离线阅读 | 用户选定 Item/File Revision 的下载管理与缓存隔离规范 | 两账号/Workspace、成员 generation、配额、半下载、清除缓存、冷启动和只读快照 |
| F：离线写入 | 经确认的幂等/冲突协议与持久 outbox | 丢响应、重复提交、撤权/冻结、版本冲突、升级与草稿恢复 |

A 可以先复用完整后端包，B 再解决真正无 UI 的发布链；C 的安装部分不依赖 A/B 完成，D 可在当前拓扑先做。E/F 需要先确定用户场景与权限语义。没有多机容量/可用性证据前，不把 Kubernetes、Redis 队列、微服务拆分或 SSR 放进以上批次。

衡量优化时分别记录：冷/热构建时间与传输层大小；静态命中率和首屏/阅读器网络资源；API p50/p95 与错误率；PDF 流量是否仍经 API；队列最老等待和任务耗时；恢复耗时。先后对比相同数据集、网络与并发场景，再判断某项拆分是否值得；PWA 的安装率和离线阅读成功率使用独立产品指标。

## 8. 本次验证和未决项

已执行 `brief .` 并用实际配置校正自动识别结果；阅读部署、打包、会话、HTTP/MCP、对象交付与 worker 相关实现；查询官方文档及官方源码；重新运行前端生产构建和 bundle 预算检查。没有进行新拓扑部署、压测、镜像层实测、PWA 安装或真实设备离线验证。

进入实现前需要补齐的输入是实际部署规模、现有 HTTPS 入口、主要浏览器/手机平台、是否确有离线阅读需求及允许的离线副本保留规则。它们不妨碍先按 A–D 准备可选部署和验证方案，但会决定 E/F 是否值得投入。云厂商与 CDN 选型应在这些输入明确后比较，不据通用架构图作成本承诺。
