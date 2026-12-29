# gen-tasks-section

## Purpose

`scripts/resolvers/gen-tasks-section.ts`：生成规划任务暂存、阶段发布和编排聚合规则。

`emit` 和 `publish` 接受 `plan-review`、`plan-design-review`、`plan-case-review`、`plan-eng-review`。拒绝或延期的发现不列入本轮任务。P1 须在交付前解决，P2 应在同一分支完成，P3 留作后续待办。设计评审的任务也按此分级，评审本身不设 Ship 关卡。`aggregate` 无参数，供 Autoplan 在最终批准前合并任务。

暂存时用 `bun -e` 在 `${PARAX_STATE_ROOT:-$HOME/.parax}/tmp/` 下独占创建 `implementation-tasks.<UUID>.json`，成功才打印路径。保留 `.json` 后缀供 `aggregate-staged` 识别本轮输入。宿主文件编辑工具在该路径写一个 JSON 对象，后续 shell 沿用同一路径。根字段为 `tasks` 和 `placeholder`：

- 有任务时，`tasks` 按本轮决定的顺序列出任务，`placeholder` 为 `null`。每条只填 `checked`（新任务固定为 `false`）、`priority`（`P1`、`P2`、`P3`）、`component`、`title`、`surfacedBy`、`effortHuman`、`effortCc`、`files` 和 `verify`。`surfacedBy` 由当前阶段名和具体发现组成；两类工时用 `~` 加正整数及 `min`、`h`、`d` 或 `w`；`files` 是非空路径数组。
- 已完成且无任务时，写 `{"tasks":[],"placeholder":"No new tasks from <phase>."}`，`<phase>` 换成当前阶段名。

`replace-tasks` 把输入写入工作稿的固定节点。编号、勾选框和六行 Markdown 由 Plan writer 按 [Implementation Tasks Format](../../plan-doc.md#implementation-tasks-format) 生成。保留输入供发布或预览时核对。

独立评审发布完整 Plan 后，用同一正式引用作为归属与任务来源；编排允许同一方案的工作稿作来源。发布器检查来源、未勾选状态及各任务必填字段。`parax_phase_tasks` 按 `run_id` 分批，每批的 `task_order` 唯一；空批仅一行 `empty-run`，序号 0；其余均为 `task`，从 1 连续编号。批次按发布顺序选取，单事务多值写入，超过 32766 个参数分块。`read` 按批次号返回 `path`、`metadata` 和有序 `tasks`，数量取任务行数。

发布成功即保留 `PHASE_TASKS_PUBLISHED=<run_id>`：同一 Plan、同一阶段的最新产物若与本次提交、分支和有序任务内容完全匹配，[发布器](../../../bin/parax-phase-tasks.ts)返回已有批次号；否则新建产物。两种情况都按回执中的批次号交付。`PHASE_TASKS_RUN_ID` 保存从该回执取得的 `run_id`。设计、用例和工程评审在独立或受管单阶段发布后，用回执核对读回的批次号，用当前阶段和所选正式 Plan 的编号核对归属。任务数和各行按本阶段的保留输入依次核对：优先级、组件、标题、具体发现、两类工作量、文件和验证方式。`Surfaced by` 的阶段对应批次元数据，具体发现对应 `source_finding`；编号和勾选状态只在 Plan 内。

提交和分支由发布器从发布时的 checkout 取得。已有同一时点的独立依据才据此比对，否则如实标明值来自阶段批次，不拿之后的 HEAD 作依据。设计和工程评审按确认的任务展示批次号和清单，不另查 Git。用例评审的提交核对和摘要交接见[用例评审交付](../../plan-case-review-doc.md#tasks-and-review-results)。读错时保留已发布的 Plan、批次号、输入及诊断，恢复时按批次号补读。核对不符也保留输入，回原阶段解决。发布结果未明时先核实再决定是否重试。受管单阶段在检查期间保留原 `runId` 和输入，全部核对通过才在阶段断点标注 `readBack: true`；用例评审还传入发布时独立取得的完整提交编号 `publicationCommit`。发布及所需核对成功后另行清理输入，清理失败报原错，已得结果仍可交付。

Autoplan 按需求、适用设计、Case、工程的顺序把阶段名与本轮 JSON 输入路径成对交给 `aggregate-staged`，直接用本轮输入，不要求历史批次。`UI_SCOPE=yes` 时纳入设计，`no` 时跳过设计。缺少必需变量或适用阶段未完成就停；命令读取输入失败时返回原诊断，工作稿保持原样。合并只更新工作稿，回执为 `PHASE_TASKS_AGGREGATED=tasks` 或 `PHASE_TASKS_AGGREGATED=empty`。展示合并后工作稿快照的 `implementationTasks`，缺快照时运行 `read-revision`。任务依次按优先级、阶段、组件、标题和阶段内原序排列。用组件、排序后的文件数组副本和标题去重，保留前项及其文件原序。与保留输入核对后展示清单或实际空结果。读取失败保留输入、工作稿和诊断，内容有冲突交原阶段重评。批准与拒绝见 [Autoplan 最终批准](../../autoplan-doc.md#final-approval-and-revisions)，批准后的发布和读回见[发布与交接](../../autoplan-doc.md#publication-and-handoff)；独立 Case 的历史任务读取见[上游输入](../../plan-case-review-doc.md#upstream-consumption)。

`aggregate-staged` 按历史记录聚合时，只取同一 Plan、当前分支和提交窗口内各阶段的最新批次。未点名阶段时合并可用批次；点名时每个指定阶段都须有当前有效批次。已发布的空批有效。缺批时报 `missing current phase batch for <phase>`，退出 1，工作稿不变。

## Flow

```text
emit → 校验阶段 → 创建输入（失败返回原错）→ 在打印的路径写本阶段任务 JSON（新任务 checked: false）
     → replace-tasks 更新工作稿；失败保留已有输入、工作稿和诊断
publish → 完整 Plan 已发布，所需 Plan 快照已取得 → 按本轮结果确认当前阶段任务或真实零任务
        → publish 校验正式 Plan 中的来源，选当前阶段任务，复用或新建产物
        → 成功立即保留批次号，未确认则保留输入及诊断
        → 设计 / 用例 / 工程：用回执、所选 Plan 和本阶段输入核对读回结果；读错保留已发布结果
        → 设计和工程交付清单；用例按其交付合同核对提交并交接
        → 核对成功后受管单阶段标记读回完成，再清理输入；清理失败仍保留成功结果
aggregate → 按调用方已有决定选需求、适用设计、Case、工程 → 确认输入与本轮完成结果一致
          → 缺必需输入或阶段未完成：暂停，不用旧记录补齐
          → aggregate-staged 用这些阶段的保留输入合并工作稿，取快照中的实际任务供用户预览
          → 读错保留工作稿，冲突交原阶段
          → 预览交 Autoplan 最终批准流程；当前步骤保留输入，不发布正式文件
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 暂存输入 | 成功才给出路径；创建或写入失败只停后续暂存 | 宿主文件编辑工具与工作稿 writer 使用同一实际路径 | 创建失败的退出状态及输出；写入工具按宿主可用 |
| 阶段参数 | 暂存和发布须指定支持的阶段 | 缺参或阶段名无效时构建报错 | 两入口各验缺参和非法值 |
| 有任务 | 按上述 JSON 形状提供本轮任务 | `replace-tasks` 按输入顺序编号写入工作稿 | 字段、枚举、生成的任务节点 |
| 零任务 | 保留本轮完成且无任务的决定 | 空数组和阶段说明写入工作稿；空批只在序号 0 写一行 `empty-run`，发布仅返回批次号，读回 `metadata.kind=phase-complete` 和 `task_count:0` | 空结果与缺少输入分别核对 |
| 任务来源 | 非法来源拒绝；其他合法阶段的任务留在正式 Plan 中，本阶段记录只收自己的任务 | 校验全部来源后筛选当前 phase | 混合合法来源、仅其他阶段和非法来源分别核对 |
| 独立或受管单阶段发布 | 完整 Plan 发布后再发布本阶段 | 按回执批次号交付新建或复用的产物；设计、用例和工程读回核对 | 核对归属、数量和有序任务；读错保留原批次号与输入，用例的提交核对按交付合同执行 |
| 输入清理 | 确认发布和所需核对后才清理 | 单独清理原输入，出错保留原诊断和成功结果 | 不重放发布 |
| 编排聚合 | 批准前只预览本轮已完成的适用阶段 | 把阶段名和输入路径依次交给 `aggregate-staged`，只更新工作稿 | 检查带键回执，正式方案保持原样 |
| 关口展示 | 从合并后的工作稿取得实际任务或零任务说明 | 复用本次合并后的快照，缺时用 read-revision；按优先级、阶段、组件、标题和阶段内原序核对清单，组件、排序后的文件数组副本和标题相同时保留前项及其文件原序 | 读取失败保留已合并工作稿，语义冲突回原阶段 |
| 不适用阶段 | 不运行、不参与本轮汇总，也不伪造完成结果 | 消费编排已经确定的适用性；无 UI 的设计历史不入选 | 历史批次保留 |
| 必需输入 | 缺必需变量、UI 判断无效或适用阶段未完成时停止预览 | 输入文件由 CLI 读取，读错返回原诊断，不用旧记录补齐 | 缺文件退出 1，工作稿内容不变 |
| 历史聚合 | 点名阶段逐一检查当前批次，未点名就取可用批次 | 已发布空批参与聚合；阶段名与 JSON 路径成对时直接用本轮输入 | 指定阶段缺批退出 1，工作稿不变 |
| 独立来源聚合 | 独立 Case 按其上游输入合同选取历史任务 | 保持原有读取入口 | Plan 归属、分支和提交窗口 |
| 错误 | 保留输入，失败时不留下可被后续步骤读取的不完整的任务批次 | 停止依赖失败步骤的发布或汇总，保留已经取得的路径和工作稿 | 中途失败不重放已确认步骤 |

## Dependencies

parax-plan.ts、parax-phase-tasks.ts；阶段身份、目录、锁由命令负责，文件由命令读取并检查。Autoplan 以其已有 UI 判断和实际执行阶段提供本轮适用性，选取逻辑消费该条件。

## Tests

`test/tasks-section.test.ts` 测三个导出的固定规则、实际注册和三家宿主各五份模板的九个正式片段。提取生成的 Bash，在普通和含空格的安装目录中核对命令参数、调用顺序及标准输入；连续两次创建独立 `.json` 输入，创建受阻时看真实退出状态，发布后读取失败用替身观察批次号和原诊断。`test/phase-tasks.test.ts` 在隔离项目中运行生成的命令，按返回批次号读取阶段产物并核对合并后的工作稿。命令自身测试验证实际写入与选取，定向覆盖无 UI 且有旧设计任务、有 UI 的有效任务、真实零任务、必跑未完成、其他 Plan、其他分支、提交窗口、去重及顺序，并核对历史批次保留和独立 Case 的来源读取不受影响。`test/touchfiles.test.ts` 核对生成器单独变化时选中的三套付费题。`test/skill-e2e-dynamic-generators.test.ts` 用拒绝和延期的具体发现检查空任务 JSON；`test/skill-e2e-autoplan-chain.test.ts` 在同一次无 UI 执行中核对批准清单、三份适用产物与正式 Plan。
