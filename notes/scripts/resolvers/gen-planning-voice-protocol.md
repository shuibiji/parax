# gen-planning-voice-protocol

## Purpose

`scripts/resolvers/gen-planning-voice-protocol.ts`：生成规划复核的输入边界、次序与结果解释。

导出三种 phase（plan-review、plan-eng-review、plan-case-review）、四种 source、文件系统边界、preflight 和 pass。

- 文件系统边界：每份复核提示开头写明，这是对本仓库的只读复核；不读取也不执行已安装的助手文件（`~/.claude/`、`~/.agents/` 下的内容，以及安装到仓库最上层的 `.claude/skills/` 和 `agents/openai.yaml`）；本仓库自己的源码，包括 `skills/`，属于复核对象。
- 所有 Codex 调用使用缓存搜索（`web_search="cached"`），由 Codex 适配器设置；Codex 宿主上不调用 Codex 自己。
- 单独运行的 plan-review 和工程评审：只在 Claude 宿主执行。配置关闭时整段跳过；读取配置失败时报告原错误，也跳过整段。两种情况都不探测、不换 Claude、不写外审记录。读到启用时先打印一行，说明这是标准步骤以及关闭方法（`bun "${PARAX_ROOT}/bin/parax-config.ts" set codex_reviews disabled`）。先调用 Codex 一次，只有不可用或失败才换一个全新 Claude，两次用同一份输入，每次最多五分钟。输入是最新一次严格读回的 Plan 工作稿（超过 30KB 时在 UTF-8 字符边界取前 30KB 并注明截断）、它的准确路径和仓库最上层目录；plan-review 另带本轮适用的 Plan Direction；都不带主审结论或另一份外审的输出。复核方要找主审漏掉的：没说出的假设、逻辑缺口、不必要的复杂度、没核实的可行性、缺失的依赖或先后顺序，以及这件事该不该做。
- Autoplan 和 Case（Claude 宿主）：两路复核：先让全新 Claude 盲审，再让 Codex 结合已有调查复核。两份提示共用同一套完整材料：最新一次严格读回的 Plan 工作稿、准确路径和仓库最上层目录；Case 另带同一个实际保存的 CASE 文件。盲审由全新 Claude 执行，不带主会话分析。Codex 可用时，等盲审返回后再跑带上下文的 Codex（最多十分钟）：上下文只补本阶段此前已有的调查和适用的前序阶段材料，Case 只补用例准备后已有的观察、真实决定和待核问题；不含本阶段盲审的输出，也不伪造还没形成的主审结论。配置关闭或 Codex 不可用时只跑盲审一路；配置读取失败时报告原错误，也保留盲审。Case 在实际用例准备和反证之后、完整行为主审之前使用。
- 各阶段复核重点：需求（前提是否成立、是不是该解决的问题、被轻易放弃的方案、半年后会后悔什么）；工程（架构、耦合、边界和错误路径、测试缺口、安全风险、隐藏的复杂度）；Case（每个 Then 能否验证、每条场景是否忠实表达 Plan 的需求、新读者是否还能发现遗漏、正常及适用的边界／失败／非法输入是否覆盖）。Case 两路提示都要求对这四组检查分别给出明确判断和依据；材料不足时说明无法判断，具体问题引用 Plan 证据。每条发现写清哪里不对、严重程度和具体修改。
- Codex 宿主上的 Autoplan 和 Case 不派外部复核方，明确记为 unavailable，两个共识计数为 0。
- 结果来源四种，只按实际取得的可用结果定：两路都有可用结果为 codex+subagent，只有 Claude 有可用结果为 subagent-only，只有 Codex 有可用结果为 codex-only，两路都没有可用结果为 unavailable。Codex 只接受 ok 且非空的结果，Claude 只接受完整非空的结果。Autoplan 的需求和工程阶段在两路返回后，先分别完整展示实际取得的 Codex 意见和 Claude 子代理意见（只有一路可用时展示那一路）；两路都可用时再按固定维度建共识表：每个维度记两路各自的判断，判断一致记 CONFIRMED，不一致记 DISAGREE（按偏好取舍处理），只有一路提出的严重问题照样标出；两个计数分别是 CONFIRMED 和 DISAGREE 的维度数。需求阶段的维度是前提是否成立、是不是该解决的问题、范围是否合适、备选方案是否充分考虑、半年后的走向是否稳妥；工程阶段是架构是否合理、测试覆盖是否够、性能风险是否处理、安全威胁是否考虑、错误路径是否处理、上线风险是否可控。Case 在两路返回后先分别完整展示实际取得的意见，只有一路时展示那一路；两路均可用时，按上述四组检查列出两边的实际判断，判断一致记 CONFIRMED，明确不同记 DISAGREE，两个计数分别是对应的检查组数。某组有一路未明确作答或无法判断时记 N/A，不计入一致或分歧数，也不增加复核调用来补数。只有一路发现的问题仍交主审用完整产物和仓库证据核实；两路共同确认存在问题也是判断一致，不因此把本轮结果记为 clean。可用意见少于两份时，共识记 N/A，两个计数为 0；单独外审始终只采用一份结果，两个计数为 0。都不可用时，Case 说明没有外部意见、继续之后的完整主审，不声称主审已经完成；其他流程保留已取得的主审结果，不虚构证据。

## Prompt Files

提示由执行本次复核的主会话准备，保存在 `${PARAX_STATE_ROOT:-$HOME/.parax}/tmp/`。文件名中的 `<unique>` 区分本次复核；同一次双路复核的两份提示使用同一后缀，`<phase>` 取本协议的阶段名。

| Use | Filename |
|---|---|
| 单独需求评审 | `planning-voice-plan-review-closed-<unique>.md` |
| 单独工程评审 | `planning-voice-plan-eng-review-<unique>.md` |
| 双路盲审 | `planning-voice-<phase>-blind-<unique>.md` |
| 双路上下文复核 | `planning-voice-<phase>-contextual-<unique>.md` |

单份提示先放入文件系统边界、Plan 材料、本次挑战和回答要求，再一起保存。Autoplan 的两份提示都要问到本阶段共识表要比较的问题：需求阶段问范围是否合适，工程阶段还问性能和部署风险。主会话保留所生成提示的准确路径。单份外审的 Codex 从该文件接收 stdin，备用 Claude 读取同一份文件。双路盲审只接收盲审提示的准确绝对路径，并先读取全文；盲审结束后（包括提示写失败而跳过盲审），Codex 可用时才准备上下文提示，从中接收 stdin。

必需的 Plan 或 CASE 读不到、共用目录创建失败或单份外审的共用提示写入或打开失败时，报告实际错误，两路都跳过。双路只坏了一份提示时，报告那份的错误，跳过依赖它的调用：盲审提示写失败，仍可用完整公共材料准备 Codex 提示；Codex 提示写入或打开失败，保留已有盲审意见。只清理本轮实际生成的文件。

## Flow

```text
preflight
  单独运行的 plan-review／工程评审 → Codex 宿主：空
                                 → Claude 宿主：配置关闭 → 整段跳过；读取失败 → 报原错，整段跳过
                                               启用 → 打印标准步骤和关闭方法 → probe 一次读 exitCode
  Autoplan／Case → Codex 宿主：明示 unavailable
                 → Claude 宿主：配置关闭 → 不探测；读取失败 → 报原错，只做盲审；启用 → probe 一次读 exitCode
pass
  共用目录或必需材料准备失败 → 报原错，两路均不调用
  单独外审 → 把材料、挑战和回答要求写入同一份提示（Plan 超过 30KB 截断并注明）→ Codex 一次，最多五分钟
           → 共用提示写入或打开失败：报原错，不调用依赖它的复核方
           → Codex 不可用或失败且提示可用：全新 Claude 在前台执行一次，最多五分钟
  Autoplan／Case → 共用完整材料（Case 两路均要求四组检查的明确判断和依据）→ 写盲审提示 → 成功才在前台调用 Claude，写入失败则报原错
                 → Codex 可用：盲审结束后按相同后缀写上下文提示（不含盲审输出）→ 成功才调 Codex，最多十分钟
                 → 上下文提示写入或打开失败：报原错，保留已有盲审意见
                 → Codex 关闭或不可用：只用盲审一路
  Codex 宿主上的 Autoplan／Case → 不派外部复核方，unavailable，计数为 0
结果
  单独外审 → 一份有效：codex-only 或 subagent-only，计数为 0
           → 都不可用：说明并继续，不写外部记录
  需求／工程／Case → 先分别展示实际取得的 Codex 和 Claude 子代理意见（只有一路时展示那一路）
  两路都可用 → codex+subagent：需求／工程按固定维度比两路判断，一致 CONFIRMED，不一致 DISAGREE，计数为维度数；
               Case 按四组检查比较实际判断：一致 CONFIRMED，明确不同 DISAGREE，计数为对应检查组数
                 └─ 某组缺少明确判断 → N/A，不计入两数，不加调用补数
               Case 的实际问题进入主审核实，共同指出问题不等于 clean
  只有一路 → 对应 source，共识 N/A，计数为 0
  都不可用 → unavailable，共识 N/A，计数为 0；Case：说明没有外部意见，继续之后的完整主审，不声称主审已完成
           → 其他流程：保留已取得的主审结果，不虚构证据
结束 → 本次实际发起的调用结束并保留证据后，删除已生成的提示文件；删除失败只报告，不抹掉证据
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 单独外审预检 | Codex 宿主不生成；关闭则整段跳过、不换 Claude；配置读取失败时报告原错，也跳过整段；启用时打印标准步骤和关闭方法 | Claude 宿主启用时 probe 一次并读取 exitCode | 两宿主、开关、提示行和字段断言 |
| 单独外审执行 | 同一份材料和挑战最多取得一份外部结果 | Plan 超过 30KB 在 UTF-8 字符边界截断并注明；先 Codex 一次，成功不再派 Claude；不可用、超时、失败或空输出才用同一提示派全新 Claude 一次，显式传 `run_in_background: false`；每次最多五分钟，等待真实结果，不自动重试 | Codex 成功、不可用、失败、超时、空结果及 Claude 失败分支；输入、截断、顺序和等待 |
| Autoplan／Case 预检 | 一次并复用 | 成功读到启用才 probe 并读取 exitCode；关闭或配置读错都不调用 Codex，读错报告原错，保留盲审 | 开关和字段断言 |
| Autoplan／Case 执行 | 共用完整材料、上下文不同；Codex 关闭或不可用只跑盲审 | Claude 显式传 `run_in_background: false`，等盲审返回或失败再写上下文提示，提示不含盲审输出；Codex 最多十分钟，宿主支持时前台等十二分钟，否则用已有后台能力等同一次调用实际退出；Case 的完整主审在这次复核之后 | 三阶段输出断言、隔离规则及 Case 时机 |
| Codex 宿主上的 Autoplan／Case | 不派外部复核方 | 明确 unavailable，计数为 0 | 三阶段输出断言 |
| 结果解释 | Codex 只接受 ok 且非空，Claude 只接受完整非空结果 | 需求／工程／Case 先分别展示实际取得的意见；两路都可用时按各阶段既定检查项比较实际判断，Case 使用上述四组，两个计数取明确一致或不同的项数；少于两份可用意见时共识 N/A、计数为 0；单独外审计数为 0 | 四种 source、各阶段检查项和计数；展示在建表之前；Case 共同指出问题不等于 clean |
| Case 某组缺少明确判断 | 该组记 N/A，不推定另一边同意或反对 | 不计入一致或分歧数，不增加调用；单边实际问题仍交主审核实 | 沉默、漏答、无法判断不制造分歧或一致；实际问题不丢弃 |
| Case 两路都不可用 | 说明没有外部意见，仍进入之后的完整主审 | 保留当时真实准备材料，不把未执行的主审说成已完成 | 时机、降级与后续主审三者一致 |
| 提示文件 | 主会话按 Prompt Files 的目录和命名准备，双路使用同一后缀 | Claude 按准确路径读全文；Codex 从对应文件接收 stdin；单份外审复用同一份提示；准备失败只跳过缺少输入的调用，报告实际错误，保留已有结果 | 目录、命名和读取消费关系与生成规则一致 |
| 清理 | 本次实际发起的调用结束并保留证据后，删除已生成的提示文件 | 删除失败只报告，不抹掉证据 | 清理时机 |

## Dependencies

BuildContext；配置项 `codex_reviews`、Codex 适配器和宿主 Claude 调用。适配器的预检与开关见 [Preflight](../../codex-doc.md#preflight)，命令、超时参数及缓存搜索设置见 [Adapter and Command Shapes](../../codex-doc.md#adapter-and-command-shapes)，返回结果见 [Results and Failures](../../codex-doc.md#results-and-failures)；本模块仅生成规则，不探测、不调用模型。

## Tests

test/gen-planning-voice-protocol.test.ts；适配器测试验证调用边界，本生成器免费测试不替代真实模型执行。
