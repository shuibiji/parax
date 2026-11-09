# gen-plan-selection-policy

## Purpose

`scripts/resolvers/gen-plan-selection-policy.ts`：选择正式计划并保留严格读取结果。

输入为 required、plan-review、plan-design-review、choose、standalone 或 skip。本次请求明确指定了要用的 Plan 路径时，严格读取该路径；没指定新路径但要求列出、说不是这份或要旧的时，列出全部正式 Plan 和各自的 Problem Statement 让用户选；没有这些要求时，保留流程已有路径；仍然没有路径时才做默认发现：先在当前分支的正式 Plan 里找：按文件名中完整的分支段（`--{branch}-plan-`）筛选，避免把相似分支混在一起；当前分支没有候选时，所有 mode 都再到全项目符合正式 Plan 命名规则的文件里找。两处都按文件修改时间选最新的一份，修改时间相同按完整路径倒序。选中后严格读取，再核对解析后的 Problem Statement 和当前目标：对得上就告诉用户选中了哪份和它的目标，保留完整 PLAN_SNAPSHOT 和准确 PLAN_FILE 继续；对不上就按没有找到 Plan 处理，走各 mode 的无计划出口。修改时间和分支匹配只决定先看哪一份，不证明这份 Plan 就是当前要做的事。用户没指定新路径、只说不是这份、要旧的或要求列出 Plan 时，即使已经有选中或带入的路径，也列出全部候选和各自的 Problem Statement 让用户选，不根据修改时间、Supersedes 或候选位置替用户决定要哪一份。新发布文件名为 `{user}--{branch}-plan-{YYYYMMDD}-{HHMMSS}.md`；作者与分支清理后都不会包含连续连字符，所以 `--` 是明确的分隔。默认选择不从缺少这个分隔的文件名猜分支；显式路径和候选列表仍使用严格读取。正式 Plan 的类别、完整命名和快照只由 [Formal Plan](../../plan-doc.md#formal-plan) 定义；当前分支、全项目和候选列表都先按这个命名筛选，不用宽泛的 `*-plan-*.md` 把工程清单等其他文件送入 Plan reader。真正的 Plan 正文损坏仍报错停止，不静默跳过。

发现候选时，当前分支、全项目和候选列表三处目录枚举都先检查真实退出码，再筛选和排序。枚举非零时保留错误并停止，不使用枚举失败前返回的部分文件列表，不返回 `NO_PLAN`，也不触发全项目查找；目录不存在或成功枚举后没有符合正式 Plan 命名规则的文件，按无计划处理。

## Flow

```text
构建时检查 mode → 非法 → 拒绝构建
              → 合法 → 生成以下选择规则
用户在本次请求中明确指定了路径 → 严格读取
没指定新路径但要求列出／说不是这份／要旧的 → 列出项目全部正式 Plan 和各自 Problem Statement 并严格读取 → 用户选择
没有更换要求、流程已有路径 → 保留并严格读取
无路径 → 只按 Formal Plan 完整命名发现候选，其他产物不进入 Plan reader
       → 按双连字符后的完整分支段筛选 → 有候选 → 按修改时间取最新一份
                                    → 无候选 → 全项目正式 Plan → 有候选 → 按修改时间取最新一份
                                                             → 无候选 → 无计划出口
       → 严格读取 → 核对 Problem Statement 和当前目标
            → 对得上 → 告诉用户选中的文件和目标，继续
            → 对不上 → 无计划出口
无计划出口：required → 前置 Skill 提议；plan-review、plan-design-review → 停止并建议先跑 /plan；
          choose → 交调用方分流；standalone → 独立运行；skip → 跳过报告
目录枚举失败 → 保留错误并停止；不使用部分候选，不当作无计划
读取失败 → 停止
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 非法 mode | 拒绝构建 | 抛出 unknown plan selection mode | 参数反例含原型链上的属性名 |
| 显式或已有路径 | 本次明确指定的路径，或没有更换、列出要求时的已有路径：不重新扫描 | 严格读取该路径，失败即停止 | 文本优先级断言 |
| 产物类别 | 正式 Plan 与工程清单分别消费 | 三种候选扫描统一引用 Formal Plan 的完整命名，随后照常走选择和严格读取流程 | 同目录两类产物不混选；合法 Plan 不因分支名包含 test 被排除；坏 Plan 正文仍报错 |
| 目录枚举失败 | 保留真实错误和退出码并停止，不返回 NO_PLAN 或使用部分候选 | 当前分支、全项目查找、候选列表均先检查 find 的退出，再处理结果 | 提取真实生成脚本，用失败枚举及部分输出验证三条路径；正常空结果仍成功 |
| 默认候选 | 当前分支段内按修改时间取最新一份，不按作者；修改时间相同按完整路径倒序 | 执行默认 Bash 块并调用 read-published | 不同作者、main 与 topic-main、歧义文件名、修改时间与文件名时间相反、修改时间相同、无匹配、损坏计划 |
| 当前分支无候选 | 所有 mode 都到全项目正式 Plan 里按修改时间取最新一份；选中后读取失败仍停止，不换另一份 | 同一默认 Bash 块继续发现并严格读取 | 实际脚本验证跨分支选择、当前分支优先、排序和坏文件停止 |
| 自动选中但目标不符 | 按没有找到 Plan 处理，走该 mode 的无计划出口，不进入列表选择 | 读取后核对 Problem Statement 和当前目标 | 不符时输出无计划出口，不进入候选选择 |
| 无计划 | 全项目都没有候选，或自动选中的对不上：required 转前置 Skill 提议；plan-review、plan-design-review 停止并建议先跑 /plan；choose 交调用方明确分流；standalone 独立运行；skip 跳过报告 | 解释 NO_PLAN | 六种 mode 的出口各自输出 |
| 用户要求列出、说不是这份或要旧的（没指定新路径） | 展示全部准确路径和各自的 Problem Statement，让用户选；已经选中或带入的路径不再沿用 | 执行候选列表块并提问 | 候选实际脚本与提问文字 |

## Dependencies

注册表只传 mode。bin/parax-slug.ts 的 branch 清理；bin/parax-plan.ts read-published；PARAX_STATE_ROOT、SLUG、_BRANCH。发布、历史列表、相关搜索及本生成器的候选扫描共用 Formal Plan 的命名规则；选择优先级、按修改时间排序、各 mode 的无计划出口按本合同规则。使用该产物约定的命名规则和读取命令。

## Tests

test/gen-plan-selection-policy.test.ts、test/plan-discovery.test.ts、test/plan-selection-prose.test.ts；相关性展示和用户选择属于模型行为，不调用模型的断言测试不能证明模型执行时会遵守这些规则。

独立付费场景：`test/skill-e2e-dynamic-generators.test.ts` 中只把本生成器和封闭情境交给模型，核对自动选中的 Plan 与当前目标不符时走无计划出口，不运行整份 Skill；该场景不证明真实工具执行。运行须另行批准。
