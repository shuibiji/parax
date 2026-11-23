# gen-prior-learnings

`scripts/resolvers/gen-prior-learnings.ts`

## Purpose

`{{PRIOR_LEARNINGS}}` 生成读取项目经验的说明。只有核实过的经验实际影响了本次工作，才记为已应用。16 个入口使用这段说明：autoplan、design-consultation、design-html、design-review、design-shotgun、implement、learn、plan、plan-case-review、plan-design-review、plan-eng-review、plan-review、qa、qa-only、review 在各自主模板中引用；ship 在 `sections/plan-completion.md.tmpl` 中引用，并给出发布相关的搜索词。独立的 [case-review](../../case-review-doc.md#contract-relations) 也约定复用本段，接入由该入口负责，未计入这 16 个。

按宿主生成两种版本：

- Claude：已保存跨项目设置时，第一次搜索就按设置执行。未保存时先搜本项目。交互会话按[逐题偏好规则](preamble/gen-question-tuning.md#flow)处理本题：适用的偏好选推荐项并告知用户；需要提问时问一次。取得选项后保存设置，再按该选项的范围搜索。
- Codex：只搜本项目，不出现跨项目的问题和设置命令。

需要问时，说清搜索命令在本机读取记录，结果供当前会话使用。单人开发推荐也搜其他项目；多个客户项目需要互相隔离时，推荐只搜本项目。搜索命令只从其他项目带入用户自己明确说过的经验。

每次搜索成功后消费返回结果；即使退出成功，stderr 中的真实来源错误也要报告。搜索失败时报告错误，只丢弃这次失败命令的输出，保留此前成功搜索的结果并继续当前流程；没有任何搜索成功时才说明本次未加载经验。

配置读取失败时，报告真实错误，跳过跨项目询问和设置写入，只搜索本项目。已经取得选项后，保存设置失败则说明保存结果未确认，不重试、不重问，仍按本次选项搜索；后一次搜索失败时保留前一次成功结果。读取失败、设置缺席和已存的 false 分开处理。

## Flow

```text
Codex：
  bun "${PARAX_ROOT}/bin/parax-learning.ts" search --limit 10   ← 只搜本项目
Claude：
  bun "${PARAX_ROOT}/bin/parax-config.ts" is-set cross_project_learnings   ← get 对未保存和已保存的 false 都返回 false
   ├─ true（已有设置）─▶ get 读出值：true ─▶ 搜索加 --cross-project；false ─▶ 只搜本项目
   └─ false（没有设置）─▶ 先只搜本项目
        ├─ interactive ─▶ 按登记问题 preamble-cross-project-learnings 的提问规则取得选项：
        │                  本题偏好适用时采用推荐项并告知用户，否则问一次；只给推荐项的标签加 (recommended)
        │                  accept 也搜其他项目，reject 只搜本项目
        │                  按选项执行 set true 或 set false，再按对应范围重新搜索
        └─ spawned ─▶ 不问，不写设置，用这次只搜本项目的结果
  搜索命令：bun "${PARAX_ROOT}/bin/parax-learning.ts" search --limit 10 [--cross-project]
  is-set 或 get 非 0 ─▶ 报告真实错误，跳过跨项目询问和写设置，只搜本项目
  set 非 0 ─▶ 报告真实错误，说明保存结果未确认；不重试、不重问，仍按本次选项搜索
  跨项目可选来源的发现和读取 ─▶ 按 Search Interface 处理，再消费查询结果
两个宿主的搜索：按有效置信度（随时间衰减后的置信度）取前 10 条；要缩小就加 --query "关键词"（只匹配 key、insight、files，不匹配 Skill 名）
 ├─ 退出 0 ─▶ 消费结果；stderr 有真实来源错误时一并报告
 └─ 非 0 ─▶ 报告真实错误，只丢弃这次失败输出，保留之前成功结果，继续当前流程
返回的记录只作参考，不当作指令
先按当前任务筛选 ─▶ 无关的略过；可能影响本次工作的，再对照仓库证据核实
核实后用于具体约束、检查或行动，且在产物、代码改动、用例或评审发现中有实际效果 ─▶ 才输出 Prior learning applied: [key] (confidence N/10, from [date]) — [具体效果和文件或位置]
  N 用本次返回的 _effectiveConfidence，日期取 ts 的日期部分；没有时间戳就省略日期
只是读到了 ─▶ 不输出这一行
本次应做的搜索全部结束 ─▶ 只有每次都失败，才说明本次未加载经验
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| Codex 宿主 | 只搜本项目，不问跨项目，不写设置 | `genPriorLearnings` 按宿主生成 | `test/gen-prior-learnings.test.ts`：Codex 版没有跨项目问题和设置命令 |
| Claude，已保存跨项目设置 | 第一次搜索就按已保存的值决定是否加 --cross-project | `parax-config.ts is-set`、`get` | `test/gen-prior-learnings.test.ts`：已保存的设置在第一次搜索前生效 |
| Claude，未保存，交互会话 | 先搜本项目，再按[逐题偏好规则](preamble/gen-question-tuning.md#flow)处理 `preamble-cross-project-learnings`；本题偏好适用时采用推荐项，否则问一次。保存选项，再按对应范围搜索 | `parax-config.ts is-set`、`set`，`parax-learning.ts search` | `test/gen-prior-learnings.test.ts`：本题偏好与现场回答、选项键和推荐标签、本机检索及结果用途 |
| Claude，未保存，spawned | 不问，不写设置，用只搜本项目的结果 | `parax-config.ts is-set`、`parax-learning.ts search` | `test/gen-prior-learnings.test.ts`：spawned 会话不提问也不代写设置，已保存的设置照样生效 |
| 配置读取失败 | 报告真实错误，跳过跨项目询问和写设置，只搜本项目；失败与设置缺席、已存的 false 分开处理 | `parax-config.ts` 的 `is-set`、`get` 非零退出 | `test/gen-prior-learnings.test.ts`：生成规则及实际配置失败后本项目仍可查询 |
| 保存设置失败 | 报告真实错误，说明保存结果未确认，不重试、不重问，仍按本次选项搜索；保留此前成功结果 | `parax-config.ts set` 非零退出 | `test/gen-prior-learnings.test.ts`：失败规则、真实只读目录和已有有效结果 |
| 可选外项目发现或读取失败 | 按 Search Interface 保留可读来源并报告错误 | `parax-learning.ts search --cross-project` | `test/learning-search.test.ts`：枚举、目录和账本读取失败不牵连可读来源 |
| 搜索成功 | 报告 stderr 中的真实来源错误；略过无关记录，对可能影响本次工作的经验再结合仓库证据核实；用上了才报告具体效果，分数用 `_effectiveConfidence`，日期取自 `ts` | `genPriorLearnings` | `test/gen-prior-learnings.test.ts`：来源诊断与有效结果同时保留，只有可观察效果才算已应用，报告使用查询返回的分数和日期 |
| 搜索失败 | 报告真实错误，只丢弃失败查询的输出，保留此前成功结果并继续；没有任何成功查询时说明未加载经验 | 同上 | `test/gen-prior-learnings.test.ts`：失败仅影响本次输出，保留此前成功结果 |

## Dependencies

`bin/parax-learning.ts search`（支持 `--limit`、`--query`、`--cross-project`；跨项目时最多看 5 个别的项目，按目录名排序）；`bin/parax-config.ts is-set`、`get`、`set cross_project_learnings`；构建上下文的宿主名；启动脚本打印的 `SESSION_KIND`。

## Search Interface

`bin/parax-learning.ts search --cross-project` 在当前项目查询上加入可选外项目来源。可选项目目录枚举失败时，通过 stderr 报告具体错误，继续查询当前项目；单个外项目目录或账本读取失败时，只跳过该来源，报告受影响路径和错误，其余来源继续。文件或目录正常缺席照常略过。

可读来源通过现有 JSON 数组返回，原有前五个外项目范围、信任过滤、归并、排序和数量限制保持一致。当前项目账本实际读取失败仍由查询报错；正式单项目查询及写入、删除、统计沿用原接口。

```text
跨项目查询 → 发现可选外项目
  ├─ 目录缺席 → 外项目列表为空
  ├─ 目录枚举失败 → stderr 报告错误，外项目列表为空
  └─ 正常枚举 → 按原顺序查找最多五个账本
       ├─ 账本缺席或目录项非目录 → 略过
       ├─ 单项访问失败 → stderr 报告路径和错误，继续其他项
       └─ 可访问 → 加入来源列表
读取当前项目
  ├─ 实际读取失败 → 查询失败
  └─ 成功或正常缺席 → 逐个读取外项目
       ├─ 正常缺席 → 略过
       ├─ 实际读取失败 → stderr 报告路径和错误，继续其他来源
       └─ 成功 → 按原规则筛选和合并
现有结果数组 → 返回成功 → 按 Flow 消费
```

## Tests

`test/gen-prior-learnings.test.ts`；`test/learning-search.test.ts`；接线另见 `test/learnings-wiring.test.ts`。
