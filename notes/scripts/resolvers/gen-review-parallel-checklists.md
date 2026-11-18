# gen-review-parallel-checklists

## Purpose

`scripts/resolvers/gen-review-parallel-checklists.ts`：生成八类共享清单、评审专用简化建议及漏项复查的选择、派发、合并和命中统计规则。

genChecklistSelection 输出下面同一张八类编写/评审选择表，两个宿主都生成；genReviewParallelChecklists 仅支持 review/ship，在 Claude 宿主注入各自步骤引用和并行派发方式。Codex 宿主上 genReviewParallelChecklists 生成空内容：不选择、不派发评审清单，不做简化检查和漏项复查，本轮视为没有执行清单检查（质量分 10.0，不记 checklists 对象）。编写阶段从不按命中率或小差异跳过适用清单。从仓库根目录按同一共同祖先比较当前工作树。用 Git 的增删行数统计已跟踪文本，零行的文件变更仍是评审目标；未跟踪普通文件计全文，符号链接只计链接文本。

`CHECKLIST_SELECTION` 保持八类共享编写标准；`REVIEW_PARALLEL_CHECKLISTS` 在评审阶段同时承接简化建议。简化材料由 `${PARAX_ROOT}/skills/checklists/references/simplification.md` 提供，与后置的 gap-sweep 分开，均由所属的评审流程调用。

## Selection

八类共享清单的选择表：

| Checklist | 编写阶段读取（按 Plan 涉及的文件） | 评审阶段派发（按差异范围） |
|---|---|---|
| Testing | 总是 | 总是 |
| Maintainability | 总是 | 总是 |
| Engineering | 总是 | 总是 |
| Correctness | 涉及后端代码或 API | 后端或 API 范围 |
| Security | 涉及认证、前端，或预计超过 100 行的后端改动 | 认证或前端范围，或后端范围且差异超过 100 行 |
| Performance | 涉及后端或前端 | 后端或前端范围 |
| Data Migration | 涉及数据库 | 迁移范围 |
| API Contract | 涉及 API 或公开接口 | API 范围 |

编写阶段从不按命中率或小差异跳过适用清单；范围不明或没有文件清单时读全部八类。评审阶段：差异少于 50 行时不派发审查方，由主审内联检查；按历史命中情况跳过条件项（派发至少 10 次且 0 发现，security 和 data-migration 永不跳过，常开三类不参与）；`--<name>` 和 `--all-checklists` 最后强制包含，小差异下被强制选中的清单按顺序执行；基线解析不出时八类全读。范围命令实际退出非零时报告错误，丢弃残缺信号，只按已知条件、规模和强制项选择。统计读取失败时报告原错，只略过历史筛选；正常无历史时照常继续。选完输出已选和跳过的清单名单。

## Findings Protocol

并行评审前，发起方读全每份入选清单，把全文交给对应的独立审查方。审查方按收到的全文检查真实差异，使用检测到的技术栈、测试框架和适用经验，不接收核心检查或其他清单的结论。发起评审的会话在并行派发前按清单查询一次适用经验，只传成功取得的有效记录。查无记录时照常派发，查询失败时由发起方报告原错，丢弃残缺输出，这份清单仍照常检查。选择步骤把仓库根目录和已解析的 `DIFF_BASE` 交给普通清单和漏项复查；两者从同一根目录直接使用该基线取正文，按 Git 给出的完整未跟踪路径读取，符号链接读取链接文本。规模未知但实际目标可读时照常检查；无基线或实际必需目标不可读时报告完整性失败，保留 CRITICAL 和该清单的 `error`，按父入口已有规则处理（Review 不批准，Ship 停止），不列入普通修复或跳过选项。小差异下被强制选中的清单由主审逐份完整读取并顺序检查。漏项复查在领域清单合并后接收清单路径和已合并的发现，由复查方按路径读全材料。

每条发现输出一行 JSON：必需 `severity`（CRITICAL 或 INFORMATIONAL）、`confidence`、`path`、`category`、`summary`、`checklist`；可选 `line`、`fix`、`evidence`、`test_stub`。能写出抓住这个问题的测试时，用检测到的测试框架在 `test_stub` 给最小骨架，架构或纯设计的发现不写。成功完成且没有发现时只输出 `NO FINDINGS`。结果逐行解析，跳过非 JSON 行。既没有有效发现，也没有明确的 `NO FINDINGS` 时，按已有的 `error` 记账。

本轮同一位置的同一实际问题合并为一条，保留最高置信度；至少两份不同清单都提出这个问题时，记下这些清单，置信度加一、最高 10。展示按 [Confidence Calibration](gen-confidence-calibration.md) 的五档规则。

质量分 = max(0, 10 − (2 × critical + 0.5 × informational))，只计本轮合并后的非 advisory 缺陷；本轮没有清单轮次时为 10.0。

## Simplification Advice

### Selection and Reading

规模可知且 `diffLines > 100` 时选择简化检查，随后和其他条件项一样按历史命中情况决定是否跳过。`--simplification` 和 `--all-checklists` 沿用最后强制包含的规则；小差异下被强制选中的清单顺序执行。真正 no-diff 时不派发；不可解析时读取全部八类和简化材料并检查，实际目标不可读取就报告完整性失败，不生成虚假的简化结论。

选定后沿公共流程完整读取准确材料、传入真实差异、技术栈和适用经验，再使用 Claude 的派发与等待方式。执行失败走 error 分支；只有实际完成且没有建议时，才能返回 `NO FINDINGS`。

### Scope and Findings

检查目标是当前差异中未经需求要求的结构：只有一个实现的抽象、多余包装、无人使用的配置、重复实现标准库或平台能力，以及可以保持行为地缩短的代码。建议须指出具体位置、可以省掉什么及其替代方案；替代标准库函数或平台能力时给出实际名称。

| Category | Meaning |
|---|---|
| `delete` | 无用代码、预留了扩展能力却没有实际用途的代码或推测性功能；明确删除后无需替代 |
| `stdlib` | 已有标准库函数可替代的手写实现 |
| `native` | 已有平台能力可替代的依赖或代码 |
| `speculative` | 单实现抽象、无人设置的配置或仅一处调用的额外层次 |
| `shrink` | 保持相同行为且至少净减少五行，展示较短写法 |

测试、错误路径、边界处理、输入校验、安全措施和无障碍保障保持完整；必要的 smoke test、自检和已明确要求的结构不因行数多而成为删除对象。无害且有助于阅读的重复、纯风格统一和本次差异已经解决的问题按抑制规则处理。简化检查只出结构建议，不报缺陷；功能、安全、兼容和数据缺陷由其他清单检查。

每条建议输出一行 JSON。必需字段为 `severity`、`confidence`、`path`、`category`、`summary`、`advisory`、`checklist`；其中 `severity` 固定为 `INFORMATIONAL`，`advisory` 固定为 `true`，`checklist` 固定为 `simplification`，category 只取上表五值。可选字段为 `line`、`fix`、`evidence`、`lines_removable`；最后一项表达采纳建议后预计净减少的行数，不是已经修改的结果。没有建议时只输出 `NO FINDINGS`。

### Merge, Score and Action

结果按本轮问题位置、实际问题和置信度规则合并，保留建议属性。不能把独立的真实缺陷降为建议，也不能把同一条简化建议重复计作普通问题。

普通缺陷按原严重程度和置信度展示。简化建议在其后单列，以 `[ADVISORY]` 标识；它们不进入本轮普通发现总数、critical/informational 汇总和质量分。质量分只由合并后的非 advisory 缺陷计算，公式见 Findings Protocol。

简化检查完成且有建议时，按实际提供的 `lines_removable` 求和，显示 `net: -N lines possible`；完成且无建议时显示 `Simplification: lean already — nothing to cut.`。未选中或执行失败（含只返回完整性失败）时不显示这两种成功结果。建议和预计减行数均不代表代码已经修改。

后置漏项复查仍在统一 Fix-First 之前；触发时接收已合并的普通发现和简化建议，保留各自属性。纯简化建议使用 ASK 处置，即使只是无需取舍的机械改动也先取得决定，获准后才按调用方权限修改和验证。未回答就保持未决定，不记成 fixed 或 skipped。普通缺陷使用 AUTO-FIX/ASK 规则。

### Records and Consumption

本轮 `checklists` 对象：每份选中并实际完成的清单（漏项复查触发时也算一份）记 `dispatched:true` 和实际的 `findings`、`critical`、`informational`；按范围跳过记 `reason:"scope"`，按历史跳过记 `"gated"`，小差异跳过但另有强制项时记 `"small-diff"`，发起方读不到入选清单、复查方读不到漏项材料、派发后失败、超时或只返回完整性失败记 `"error"`（完整性失败那条 CRITICAL 照常报告），这几种都是 `dispatched:false`；漏项复查没触发就不记；本轮没有清单轮次时整个对象省略。简化检查的 `findings` 记它这一轮的全部建议，建议一律算 informational。不计质量分不等于没有命中，零发现如实记零。

`advisory` 和 `lines_removable` 属于本轮检查结果，正式账本按 `parax-review-log.ts` 的字段记录。把实际处理结果写入正式记录的 `findings` 时，记录 action、file 和 confidence；action 为 fixed、auto-fixed 或 skipped，confidence 为 1 到 10 的整数，skipped 必须有实际文件路径；未决定不能伪造处置。由 `parax-review-log.ts` writer/reader 校验并保存记录，`parax-checklist-stats.ts` 按实际派发和全部发现数计数，供下一轮按历史命中情况跳过条件项时使用。

## Flow

```text
编写选择 → 八类选择表 → 按范围完整读取；范围不明读全八类（两个宿主相同）
确认调用方是 review 或 ship → 不是就拒绝
Codex 宿主 → 评审阶段这一段为空：不派发清单、不做简化检查和漏项复查；本轮没有清单轮次（质量分 10.0，不记 checklists）
Claude 宿主：
  → 从仓库根目录检测技术栈、框架和范围，按 BASE_BRANCH 解析共同祖先并交给检查方
  → Git 文本增删数＋未跟踪文件行数（链接只计链接文本）；文件有变更但行数为零仍有目标
  ├─ no-diff → 不派发、不记 checklists，结束本段
  ├─ unresolvable → 八类及简化材料全选，读取全部材料并检查
  └─ 规模可知 → 八类按选择表的范围选择；简化仅 diffLines > 100 时选择
       → 按历史命中情况跳过条件项（统计读取失败只略过历史筛选） → 最后强制包含 → 输出已选和跳过的名单
       ├─ <50 → 主审内联；强制项采用顺序方式
       └─ >=50 → 已选清单由 Claude 多个 Agent 并行执行
  → 并行派发前，发起方读全入选清单，把各自的全文、差异、技术栈、测试框架和适用经验交给对应审查方；清单读失败时报告原错，仅该项记 error，继续其余清单；读经验失败只略过该次经验
  → 审查方用收到的清单全文检查实际目标；目标不可读走完整性失败分支
  → 等所有检查完成、失败或取消 → 执行失败或没有可用结果记 error；成功结果按发现协议逐行解析
  → 合并本轮同一位置的同一实际问题，至少两份不同清单提出的置信度加一、最高 10；按置信度五档展示
  → 普通缺陷：问题数和质量分 max(0, 10−(2×critical+0.5×informational))；简化建议：[ADVISORY]，不计入二者
  → 简化结果：有建议显示预计净减行；无建议显示无可简化项；未运行或失败不显示成功结果
  → >200／critical／不可解析时派发漏项复查，复查方按路径读全材料，结合已合并的发现检查差异；材料读失败时报告原错，记 error 并保留已有发现
  → 统一 Fix-First
       ├─ 普通缺陷 → AUTO-FIX/ASK
       └─ 简化建议 → ASK → 获准后修改验证／接受不改／未决定保持未决定
  → 账本：checklists 对象按实际派发、跳过和失败记录；简化检查的建议计入它的命中统计，不因不扣分记成零
  → 统计读取 → 下一轮按历史命中情况跳过条件项
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 变更规模 | 从仓库根目录按 Git 原生增删数计文本，计入未跟踪文件和链接自身 | 共同祖先至当前工作树，向后续检查传根目录和基线 | 子目录、括号分支、强制颜色、未跟踪链接及 50/200 行用例 |
| 八类范围 | Testing/Maintainability/Engineering 常开，其他按选择表的范围；范围命令失败只使用已知条件 | 统一表驱动两种选择说明；选完输出已选和跳过名单 | 表和实际清单文件 |
| 简化范围 | 仅评审，规模可知且 >100 时选择；八类编写表不变 | REVIEW_PARALLEL_CHECKLISTS 读取 simplification 材料 | 100/101 行，编写阶段与评审阶段分别核对 |
| 简化强制选择 | 最后强制包含；小差异下顺序执行 | --simplification 或 --all-checklists；no-diff 仍不派发 | 小差异、普通规模、按历史跳过及真正空差异 |
| 小差异与无差异 | <50 内联，no-diff 不可强制 | 有强制才出现 checklists 对象 | 边界断言 |
| 无法解析 | 读取失败得到的 0 不算真实的小差异 | 八类和简化材料全部加载，完整性失败分支 | 失败文字与脚本测试，不输出虚假的 NO FINDINGS |
| 按历史跳过 | 0 发现且派发至少 10 次才跳过；读取失败只略过历史筛选 | 仅条件项，包含简化；security/data-migration 永不跳过 | 建议命中仍参与计数 |
| Claude 宿主 | 多个前台 Agent 并行派发 | 并行领域清单由发起方读全并传全文，漏项材料由复查方按路径读全 | Claude 输出 |
| Codex 宿主 | 评审阶段这一段为空；编写阶段选择表照常生成 | genReviewParallelChecklists 返回空内容；本轮没有清单轮次，质量分 10.0，不记 checklists | Codex 输出不含清单派发、简化检查和漏项复查 |
| 独立审查与发现格式 | 并行派发的清单各自独立执行，不带核心检查或其他清单的结论；小差异强制项由主审顺序检查 | 一行一条 JSON，必需和可选字段固定；无发现输出 NO FINDINGS；能写测试时给 test_stub | 字段、NO FINDINGS 与逐行解析 |
| 读经验失败 | 不算这份清单执行失败 | 派发者报告错误，不传残缺输出，照常派发 | 失败分支文字 |
| 普通缺陷合并和分数 | 本轮同一位置的同一实际问题合并并保留最高置信度；至少两份不同清单提出才加一，最高 10；按置信度五档展示 | 仅本轮非 advisory 缺陷算 max(0, 10-(2*critical+0.5*informational))，没有清单轮次为 10.0 | 普通问题数、分数与建议数分别核对 |
| 简化建议输出 | 五种 category，固定 INFORMATIONAL、advisory:true、checklist:simplification；只出建议，不报缺陷 | 独立 JSON 行；没有建议时为 NO FINDINGS | 有效字段和无结果两种输出，不把已存在保障当冗余 |
| 简化展示 | 普通缺陷后单列，不扣分、不计普通问题数 | [ADVISORY]；有建议输出预计净减行，无建议输出准确提示 | 仅建议、建议与缺陷混合、无建议及失败 |
| 简化处置 | 一律先 ASK | 获准后修改验证；接受不改记为 skipped；未回答不伪造 action | 机械建议也不自动修改，真实缺陷不降级 |
| gap sweep | >200 或 critical 或不可解析 | 接收真实合并结果及建议属性；材料读失败时保留已有发现，有结果才合并 | 门槛和统计；已触发但材料不可读记 error，未触发则省略 |
| 命中统计 | 全项目所有分支，账本持有 | 每份完成的清单及触发的漏项复查记 dispatched:true 和实际数量；scope/gated/small-diff/error 记 dispatched:false，不算真实派发，只返回完整性失败的清单记 error；漏项复查没触发不记；简化检查记它的全部建议，建议算 informational | 建议不扣分但不丢命中，零发现和失败分别处理，完整性失败记 error |
| 正式记录 | 本轮建议字段与正式账本字段分开 | writer/reader、checklists 与处置 findings，统计 reader 消费实际命中 | 固定字段和跳过记录要求保持，未决定不写已处置 |

## Dependencies

八份共享 references、simplification 与 gap-sweep；parax-diff-scope.ts、parax-checklist-stats.ts、parax-learning.ts；Claude 的代理接口；构建上下文的宿主名。正式记录按 `parax-review-log.ts` 的 checklists 与 findings 合同。

## Tests

免费验证使用 `test/gen-review-parallel-checklists.test.ts` 和 `test/checklists-selection-rules.test.ts`。后者核对正式评审文本中领域清单传全文、漏项复查传路径，以及 Codex 宿主的空段。提取实际生成的 Bash，在隔离 Git 中核对差异规模，用模拟命令核对未跟踪枚举失败以及普通和含空格安装路径的参数；用生成文本和材料断言核对选择、消费步骤引用、建议字段、非 advisory 计分、ASK、成功提示及命中统计规则。免费测试不派发真实代理；文字和结构断言只证明生成规则，模拟命令不证明真实后端或模型遵从。

独立付费验证两例：一例用多余封装验证能提出具体简化建议，另一例用已简洁但包含输入验证、错误路径和自检的实现验证不会误删必要保障。付费执行需单独批准，使用真实执行结果，不把拟定用例写成已经通过。
