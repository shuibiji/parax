# gen-prior-learnings

`scripts/resolvers/gen-prior-learnings.ts`

## Purpose

`{{PRIOR_LEARNINGS}}`，由 15 个 Skill 在开始工作前使用（autoplan、case-review、design-consultation、design-review、implement、learn、plan、plan-case-review、plan-design-review、plan-eng-review、plan-review、qa、qa-only、review、ship）：读出以前记下的项目经验，核实后用于本次具体工作，才记为已应用。

按宿主生成两种版本：

- Claude：先读跨项目设置，按设置做第一次搜索，还没问过就只搜本项目；还没问过、又是交互会话，搜完问一次，保存选择后按选择重新搜索。
- Codex：只搜本项目，不出现跨项目的问题和设置命令。

跨项目的问题要说清：只在本机处理，不会外发；单人开发推荐打开；同时做多个客户项目、项目之间不能互相影响的，建议不开；从其他项目只会带上用户自己明确说过的经验，筛选由搜索命令完成。

每次搜索成功后消费返回结果；即使退出成功，stderr 中的真实来源错误也要报告。搜索失败时报告错误，只丢弃这次失败命令的输出，保留此前成功搜索的结果并继续当前流程；没有任何搜索成功时才说明本次未加载经验。

配置读取失败时，报告真实错误，跳过跨项目询问和设置写入，只搜索本项目。用户已明确选择后，保存设置失败则说明保存结果未确认，不重试、不重问，仍按本次选择搜索；后一次搜索失败时保留前一次成功结果。读取失败与未回答、false 分开处理。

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
  is-set 或 get 非 0 ─▶ 报告真实错误，跳过跨项目询问和写设置，只搜本项目
  set 非 0 ─▶ 报告真实错误，说明保存结果未确认；不重试、不重问，仍按本次明确选择搜索
  跨项目可选来源的发现和读取 ─▶ 按 Search Interface 处理，再消费查询结果
两个宿主的搜索：按有效置信度（随时间衰减后的置信度）取前 10 条；要缩小就加 --query "关键词"（只匹配 key、insight、files，不匹配 Skill 名）
 ├─ 退出 0 ─▶ 消费结果；stderr 有真实来源错误时一并报告
 └─ 非 0 ─▶ 报告真实错误，只丢弃这次失败输出，保留之前成功结果，继续当前流程
              └─ 此前也没有成功搜索 ─▶ 说明本次未加载经验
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
| 配置读取失败 | 报告真实错误，跳过跨项目询问和写设置，只搜本项目；失败与未回答、false 分开处理 | `parax-config.ts` 的 `is-set`、`get` 非零退出 | `test/gen-prior-learnings.test.ts`：生成规则及实际配置失败后本项目仍可查询 |
| 保存设置失败 | 说明保存结果未确认，不重试、不重问，仍按本次明确选择搜索；保留此前成功结果 | `parax-config.ts set` 非零退出 | `test/gen-prior-learnings.test.ts`：失败规则、真实只读目录和已有有效结果 |
| 可选外项目发现或读取失败 | 按 Search Interface 保留可读来源并报告错误 | `parax-learning.ts search --cross-project` | `test/learning-search.test.ts`：枚举、目录和账本读取失败不牵连可读来源 |
| 搜索成功 | 报告 stderr 中的真实来源错误，继续逐条核实结果，用上了才输出已应用 | `genPriorLearnings` | `test/gen-prior-learnings.test.ts`：来源诊断与有效结果同时保留，只有可观察效果才算已应用 |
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
