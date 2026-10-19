# gen-review-parallel-checklists

## Purpose

`scripts/resolvers/gen-review-parallel-checklists.ts`：生成八类共享清单、评审专用简化建议及漏项复查的选择、派发、合并和命中统计规则。

genChecklistSelection 输出同一张八类编写/评审选择表；genReviewParallelChecklists 仅支持 review/ship，注入各自步骤引用和 Claude/Codex 派发方式。编写阶段从不按命中率或小差异跳过适用清单。已跟踪差异只统计每个 diff hunk 内的新增和删除行，排除文件头，不漏掉以 ++ 或 -- 开头的真实内容；未跟踪文件另计全文行数。

`CHECKLIST_SELECTION` 保持八类共享编写标准；`REVIEW_PARALLEL_CHECKLISTS` 在评审阶段同时承接简化建议。简化材料由 `${PARAX_ROOT}/skills/checklists/references/simplification.md` 提供，与后置的 gap-sweep 分开，均由原评审流程调用。

## Simplification Advice

### Selection and Reading

规模可知且 `diffLines > 100` 时选择简化检查，随后应用原条件项历史门控。`--simplification` 和 `--all-checklists` 沿用最后强制包含的规则；小差异下被强制选中的清单顺序执行。真正 no-diff 时不派发；不可解析时沿原防御分支读取八类和简化材料，实际目标不可读取就报告原完整性失败，不生成虚假的简化结论。

选定后沿公共流程完整读取准确材料、传入真实差异、技术栈和适用经验，再使用已有宿主派发与等待方式。执行失败记录原 error 分支；只有实际完成且没有建议才能返回 `NO FINDINGS`。

### Scope and Findings

检查目标是当前差异中未经需求要求的结构：只有一个实现的抽象、多余包装、无人使用的配置、重复实现标准库或平台能力，以及可以保持行为地缩短的代码。建议须指出具体位置、可以省掉什么及其替代方案；替代标准库函数或平台能力时给出实际名称。

| Category | Meaning |
|---|---|
| `delete` | 无用代码、未使用的灵活性或推测性功能；明确删除后无需替代 |
| `stdlib` | 已有标准库函数可替代的手写实现 |
| `native` | 已有平台能力可替代的依赖或代码 |
| `speculative` | 单实现抽象、无人设置的配置或仅一处调用的额外层次 |
| `shrink` | 保持相同行为且至少净减少五行，展示较短写法 |

测试、错误路径、边界处理、输入校验、安全措施和无障碍保障保持完整；必要的 smoke test、自检和已明确要求的结构不因行数多而成为删除对象。无害且有助于阅读的重复、纯风格统一和本次差异已经解决的问题按原抑制规则处理。真实功能、安全、兼容或数据缺陷继续按普通缺陷处理，不用简化建议降低其严重程度。

每条建议输出一行 JSON。必需字段为 `severity`、`confidence`、`path`、`category`、`summary`、`advisory`、`checklist`；其中 `severity` 固定为 `INFORMATIONAL`，`advisory` 固定为 `true`，`checklist` 固定为 `simplification`，category 只取上表五值。可选字段为 `line`、`fix`、`fingerprint`、`evidence`、`lines_removable`；最后一项表达采纳建议后预计净减少的行数，不是已经修改的结果。无建议只输出 `NO FINDINGS`。

### Merge, Score and Action

结果沿原 fingerprint 和置信度规则合并，保留建议属性。去重针对同一实际问题，不能把独立的真实缺陷降为建议，也不能把同一条简化建议重复计作普通问题。

普通缺陷按原严重程度和置信度展示。简化建议在其后单列，以 `[ADVISORY]` 标识；它们不进入本轮普通发现总数、critical/informational 汇总和质量分。质量分只由合并后的非 advisory 缺陷计算，原扣分公式不变。

简化检查完成且有建议时，按实际提供的 `lines_removable` 求和，显示 `net: -N lines possible`；完成且无建议时显示 `Simplification: lean already — nothing to cut.`。未选中或执行失败时不显示这两种成功结果。建议和预计减行数均不代表代码已经修改。

后置漏项复查仍在统一 Fix-First 之前；触发时接收已合并的普通发现和简化建议，保留各自属性。纯简化建议使用既有 ASK 处置，即使修改机械也先取得决定，获准后才按调用方权限修改和验证。未回答就保持未决定，不记成 fixed 或 skipped。普通缺陷继续使用原 AUTO-FIX/ASK 规则。

### Records and Consumption

实际完成的简化检查写入本轮既有 `checklists.simplification`：`dispatched:true`，`findings` 和 `informational` 为实际建议数，`critical:0`。不计质量分不等于没有命中；零建议如实记零。scope、gated、small-diff、error 沿原跳过结构记录，真正未发生清单轮次时整项省略。

`advisory` 和 `lines_removable` 属于本轮检查结果，正式账本仍使用原字段。处置进入正式 findings 时，沿已有 action、fingerprint、file、file_sha 和 confidence 规则记录；未决定不能伪造处置。原 `parax-review-log.ts` writer/reader 校验并保存记录，`parax-checklist-stats.ts` 按实际派发和建议命中计数，供下一轮历史门控使用。

## Flow

```text
编写选择 → 原八类选择表 → 按范围完整读取；范围不明读全八类
评审消费者校验 → 非 review/ship → 拒绝
  → 检测技术栈、框架、范围和有效差异
  → hunk 内新增/删除行＋未跟踪全文行数；文件头不计，++/-- 内容照计
  ├─ no-diff → 不派发、不记 checklists，结束本段
  ├─ unresolvable → 八类及简化材料全选，采用原防御执行方式
  └─ 规模可知 → 八类按原范围选择；简化仅 diffLines > 100 时选择
       → 条件项历史门控 → 最后强制包含
       ├─ <50 → 主审内联；强制项采用顺序方式
       └─ >=50 → 已选清单采用原宿主并行方式
  → 父级先完整读准确材料；使用原方式执行，传入差异、技术栈与适用经验
  → 匹配审查方完整读取同一材料及实际目标；目标不可读走原完整性失败分支
  → 等终态 → 执行失败记 error，不当零发现；成功结果进入原合并和置信度规则
  → 普通缺陷：原问题数和质量分；简化建议：[ADVISORY]，不计入二者
  → 简化结果：有建议显示预计净减行；无建议显示无可简化项；未运行或失败不显示成功结果
  → >200／critical／不可解析时 gap sweep，使用合并后的真实结果
  → 统一 Fix-First
       ├─ 普通缺陷 → 原 AUTO-FIX/ASK
       └─ 简化建议 → ASK → 获准后修改验证／接受不改／未决定保持未决定
  → 账本：原正式字段；实际简化建议计入命中统计，不因不扣分记成零
  → 既有统计读取 → 下一轮条件项历史门控
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 已跟踪文本行数 | hunk 内按实际新增和删除计数，不把 ++/-- 代码当文件头 | 原生成 Bash 的 awk 计数 | 隔离 Git 中 50/200 行反例，执行生成 Bash 并对照 numstat |
| 八类范围 | Testing/Maintainability/Engineering 常开，其他按范围 | 统一表驱动两种选择说明 | 表和实际清单文件 |
| 简化范围 | 仅评审，规模可知且 >100 时选择；八类编写表不变 | REVIEW_PARALLEL_CHECKLISTS 读取 simplification 材料 | 100/101 行，编写阶段与评审阶段分别核对 |
| 简化强制选择 | 沿原最后强制包含；小差异下顺序执行 | --simplification 或 --all-checklists；no-diff 仍不派发 | 小差异、普通规模、历史门控及真正空差异 |
| 小差异与无差异 | <50 内联，no-diff 不可强制 | 有强制才出现 checklists 对象 | 边界断言 |
| 无法解析 | 不以 fake zero 跳过 | 八类和简化材料全部加载，原完整性失败分支 | 失败文字与脚本测试，不输出虚假的 NO FINDINGS |
| 历史门控 | 0 发现且>=10次才候选 | 仅条件项，包含简化；security/data-migration 永不门控 | 建议命中仍参与计数 |
| 宿主 | Claude 多个前台 Agent；Codex spawn 后循环 wait 终态 | 父级和匹配审查方都完整读文件 | 两宿主输出 |
| 普通缺陷合并和分数 | 同指纹最高置信度再加一，封顶10 | 仅本轮非 advisory 缺陷算 10-(2*critical+0.5*info) | 普通问题数、分数与建议数分别核对 |
| 简化建议输出 | 五种 category，固定 INFORMATIONAL、advisory:true、checklist:simplification | 独立 JSON 行；无建议为 NO FINDINGS | 有效字段与无结果输出，不把已存在保障当冗余 |
| 简化展示 | 普通缺陷后单列，不扣分、不计普通问题数 | [ADVISORY]；有建议输出预计净减行，无建议输出准确提示 | 仅建议、建议与缺陷混合、无建议及失败 |
| 简化处置 | 一律先 ASK | 获准后修改验证；接受不改按原 skipped；未回答不伪造 action | 机械建议也不自动修改，真实缺陷不降级 |
| gap sweep | >200 或 critical 或不可解析 | 接收真实合并结果及建议属性；有结果才合并 | 门槛和统计；失败不记成功零发现 |
| 命中统计 | 全项目所有分支，原账本持有 | 简化建议记 findings=N、informational=N、critical=0；error/scope/gated/small-diff 不算真实派发 | 建议不扣分但不丢命中，零建议和失败分别处理 |
| 正式记录 | 本轮建议字段与正式账本字段分开 | 既有 writer/reader、checklists 与处置 findings，统计 reader 消费实际命中 | 固定字段和跳过记录要求保持，未决定不写已处置 |

## Dependencies

八份共享 references、simplification 与 gap-sweep；parax-diff-scope.ts、parax-checklist-stats.ts、parax-learning.ts；既有宿主代理接口。正式记录沿 `parax-review-log.ts` 的原 checklists 与 findings 合同，跳过记录沿 [Cross-review Dedup](gen-review-cross-dedup.md)。

## Sources and Alignment

| Source | Contract responsibility |
|---|---|
| gstack `review/sections/review-army.md:38–64` | 简化 >100 的选择、原历史门控及强制包含；使用 ParaX 已有选择和宿主机制 |
| gstack `review/specialists/simplification.md:3–20,35–49` | 技术结构简化、五种 category、建议字段、保护测试与真实保障；用技术检查表述，不设置人物或角色 |
| gstack `review/sections/review-army.md:149–158` | advisory 不进入普通发现汇总及质量分，统一 Fix-First 中仅 ASK |
| gstack `review/sections/review-army.md:175–197` | 预计减行与无建议提示；建议仍计入实际派发命中 |
| ParaX genChecklistSelection / genReviewParallelChecklists | CHECKLIST_SELECTION 保持八类；REVIEW_PARALLEL_CHECKLISTS 承接评审专用简化材料，继续服务 review/ship |
| ParaX `bin/parax-review-log.ts:579–619,1076–1125,1183–1210` | 原清单名称和统计结构、正式处置字段及规范写入；本轮建议字段留在检查结果 |
| ParaX `bin/parax-checklist-stats.ts:51–74,94–106` | 通过原 checklists 名称和 findings 汇总简化命中，继续使用原门控条件 |

## Tests

免费验证使用 `test/gen-review-parallel-checklists.test.ts` 与现有清单选择、质量分及差异执行测试。写法参考 gstack `test/gen-skill-docs.test.ts:986–1006` 的生成文本和材料断言，核对选择、建议字段、非 advisory 计分、ASK、成功提示及真实统计；不为免费测试派发真实代理。文字和结构断言只证明生成合同，不证明模型遵从。

独立付费验证参考 gstack `test/skill-e2e-review-army.test.ts:594–715`：一例用多余封装验证能提出具体简化建议，另一例用已简洁但包含输入验证、错误路径和自检的实现验证不会误删必要保障。付费执行需单独批准，使用真实执行结果，不把拟定用例写成已经通过。
