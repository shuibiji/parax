# gen-plan-selection-policy

## Purpose

`scripts/resolvers/gen-plan-selection-policy.ts`：选择正式计划并保留严格读取结果。

输入为 required、plan-review、plan-design-review、choose、standalone 或 skip，以及构建上下文中的 Skill 名。显式路径优先，其次保留流程已有路径；没有这两者时，按 `--{branch}-plan-` 完整分支段发现候选，按文件名中的时间倒序选择，同秒按完整路径倒序。plan-eng-review 使用 required 时，当前完整分支段没有候选才按同一排序选择全项目最新的规范文件；其他调用方不自动跨分支选择。读取成功后保留完整 PLAN_SNAPSHOT 和准确 PLAN_FILE。不得根据 mtime、Supersedes 或候选位置替用户判断需求。新发布文件名为 `{user}--{branch}-plan-{YYYYMMDD}-{HHMMSS}.md`；作者与分支清理后都不会包含连续连字符，所以 `--` 是明确边界。默认选择不从缺少该边界的文件名猜分支；显式路径和候选列表仍使用严格读取。正式 Plan 的类别、完整命名和快照只由 [Formal Plan](../../plan-doc.md#formal-plan) 定义；分支、全项目和候选列表均先按该命名筛选，不用宽泛的 `*-plan-*.md` 把工程清单等其他文件送入 Plan reader。真正的 Plan 正文损坏仍报错停止，不静默跳过。分支匹配不证明任务相关，必须核对解析后的 Problem Statement 和当前目标。

发现候选时，三处目录枚举都先检查真实退出码，再筛选和排序。枚举非零时保留错误并停止，不消费部分结果，不返回 `NO_PLAN`，也不触发工程跨分支回退；目录不存在或成功枚举后没有规范候选，仍按原有无计划分支处理。

## Flow

```text
显式路径 → 严格读取
已有路径 → 保留并严格读取
无路径 → 按 Formal Plan 完整命名发现候选，其他产物不进入 Plan reader
       → 用户要求列出／拒绝默认 → 列出项目计划并严格读取 → 用户选择
       → 正常默认 → 按双连字符后的完整分支段筛选 → 时间排序 → 有候选 → 严格读取 → 通知文件与目标
                                             → 无候选 → 工程评审 required → 全项目规范文件 → 有候选 → 严格读取
                                                                                     → 无候选 → 前置 Skill 提议
                                                       → 其他调用方 → 按 mode 处理
目录枚举失败 → 保留错误并停止；不使用部分候选，不当作无计划
读取失败 → 停止；目标不符 → 列表选择；headless／spawned 不能选择 → BLOCKED
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 非法 mode | 拒绝构建 | 抛出 unknown plan selection mode | 参数反例含原型链名字 |
| 显式或已有路径 | 不重新扫描 | 严格读取该路径，失败即停止 | 文本优先级断言 |
| 产物类别 | 正式 Plan 与工程清单分别消费 | 三种候选扫描统一引用 Formal Plan 的完整命名，随后仍用原选择和严格读取流程 | 同目录两类产物不混选；合法 Plan 不因分支名包含 test 被排除；坏 Plan 正文仍报错 |
| 目录枚举失败 | 保留真实错误和退出码并停止，不返回 NO_PLAN 或使用部分候选 | 默认分支、工程全项目回退、候选列表均先检查 find 的退出，再处理结果 | 提取真实生成脚本，用失败枚举及部分输出验证三条路径；正常空结果仍成功 |
| 默认候选 | 按文件名时间选择而非作者或 mtime | 执行默认 Bash 块并调用 read-published | 不同作者、main 与 topic-main、歧义文件名、mtime 与时间相反、同秒、无匹配、损坏计划 |
| 工程评审本分支无候选 | 自动选择全项目最新规范文件；选中后读取失败仍停止，不换另一份 | 同一默认 Bash 块继续发现并严格读取 | 实际脚本验证跨分支选择、分支优先、排序和坏文件停止 |
| 无计划 | 工程评审 required 仅在全项目无候选时提议前置 Skill；其他 required 和两种规划评审不继续；choose 交消费方明确分流；standalone 独立运行；skip 跳报告 | 解释 NO_PLAN | 六种 mode 及工程调用方独立输出 |
| 要求旧计划或目标不符 | 展示全部准确路径及解析目标 | 执行候选列表块；交互提问；无人值守 BLOCKED | 候选实际脚本与提问文字 |

## Dependencies

注册表传入现有 BuildContext.skillName，不增加占位或 mode。bin/parax-slug.ts 的 branch 清理；bin/parax-plan.ts read-published；已有 PARAX_STATE_ROOT、SLUG、_BRANCH。发布、历史列表、相关搜索及本生成器的候选扫描共用 Formal Plan 的命名边界；选择优先级、按文件名时间排序、各 mode 的缺失出口保持本合同规则。只适配对应产物的名称与 reader，不新增发现命令或索引。

## Tests

test/gen-plan-selection-policy.test.ts、test/plan-discovery.test.ts；相关性展示和用户选择属于模型行为，免费断言不证明实际遵守。

独立付费场景：`test/skill-e2e-dynamic-generators.test.ts` 的 `Plan selection blocks a headless relevance mismatch`。只把本生成器和封闭情境交给模型，核对决定，不运行整份 Skill；该场景不证明真实工具执行。运行须另行批准。
