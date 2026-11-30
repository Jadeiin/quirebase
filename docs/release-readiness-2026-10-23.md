# 发布检查遗留项：PDFium notices

原检查日期：2026-10-23；2026-10-27 按 `f908da0` 清理。
旧检查基于 0.2.0 产物；当前三个项目 manifest 已为 0.3.1。
旧测试数量、远端 CI 快照和发布状态已移除，不能用作当前版本的验收结果。

## 尚待核实的产物分发

原检查发现，0.2.0 wheel 含 PDFium WASM，但未包含安装包中提供的 `LICENSE`、`LICENSE.pdfium`。
此项仍值得保留：当前[构建钩子](../scripts/hatch_build.py)只整体纳入 `frontend/build`，
[Vite 配置](../frontend/vite.config.ts)未见专门复制这些 notices 的步骤。
本轮只核对源码，没有重新构建和检查最终产物，因此不能判定该项已经完成。

下次发布需核实 PDFium 及其第三方 notices 确实进入 wheel、sdist 和容器，并保留实际产物证据。
具体组件与分发要求见 [THIRD_PARTY.md](../THIRD_PARTY.md)。

## 发布时重新执行的检查

依赖 advisory 与处理范围以 [THIRD_PARTY.md](../THIRD_PARTY.md) 为入口，按目标锁文件重新审计；
不沿用 2026-10-23 的漏洞数量、修复版本或包索引查询结果。
按[测试工作流](TESTING.md)与[部署说明](DEPLOYMENT.md)验证目标版本、全新数据库、安装及产物。
