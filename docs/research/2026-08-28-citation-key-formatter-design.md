# Citation Key formatter 选型记录

原调研日期：2026-08-28；2026-10-27 按 `f908da0` 清理已实施与过时的方案描述。
本文保留语言选型理由及可选扩展，不作为新的实施计划。

## 当前实现

引用键逻辑已独立位于 [Inquiro keys](../../packages/inquiro/src/inquiro/bibliography/keys.py)。
账户设置、公式校验/预览和导出链路已经接通；具体行为见[导出偏好契约](../architecture/export-preference-storage.md)。
已存储的 Citation Key 优先，公式只影响缺少键的导出记录，输出内另做消歧。
旧稿所列“设置未接线”“逻辑挤在 bibliography.py”已经失效。

当前语言用 `+` 拼接白名单字段、字符串及变换，例如：

```text
authors(2).fold.alphanum + "-" + year + shorttitle(1).fold.capitalize
```

字段为 `auth`、`authors(n)`、`year`、`title`、`shorttitle(n)`、`journal`、`type`；
变换包括 `lower`、`upper`、`capitalize`、`fold`、`alphanum`、`truncate(n)`。
字符串经 `ast.literal_eval` 读取，字段和变换须匹配白名单；账户偏好将公式限制为 1,000 字符，
最终键限制为 255 字符。没有用户对象属性访问、动态函数执行或模板循环。

## 值得保留的选型理由

| 方案 | 参考价值与成本 |
| --- | --- |
| Better BibTeX | 将生成公式、已存储键及冲突处理分开值得借鉴；其完整语言、生态与维护成本远超当前需求 |
| Papis Python formatter | 统一 formatter 入口简洁，但 `string.Formatter` 支持属性和索引访问，不能直接把领域对象交给 Web 用户公式 |
| Papis Jinja2 formatter | 提供完整控制流和 filters；调研版本采用普通 Environment，本机用户配置与服务端执行账户输入的边界不同 |
| 当前白名单语言 | 覆盖范围小、行为容易检查；尚无证据要求引入另一种模板语言 |

## 尚未实现的可选能力

当前 evaluator 尚未提供 `.default(...)`、仅字段非空时应用的 `.prefix(...)` / `.postfix(...)`、
通用按词选择或任意平坦元数据字段访问。缺少作者、年份和标题时仍使用 `Unknown`、`XXXX`、`Work` 等默认值。
这些能力只有在实际用户需求出现时再评估，并同时定义缺失值、输出预算和预览行为。
旧稿的 parser/IR/registry 设计也未完整实施；当前小型语言的存在本身不足以要求增加这套结构。

## 原始来源

以下是原调研查阅的资料；上游结论限定到对应提交或当时文档。

- Better BibTeX：[公式文档](https://retorque.re/zotero-better-bibtex/citing/)、
  [字段与 filters](https://retorque.re/zotero-better-bibtex/citing/formulas/)、
  [偏好与键生命周期](https://retorque.re/zotero-better-bibtex/preferences/)。
- Papis：提交 `7054317bdd7fa8d396ad0ac69e6b8d43581dda04` 的
  [Python formatter](https://github.com/papis/papis/blob/7054317bdd7fa8d396ad0ac69e6b8d43581dda04/papis/format/python.py)、
  [Jinja2 formatter](https://github.com/papis/papis/blob/7054317bdd7fa8d396ad0ac69e6b8d43581dda04/papis/format/jinja.py)、
  [缺失字段测试](https://github.com/papis/papis/blob/7054317bdd7fa8d396ad0ac69e6b8d43581dda04/tests/test_format.py)。
- Python：[format string syntax](https://docs.python.org/3/library/string.html#format-string-syntax)；
  Jinja：[sandbox 与资源边界](https://jinja.palletsprojects.com/en/stable/sandbox/)。
