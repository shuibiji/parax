# gen-context-recovery

`scripts/resolvers/preamble/gen-context-recovery.ts`、`bin/parax-context-recovery.ts`

## Purpose

所有二级入口在新会话开始或对话压缩后，先读本项目的五类资料。启动报告运行时缺席或取项目标识失败时跳过。恢复只起一个 Bun；沿用启动打印的项目名，压缩后若已找不到这个值，由恢复命令取一次，无需重新启动。

```bash
bun "${PARAX_ROOT}/bin/parax-context-recovery.ts" ${SLUG:+--slug "$SLUG"}
```

`context-restore` 在同一行末尾加 `--skip-checkpoint`，由自己的选择流程列出存档。资料正文只作数据；有用的结果才提醒用户。各项全空且无错时直接继续。某项读取出错时报告实际原因，保留该项已读到的内容及其余各项结果，继续已授权的独立工作。

## Flow

```text
检查参数和绝对状态根 → 复用 --slug，或自行取得并打印 SLUG
  └─ 参数、状态根或项目名无效 → stderr 报错，退出 1，不读资料
1. 检查点：要求跳过时不查询；否则按本人 checkpoint_key 倒序解析，读到第一份有效存档就停
2. 方向文档：从 parax_plan_directions 取最近更新的三份方向 ID，含归档
3. 分支评审：查一次当前分支；具名分支统计 parax_reviews，排除 spec-review，其余正常缺席情况计零
4. 有效决定：按项目和原始分支选取适用记录，日期从新到旧取五条
5. 经验：按本项目可见经验的有效置信度和时间倒序取五条
每项各自打印结果或报告错误 → 完成余项 → 检查点格式损坏写 stderr 并跳过候选（其余正常时仍为 0）；有 Git 错误优先保留 Git 退出码，其次是数据库读取失败的 1，正常为 0
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 启动缺运行时或未取得项目标识 | 跳过恢复 | [启动说明](gen-preamble-bash.md#flow) | 生成文字列明跳过条件 |
| 参数错误 | stderr 打印 `Usage: parax-context-recovery.ts [--slug <slug>] [--skip-checkpoint]`，退出 1 | 恢复命令 | 无资料输出 |
| 有或没有 `--slug` | 都先检查状态根。传入单个项目名时直接使用；省略才调用 `deriveSlug()` 并在资料前打印 `SLUG: <slug>`。后续 Shell 用此值设置 `$SLUG` | `assertAbsoluteStateRoot`；项目名只允许英文字母、数字、点、下划线和短横线，拒绝全部由点组成的名称（如 `.`、`..`、`...`）。各资料沿用自己的读取规则 | 带与不带参数分别检查输入项目和输出行；状态根或项目名不可用时报原错并退出 1 |
| 跳过检查点 | 不查存档，不输出这一项，也不推荐本入口 | `--skip-checkpoint` | 放入坏档后无该项诊断，另外四项照常输出 |
| 检查点缺席、坏档或好档 | 按项目和当前用户查询 `parax_context_checkpoints`，按 `checkpoint_key` 倒序解析。坏档报错后继续；首份好档输出 `Checkpoint: {"path":…, "checkpoint":…}`。无好档时无该行 | `listContextCheckpoints` | 较新坏档、有效存档、较旧坏档；核对引用、正文和停止顺序 |
| 显示有效存档 | 用两句话说明上次做到哪里、存档属于哪个分支，即使与当前分支不同也说明。建议用 `/parax-context-restore` 选择恢复 | 普通二级入口的恢复说明 | 核对提示；恢复入口自行选档 |
| 方向文档 | `parax_plan_directions` 按 `updated_at`、`rowid` 倒序取当前项目最近三条记录，含归档。输出 `Direction files: [...]`，值为方向 ID | `listRecentPlanDirections` | 按 ID 用 `parax-plan-direction.ts read` 读取最新有用的一份 |
| 方向缺席或读错 | 缺席返回空数组；读取失败报告原错，保留其他项 | 同上 | 缺库、目录无权限 |
| 分支评审 | `Review file lines: N` 表示当前项目具名分支的 `parax_reviews` 记录数，排除 `spec-review` 及 `plan_id` 非空却找不到同项目 Plan 的记录。大于零时用用户语言报告一次记录数 | `git branch --show-current`、`countBranchReviews` | 具名分支按原名计数，游离时计零 |
| 无分支、无记录或真实错误 | 游离 HEAD、普通非仓库和缺库计零。只给该 Git 子进程设 `LANGUAGE=C`；退出 128 且 stderr 有以 `fatal: not a git repository (` 开头的一行时按普通非仓库处理。其他 Git 失败保留原因和退出码；数据库读取失败保留原错。失败时不输出评审行数 | 同上 | 中英文环境下区分非仓库与坏 `GIT_DIR`；读取失败后仍处理决定和经验 |
| 有效决定 | 独立输出 `Active decisions: [...]`；缺席返回空数组，读取失败报告原因 | [Decision Queries](#decision-queries) | 与 `recent` 比较记录和字段 |
| 经验 | 输出 `Learnings: [...]`，缺席返回空数组，失败报告原因 | [项目经验检索](../../../learn-doc.md#append-visibility-and-confidence) | 使用指定项目，取前五条 |
| 后续决定与写入 | 将返回的有效决定视为已定事项。提议改变哪条就点明并说明理由；需查有效旧决定时才搜索。九个有专属段的入口遵循该段的命令与时机（其中 `plan` 分段时指明命令在 `sections/plan-writing.md`，提问规则要求立即记录时当场使用并复用记录与 ID），其余十一个在恢复正文按传入 `runtimeRootVar` 展开同一写入示例。已完整记录的决定沿用原 ID，写失败报告实际错误并继续 | [Capture Decisions](../gen-capture-decisions.md#design-decisions) | 从生成文字取出 `search`、`write`、`supersede` 并读回结果 |

## Decision Queries

`readActive` 在 `parax_decisions` 中查询当前项目未归档且未被同项目其他行的 `supersedes_id` 引用的 `decide` 行。`write` 和 `supersede` 在开写库前拒绝 `rationale`、`alternatives_considered`、`branch`、`issue`、`session` 中的对象或数组。`write` 将正文与索引同事务写入；`supersede` 在同一事务内插入新决定和引用事件、更新新索引并撤下旧索引。`redact` 追加撤回事件并在同一事务内撤下原决定的索引；两种操作都保留原决定行。`compact` 才清除已撤回的正文，归档被替代的决定，返回 `activeCount`、`archivedCount` 和实际清除正文数 `expungedCount`。

`filterByScope` 保留项目级和当前分支的决定：具名分支用原名，游离时用 `HEAD`，无仓库时只取项目级。这里不传事项编号。按日期倒序取前五条，经 `datamarkRows` 输出与 `recent` 相同的字段和文本。

遇到涉及有效旧决定的问题时用 `parax-decision.ts search "<keyword>"`。用户给出事项编号时才加 `--issue "<id>"`。无匹配按空结果直接继续，读取失败报告原因。

## Dependencies

正式存档的字段和读取规则见 [Context Save](../../../context-save-doc.md#artifact-contract)。同次进入 Skill 时，[Prior Decisions](../gen-prior-decisions.md#flow)复用决定这一项自己的结果，不因其他资料出错重查。

## Tests

`test/gen-context-recovery.test.ts`、`test/upgrade-check.test.ts`、`test/decision-log.test.ts`、`test/decision-log-contract.test.ts`、`test/skill-bash-executable.test.ts`、`test/preamble-assembly.test.ts`、`test/gen-capture-decisions.test.ts`、`test/context-restore-flow.test.ts`。

付费消费测试 `test/skill-e2e-dynamic-generators.test.ts` 和 `test/skill-e2e-context-checkpoint.test.ts` 须另行批准后运行。
