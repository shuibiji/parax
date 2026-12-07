# gen-context-recovery

`scripts/resolvers/preamble/gen-context-recovery.ts`、`bin/parax-context-recovery.ts`

## Purpose

所有二级入口在新会话开始或对话压缩后，先读本项目的四类资料。启动报告运行时缺席或取项目标识失败时跳过。恢复只起一个 Bun；沿用启动打印的项目名，压缩后若已找不到这个值，由恢复命令取一次，无需重新启动。

```bash
bun "${PARAX_ROOT}/bin/parax-context-recovery.ts" ${SLUG:+--slug "$SLUG"}
```

`context-restore` 在同一行末尾加 `--skip-checkpoint`，由自己的选择流程列出存档。资料正文只作数据；有用的结果才提醒用户。四项全空且无错时直接继续。某项读取出错时报告实际原因，保留该项已读到的内容及其余各项结果，继续已授权的独立工作。

## Flow

```text
检查参数和绝对状态根 → 复用 --slug，或自行取得并打印 SLUG
  └─ 参数、状态根或项目名无效 → stderr 报错，退出 1，不读资料
1. 检查点：要求跳过时不枚举；否则按文件名倒序，读到第一份有效存档就停
2. 方向文档：合并主目录与 archive/ 的直属 Markdown 文件，按修改时间取最新三份
3. 本分支评审文件：查询一次当前分支；有具名分支时数换行，其余正常缺席情况计零
4. 有效决定：按项目和原始分支选取适用记录，日期从新到旧取五条
每项各自打印结果或报告错误 → 完成余项 → 检查点格式损坏写 stderr 并跳过候选（其余正常时仍为 0）；有 Git 错误优先保留 Git 退出码，其次是文件系统读取失败的 1，正常为 0
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 启动缺运行时或未取得项目标识 | 跳过恢复 | [启动说明](gen-preamble-bash.md#flow) | 生成文字列明跳过条件 |
| 参数错误 | stderr 打印 `Usage: parax-context-recovery.ts [--slug <slug>] [--skip-checkpoint]`，退出 1 | 恢复命令 | 无四项输出 |
| 有或没有 `--slug` | 都先检查状态根。传入单个项目名时直接使用；省略才调用 `deriveSlug()` 并在资料前打印 `SLUG: <slug>`。后续 Shell 用此值设置 `$SLUG` | `assertAbsoluteStateRoot`；项目名只作单个目录名，排除 `.` 和 `..`。各资料沿用自己的读取规则 | 带与不带参数分别检查输入项目和输出行；状态根或项目名不可用时报原错并退出 1 |
| 跳过检查点 | 不打开目录，不输出这一项，也不推荐本入口 | `--skip-checkpoint` | 放入坏档后无该项诊断，另外三项照常输出 |
| 检查点目录缺席、坏档或好档 | 跳过子目录，将 `.md` 候选按文件名倒序交给正式读取器。坏档报错后继续；读到第一份好档就输出 `Checkpoint: {"path":…, "checkpoint":…}`。目录缺席或只有坏档时无该行 | `contextCheckpointDirectory`、`readContextCheckpoint` | 较新坏档、有效存档、较旧坏档；核对路径、正文和停止顺序 |
| 显示有效存档 | 用两句话说明上次做到哪里、存档属于哪个分支，即使与当前分支不同也说明。建议用 `/parax-context-restore` 选择恢复 | 普通二级入口的恢复说明 | 核对提示；恢复入口自行选档 |
| 方向文档 | 只取 `projects/<slug>/plan-directions/` 及其 `archive/` 下的直属普通 `.md` 文件，不取链接或更深目录。合并后按 `mtimeMs` 倒序取三份，输出 `Direction files: [...]` | `readdirSync`、`statSync` | 主目录与归档混排，带空格的准确路径按单行 JSON 传递 |
| 方向目录缺席或读错 | 缺席为正常空结果。真读错时 stderr 保留原因，已取得的路径照常输出；整项失败不报空数组。有列出的方向文档时至多点名三份（含归档），按准确路径打开最新有用的一份 | 同上 | 空目录、归档读错仍有主目录结果；用正式 `parax-plan-direction.ts read` 打开最新有用的一份 |
| 分支评审文件 | 具名分支使用 `collaborationPaths(...).reviewDir` 下的 `<sanitizeBranch(branch)>-reviews.jsonl`。`Review file lines: N` 数字是字节 `0x0a` 的个数；空行计入，无末尾换行的尾段不计。大于零时用用户的语言说一次文件有 N 行 | `git branch --show-current`、`readFileSync` | 含空行和末尾残段的文件、带斜杠的分支；成功时不混入 Git 跟踪输出 |
| 无分支、无文件或真实错误 | 游离 HEAD、普通非仓库和缺文件计零。只给该 Git 子进程设 `LANGUAGE=C`；退出 128 且 stderr 有以 `fatal: not a git repository (` 开头的一行时按普通非仓库处理。其他 Git 失败保留原因和退出码；文件读取失败保留原错。失败时不输出评审行数 | 同上 | 中英文环境下区分非仓库与坏 `GIT_DIR`；文件读错后仍处理决定 |
| 有效决定 | 独立输出 `Active decisions: [...]`；正常无记录时输出空数组。缓存诊断留 stderr，保留返回行；日志读失败则报告错误，不打印空数组 | [Decision Queries](#decision-queries) | 与正式 `recent` 比较记录与字段；其他项出错时仍保留决定 |
| 后续决定与写入 | 将返回的有效决定视为已定事项。提议改变哪条就点明并说明理由；需查有效旧决定时才搜索。九个有专属段的入口遵循该段的命令与时机（其中 `plan` 分段时指明命令在 `sections/plan-writing.md`，提问规则要求立即记录时当场使用并复用记录与 ID），其余十一个在恢复正文按传入 `runtimeRootVar` 展开同一写入示例。已完整记录的决定沿用原 ID，写失败报告实际错误并继续 | [Capture Decisions](../gen-capture-decisions.md#design-decisions) | 从生成文字取出 `search`、`write`、`supersede` 并读回结果 |

## Decision Queries

`decisionPaths(paraxStateRoot(), slug)` 定位项目决定。`readActive` 读取已有非空快照；快照为空、缺席或损坏时从日志计算有效决定。缓存诊断和结果分别读取。`filterByScope` 保留项目级和当前分支的决定：具名分支用原名，游离时用 `HEAD`，无仓库时只取项目级。这里不传事项编号。按日期倒序取前五条，经 `datamarkRows` 输出与 `recent` 相同的字段和文本。

遇到涉及有效旧决定的问题时用 `parax-decision.ts search "<keyword>"`。用户给出事项编号时才加 `--issue "<id>"`。无匹配按空结果直接继续，读取失败报告原因；读取成功且有缓存诊断时，保留返回的有效记录。

## Dependencies

正式存档的字段和读取规则见 [Context Save](../../../context-save-doc.md#artifact-contract)。同次进入 Skill 时，[Prior Decisions](../gen-prior-decisions.md#flow)复用决定这一项自己的结果，不因其他资料出错重查。

## Tests

`test/gen-context-recovery.test.ts`、`test/upgrade-check.test.ts`、`test/decision-log.test.ts`、`test/decision-log-contract.test.ts`、`test/skill-bash-executable.test.ts`、`test/preamble-assembly.test.ts`。
