# gen-routing-injection

`scripts/resolvers/preamble/gen-routing-injection.ts`

## Purpose

生成 “Routing Setup” 一节，一级、二级前言都有：全局说明文件和项目说明文件里都没有路由规则、用户也没拒绝过时，默认问一次要不要把 ParaX 的 Skill 路由规则写进当前宿主的全局说明文件。若[提问偏好](gen-question-tuning.md#flow)已为这道题选出推荐项 `accept`，就按该选择写入，不再提问。是否已有路由的检查（先查全局，再查项目最上层目录的同名文件，任一处有就算有）见[启动脚本](gen-preamble-bash.md#flow)。

- Claude：`${CLAUDE_CONFIG_DIR:-$HOME/.claude}/CLAUDE.md`
- Codex：`${CODEX_HOME:-$HOME/.codex}/AGENTS.md`

上面是提问时展示的路径。实际探测和写入时，先去掉宿主目录覆盖值首尾的空白；未设置或去掉空白后为空，就用用户主目录下对应的 `.claude` 或 `.codex`。取到的目录必须是绝对路径，再拼上文件名。全局说明文件不存在时由写入器创建。提问时展示的规则块和写进文件的是同一份（`lib/routing-rules.ts` 的 `routingBlockForHost`），两个宿主各一份，内容如下：

- 固定标题 `## Skill routing`。
- 总规则：用户的请求符合某个 ParaX Skill 的用途时，按当前宿主已有的调用或加载方式执行这个 Skill，用对应宿主下准确的 ParaX 名称；拿不准是否适用时，也调用它。
- 路由表，Claude 写成 `/parax:<名字>`，Codex 写成 `$parax-<名字>`：

| 用户意图 | Skill |
|---|---|
| 新需求、拆解功能、写可实施的需求规格 | plan |
| 需求方向和范围评审 | plan-review |
| 架构和工程方案评审 | plan-eng-review |
| 设计系统、计划的设计评审 | design-consultation 或 plan-design-review |
| 完整的规划评审流程 | autoplan |
| 为正式 Plan 准备和评审 BDD 行为用例 | plan-case-review |
| 写代码实现 | implement |
| 测试正在运行的站点或功能 | qa 或 qa-only |
| 代码评审、检查改动 | review |
| 页面视觉打磨 | design-review |
| 发布、开 PR | ship |
| 保存进度 | context-save |
| 恢复上下文 | context-restore |

## Flow

```text
SESSION_KIND 是 spawned ─▶ 静默跳过
HAS_ROUTING=error ─▶ 报告 ROUTING_STATUS，本次路由设置到此为止
其余状态下，ROUTING_STATUS 带有读取错误 ─▶ 报告该错误，保留已找到的路由
ROUTING_DECLINED 未取得 ─▶ 按启动脚本的偏好失败规则跳过本次问题，继续独立工作
HAS_ROUTING=yes 或 ROUTING_DECLINED=true ─▶ 跳过提问和写入
HAS_ROUTING=no 且 ROUTING_DECLINED=false
 ├─ 提问偏好已为本题选出 accept ─▶ 直接进入 accept 分支
 └─ 需要询问 ─▶ 用当前宿主的提问工具，以用户的语言问一次；展示目标路径和完整规则块，路径、Skill 名和命令保持原样。
                问题末尾附上登记标记 <parax-qid:preamble-routing-injection>，选项 label 用登记键 accept、decline，说明写在 description。
    按取得的选项继续：
      accept 把路由规则写进全局说明文件（推荐）
          ─▶ bun parax-routing-write.ts --host <宿主>
             全局文件已含字面文本 `## Skill routing` 就保持原样；否则追加固定块并读回检查标记。初次读取失败时不写入。
          ─▶ 命令退出 0 且返回完整 JSON 后，报告 path 指向的文件和结果：changed=true 表示这次追加，false 表示已有标记；失败就报告错误，不说已启用
      decline 本次继续手动调用 ─▶ parax-config.ts set routing_declined true，将拒绝偏好存入状态目录的 config.json
          ├─ 保存成功 ─▶ 告诉用户可用 set routing_declined false 恢复提议
          └─ 保存失败 ─▶ 报告实际错误，保留本次拒绝，继续原任务
```

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| 子会话 | 跳过 | `genRoutingInjection`（`:19`） | `test/gen-routing-injection.test.ts`：子会话跳过 |
| 路由探测失败，或有效结果带有读取错误 | `HAS_ROUTING=error` 时报告命令诊断，停止本次设置；有有效来源时保留结果，报告已遇到的读取错误 | 消费[启动检查结果](gen-preamble-bash.md#flow) | `test/routing-probe.test.ts`、`test/routing-write.test.ts`：来源失败与可用结果同时存在 |
| ROUTING_DECLINED 未取得 | 跳过本次问题，继续独立工作 | 消费[启动偏好结果](gen-preamble-bash.md#flow) | `test/gen-routing-injection.test.ts`：未取得偏好时跳过 |
| 没有路由且没拒绝过 | 默认问一次，展示路径和完整规则；本题的偏好已选出 `accept` 时不再问 | `genRoutingInjection`、[提问偏好](gen-question-tuning.md#flow) | `test/gen-routing-injection.test.ts` 检查实际发问的指令；用本题登记编号核对偏好命令的结果和推荐项 |
| 用户选 `accept` 或本题的有效偏好选出 `accept` | 命令成功后按 `path` 和 `changed` 说明本次追加或已有标记；失败报告错误 | `parax-routing-write.ts --host` | `test/routing-write.test.ts`：创建、追加、已有标记及读取失败 |
| 选 decline | 本次继续手动调用；保存成功才提示恢复方法。失败报告实际错误，继续原任务 | `parax-config.ts set routing_declined true` | `test/gen-routing-injection.test.ts`：检查失败分支的文字，执行保存与恢复命令并分别读回 |
| 已有路由或拒绝过 | 跳过提问和写入 | `genRoutingInjection` | `test/gen-routing-injection.test.ts`：跳过条件 |
| Claude 和 Codex | 文件路径、`--host` 和规则块按宿主 | 同上 | `test/routing-probe.test.ts`、`test/gen-routing-injection.test.ts`：按宿主给路径和命令 |
| 宿主目录覆盖值 | 先去掉首尾空白，空值用默认目录；用解析后的绝对目录拼接文件名，相对路径报错 | `routingInstructionPath` | `test/routing-write.test.ts`：两个宿主的自定义目录、默认目录和普通目录末尾带斜杠的写法 |
| 全局说明文件不存在 | 写入器创建后写入 | `parax-routing-write.ts --host` | `test/routing-write.test.ts`：文件不存在时创建 |
| 规则块内容 | 固定标题、总规则和路由表，展示和写入是同一份 | `routingBlockForHost` | `test/gen-routing-injection.test.ts`：标题、总规则和每一条路由 |

## Dependencies

[启动脚本](gen-preamble-bash.md#flow)打印的 `SESSION_KIND`、`HAS_ROUTING`、`ROUTING_STATUS`、`ROUTING_DECLINED`；`lib/routing-rules.ts` 的 `routingBlockForHost`；`bin/parax-routing-write.ts`（省略子命令时执行写入）；`bin/parax-config.ts set routing_declined`。

## Tests

`test/gen-routing-injection.test.ts`、`test/routing-probe.test.ts`、`test/routing-write.test.ts`。
