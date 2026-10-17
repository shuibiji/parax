# gen-review-completion-audit

`scripts/resolvers/gen-review-completion-audit.ts`

## Purpose

计划完成度审计，三个占位：

- `{{REVIEW_COMPLETION_AUDIT}}`：review 用，`genCompletionAudit("review")`；
- `{{SHIP_COMPLETION_AUDIT}}`：ship 用，`genCompletionAudit("ship")`；
- `{{SHIP_PLAN_VERIFICATION}}`：ship 用，`genShipPlanVerification`，执行 Plan 任务里的 Verify 检查。

两个阶段共用四段：条目提取、验证方式、对照差异、分组输出。具体路径必须检查是否存在，但只有“要求文件存在”的条目能据此判为完成；内容格式和功能仍按各自规则验证。存在不能抵消检查失败，也不能把缺少证据变成已完成。输出汇总的分母是实际列出的条目总数，各状态数量与逐项标记一致；Review 示例为 4/11 DONE，Ship 示例为 4/10 DONE。

## Flow

共用部分：

```text
条目提取：复选框、实现小节下的编号步骤、祈使句、文件级说明、测试要求、数据模型改动
  忽略：背景、问题和未定项、评审报告、明确推迟的（Future、Out of scope、P2-P4 等）
  最多 50 条，按 Plan 里出现的顺序取前 50 条；超出时注明 “Showing first 50 of N plan items.”，审计算不完整
验证方式：
  DIFF-VERIFIABLE ─▶ 对照分支差异
  CROSS-REPO ─▶ 兄弟仓库可达就用 [ -f 路径 ] 查：不在 ─▶ NOT DONE；只要求存在且文件在 ─▶ DONE
                要求内容或功能 ─▶ 继续验证实际要求；证据不足 ─▶ UNVERIFIABLE；仓库不可达 ─▶ UNVERIFIABLE
  EXTERNAL-STATE ─▶ UNVERIFIABLE，写明用户要手工查的系统和检查
  CONTENT-SHAPE（在别的仓库）─▶ 文件在就找目标仓库 package.json 里的 validate-*、lint-*、check-* 脚本跑，通过 ─▶ DONE，失败 ─▶ NOT DONE；没有脚本 ─▶ UNVERIFIABLE
  写了具体路径且仓库可达 ─▶ 必须查存在性；文件存在不能覆盖内容或功能的失败/不可验证结果
  相关代码发了不等于交付物发了；拿不准时选 UNVERIFIABLE
对照差异：DIFF_BASE 由 merge-base 得到
  有 ─▶ git diff "$DIFF_BASE" -p 和 git log "$DIFF_BASE"..HEAD
  没有 ─▶ 分支差异未知（不是空）：不用 git diff HEAD 顶替；只把 DIFF-VERIFIABLE 的条目判为 UNVERIFIABLE，其他条目照常验证
  结果：DONE、PARTIAL、NOT DONE、CHANGED（换了做法但目标达成）、UNVERIFIABLE；DONE 要严，CHANGED 可以宽，UNVERIFIABLE 要诚实
分组：TEST ─▶ Test Items；MIGRATION ─▶ Migration Items；CODE、CONFIG、DOCS ─▶ Implementation Items；
     CROSS-REPO 或 EXTERNAL-STATE ─▶ Cross-Repo / External Items；空组不输出
汇总：按逐项状态计数，分母为实际列出的总条目数
```

review：

```text
选来源：选中了确切的 Plan ─▶ 从 Plan 提取；没有 Plan，或 Plan 里提取不出条目 ─▶ 从后备来源提取
后备来源（按顺序）：
  1 提交信息：有 DIFF_BASE 用 git log "$DIFF_BASE"..HEAD，没有就看最近 20 个提交并说明可能早于本分支；
    只取带动作的提交背后的意图，跳过 WIP、tmp、squash、merge、chore、typo、fixup
  2 待办：bun parax-todos.ts check，只有退出 0 才用返回的 open 记录里和本分支相关的；
    退出 3 且 status=missing 表示没有待办文件；其他退出或 JSON 损坏时停止完成度审计并报告错误，不跳过来源或用部分记录；不读返回的 target 或根目录的 TODOS.md
  3 PR 描述：gh pr view --json body --jq .body
  三个都没有 ─▶ 跳过审计，输出 “No intent sources — skipping completion audit.”，不进结论关卡
每条都标来源：(plan) 或 (fallback)
PARTIAL、NOT DONE 的条目调查原因：范围砍掉、上下文耗尽、理解错需求、被依赖卡住、忘了；输出 DISCREPANCY、INVESTIGATION、IMPACT 三行
经验：来源是 plan ─▶ 用 parax-learning.ts log 记一条 pitfall
  退出非 0 ─▶ 保留输入和错误，按 Capture Learnings 核实实际保存情况并停下；不把报错等同没有写入
  来源是 fallback ─▶ 不记
和范围检查结合：NOT DONE ─▶ 缺失需求的证据；差异里不对应任何条目的 ─▶ 范围蔓延的证据
  高影响的差异 ─▶ 提问：A 现在补上，B 继续并把每条记成 P1 待办（按 TODO 规则的 add 模式逐条写，没拿到编号就等于悄悄丢掉），C 有意去掉
关卡：NOT DONE ─▶ 作为需要用户决定的发现进结论关卡；核心条目没做完不能直接批准
      UNVERIFIABLE ─▶ 一次问一条，写明具体的手工检查；推荐 Y 还是 N 按条目定（容易核实的推荐 Y，关键路径且用户犹豫的推荐 N）
      超过 5 条 ─▶ 先列出来，问逐条确认（默认）、缩小范围，还是明确接受一次性确认（附风险提醒）
```

ship：

```text
用父流程冻结的 PLAN_PATH，只读这个文件，不重新找 Plan
Plan 读不了 ─▶ 不输出计数，报告原因，由父流程走 audit_failed
准确 Plan 对应的独立 CASE 场景由 Step 9 单独检查，这里不读取嵌入 CASE，也不重复计数
没有可提取的条目 ─▶ 跳过并说明
关卡按优先级：
  1 有 NOT DONE ─▶ 提问：A 先补，B 照样发布并在 PR 里列出推迟的条目，C 有意去掉；1-2 条小的推荐 B，核心功能缺失推荐 A
  2 有 UNVERIFIABLE ─▶ 逐条确认 Y、N、D；任何 N ─▶ 停；全是 Y 或 D ─▶ 继续，把每个 Y 的证据写进 PR；超过 5 条同 review 的处理
  3 只有 PARTIAL ─▶ 在 PR 里注明，不阻塞
  4 全部 DONE 或 CHANGED ─▶ 通过
Step 8.1（genShipPlanVerification）：对判为 DONE 或 CHANGED、且 Verify 字段可执行的条目逐个运行，记 PASS、FAIL、SKIPPED
  任何 FAIL ─▶ 停，这一条回到关卡 1 当 NOT DONE
  PR 写 “Verification: N PASS, M FAIL, K SKIPPED”
  verification_result：什么都没跑 ─▶ skipped；跑了且有失败 ─▶ fail；跑了且全过 ─▶ pass
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 超过 50 条 | 取前 50 条并注明，审计不完整 | EXTRACTION_MATCHERS（`:11`） | `test/gen-review-completion-audit.test.ts`：50 条上限和顺序 |
| 具体路径缺文件 | 判 NOT DONE | 仓库可达时必须执行 [ -f ] | 独立测试核对缺失和可达条件 |
| 仅要求文件存在 | 文件存在即 DONE | CROSS-REPO 的存在性分支 | 独立测试覆盖两种生成模式 |
| 要求内容格式或功能 | 验证实际要求，不只查文件是否存在 | 沿用各自验证规则，存在不覆盖失败或不可验证 | 两种模式的输出规则反例 |
| 外部格式检查 | 已有 validator 通过为 DONE，失败为 NOT DONE，没有为 UNVERIFIABLE | 读取目标项目已有脚本并运行 | 独立测试确认原有 validator 三分支保留 |
| 兄弟仓库不可达 | 判 UNVERIFIABLE 并给需检查的内容 | 不冒充路径已验证 | 逐句核对生成文本 |
| 输出汇总 | 分母和各状态数均来自所列条目 | Review 示例 4/11 DONE；Ship 示例 4/10 DONE | 两种生成输出逐行统计，不只匹配固定数字 |
| 基线解析不出 | 只把依赖差异的条目判为 UNVERIFIABLE | CROSS_REFERENCE（`:53`） | `test/gen-review-completion-audit.test.ts`：基线未知时不当作空差异 |
| review 没有 Plan | 用三个后备来源 | REVIEW_HEAD（`:170`） | `test/gen-review-completion-audit.test.ts`：后备来源 |
| 后备待办 | 只用 check 退出 0 的 open 记录 | 同上 | `test/gen-review-completion-audit.test.ts`：待办只用解析结果 |
| 待办解析失败 | 停止审计，不使用部分内容 | `parax-todos.ts check` | 独立测试核对失败路径 |
| 三个后备来源都没有 | 跳过审计 | 同上 | `test/gen-review-completion-audit.test.ts`：没有来源时跳过 |
| 来源是 plan 的差异 | 记经验，失败按 Capture Learnings 核实保存情况并停下 | REVIEW_TAIL（`:229`）及既有经验读取接口 | `test/gen-review-completion-audit.test.ts`：只为 plan 来源记经验；非零不被描述为没有写入 |
| 高影响差异选 B | 逐条按 add 模式写待办 | 同上 | `test/gen-review-completion-audit.test.ts`：推迟时嵌入 add 规则 |
| review 关卡 | NOT DONE 进结论关卡，UNVERIFIABLE 逐条确认 | REVIEW_GATE（`:304`） | `test/gen-review-completion-audit.test.ts`：review 关卡 |
| ship 读冻结的 Plan | 只读 PLAN_PATH，读不了不输出计数 | SHIP_HEAD（`:327`） | `test/gen-review-completion-audit.test.ts`：ship 只读冻结的 Plan |
| Ship 的 CASE 场景 | 交 Step 9 消费准确 Plan 对应的独立 CASE，本审计不重复计数 | 沿既有独立 CASE 来源和职责分工 | 不要求嵌入 PARAX CASE REPORT，不将同一场景重复计入完成度 |
| ship 关卡四级 | 按优先级处理 | SHIP_GATE（`:351`） | `test/gen-review-completion-audit.test.ts`：ship 关卡顺序 |
| Verify 检查 | 逐个运行并记录结果 | `genShipPlanVerification`（`:390`） | `test/gen-review-completion-audit.test.ts`：三种结果的判定顺序 |

## Dependencies

`gen-todos-policy.ts` 的 add 模式；`bin/parax-todos.ts check`；`bin/parax-learning.ts log` 及 [Capture Learnings](gen-capture-learnings.md) 的保存确认规则；`{{BASE_BRANCH_DETECT}}` 得到的基线。Ship 的 CASE 来源遵守 [QA Methodology](gen-qa-methodology.md) 与已有独立 CASE 产物合同，不在完成度审计里另设读取流程。

## Tests

`test/gen-review-completion-audit.test.ts`；另见 `test/completion-audit-gaps.test.ts`。

独立付费测试：`test/skill-e2e-dynamic-generators.test.ts`。分别用 review 和 ship 两种生成输出核对模型的逐项完成状态：仅要求存在、内容检查通过、内容检查失败、没有检查器、缺文件和仓库不可达。只消费本生成器和封闭情境，不运行完整 Skill；不把模型回答当作真实命令执行。运行须另行批准。
