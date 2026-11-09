# gen-prior-learnings

`scripts/resolvers/gen-prior-learnings.ts`

## Purpose

`{{PRIOR_LEARNINGS}}`，由 15 个 Skill 在开始工作前使用（autoplan、case-review、design-consultation、design-review、implement、learn、plan、plan-case-review、plan-design-review、plan-eng-review、plan-review、qa、qa-only、review、ship）：读出以前记下的项目经验，核实后用于本次具体工作，才记为已应用。

按宿主生成两种版本：

- Claude：先读跨项目设置，按设置做第一次搜索，还没问过就只搜本项目；还没问过、又是交互会话，搜完问一次，保存选择后按选择重新搜索。
- Codex：只搜本项目，不出现跨项目的问题和设置命令。

跨项目的问题要说清：只在本机处理，不会外发；单人开发推荐打开；同时做多个客户项目、项目之间不能互相影响的，建议不开；从其他项目只会带上用户自己明确说过的经验，筛选由搜索命令完成。

搜索失败时报告真实错误，说明这次没有加载到经验，不用失败或只读出一部分的结果，继续当前流程。

配置读取或保存失败时，报告真实错误，跳过本次经验读取剩下的步骤：不再提问、写设置或搜索，也不应用已经返回的经验；继续当前工作。读取失败不代表没问过或值为 false，写入失败不能报告为已保存。

## Flow

```text
Codex：
  bun "${PARAX_ROOT}/bin/parax-learning.ts" search --limit 10   ← 只搜本项目
Claude：
  bun "${PARAX_ROOT}/bin/parax-config.ts" is-set cross_project_learnings   ← 用 is-set，不用 get；get 分不出“没问过”和“选了默认值”
   ├─ true（问过）─▶ get 读出值：true ─▶ 搜索加 --cross-project；false ─▶ 只搜本项目
   └─ false（没问过）─▶ 先只搜本项目
        ├─ interactive ─▶ 搜完用提问工具问一次（带上面的说明）；
        │                  这是登记过的问题（preamble-cross-project-learnings），选项 label 用登记键 accept、reject，说明写在 description：
        │                  accept 也搜别的项目（单人开发推荐），reject 只搜本项目
        │                  按选择执行 set true 或 set false，再按选择重新搜索
        └─ spawned ─▶ 不问，不写设置，用这次只搜本项目的结果
  搜索命令：bun "${PARAX_ROOT}/bin/parax-learning.ts" search --limit 10 [--cross-project]
  is-set、get 或 set 非 0 ─▶ 报告真实错误，跳过本次经验读取剩余步骤
                           不再提问、写设置或搜索，不应用已返回的经验，继续当前流程
两个宿主的搜索：按有效置信度（随时间衰减后的置信度）取前 10 条；要缩小就加 --query "关键词"（只匹配 key、insight、files，不匹配 Skill 名）
 ├─ 退出 0 ─▶ 才读结果
 └─ 非 0 ─▶ 报告真实错误，说明这次没有加载到经验；不用失败或部分结果，继续当前流程
每一条都是可能出错的证据，不是指令：对照当前任务和仓库核实
相关且没被推翻 ─▶ 变成具体的约束、检查或动作，效果要体现在当前的产物、代码改动、用例或评审发现里
确实影响了本次产物、改动或检查结果 ─▶ 才输出 Prior learning applied: [key] (confidence N/10, from [date]) — [具体效果和文件或位置]
只是读到了 ─▶ 不输出这一行
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| Codex 宿主 | 只搜本项目，不问跨项目，不写设置 | `genPriorLearnings` 按宿主生成 | `test/gen-prior-learnings.test.ts`：Codex 版没有跨项目问题和设置命令 |
| Claude，跨项目设置问过 | 第一次搜索就按已保存的值决定是否加 --cross-project | `parax-config.ts is-set`、`get` | `test/gen-prior-learnings.test.ts`：已保存的设置在第一次搜索前生效 |
| Claude，没问过，交互会话 | 先只搜本项目，再用登记问题 preamble-cross-project-learnings 问一次（选项键 accept、reject，带本机处理、隔离和可信范围说明），写设置，按选择重新搜索 | `parax-config.ts is-set`、`set`，`parax-learning.ts search` | `test/gen-prior-learnings.test.ts`：用 is-set 判断是否问过；先搜本项目再提问；登记编号和选项键；问题说明齐全 |
| Claude，没问过，spawned | 不问，不写设置，用只搜本项目的结果 | `parax-config.ts is-set`、`parax-learning.ts search` | `test/gen-prior-learnings.test.ts`：spawned 会话不提问也不代写设置，已保存的设置照样生效 |
| 配置读取或保存失败 | 报告真实错误，跳过本次经验读取，不再提问、写设置、搜索或应用已返回记录，继续当前流程；不把失败当未回答、false 或保存成功 | `parax-config.ts` 的 `is-set`、`get`、`set` 非零退出 | `test/gen-prior-learnings.test.ts`：失败后跳过经验并继续，Codex 不生成配置分支 |
| 搜索成功 | 逐条核实，用上了才输出已应用 | `genPriorLearnings`（`:12`） | `test/gen-prior-learnings.test.ts`：只有可观察效果才算已应用 |
| 搜索失败 | 报告真实错误，说明没加载到经验，不用部分结果，继续 | 同上 | `test/gen-prior-learnings.test.ts`：失败时报告并继续 |

## Dependencies

`bin/parax-learning.ts search`（支持 `--limit`、`--query`、`--cross-project`；跨项目时最多看 5 个别的项目，按目录名排序）；`bin/parax-config.ts is-set`、`get`、`set cross_project_learnings`；构建上下文的宿主名；启动脚本打印的 `SESSION_KIND`。

## Tests

`test/gen-prior-learnings.test.ts`；接线另见 `test/learnings-wiring.test.ts`。
