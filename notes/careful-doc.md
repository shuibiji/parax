# Careful Contract

## Purpose

`careful` 为当前宿主会话的 Bash 命令增加破坏性操作检查。普通危险命令进入 `MEDIUM`，等待用户决定；少量可明确识别的灾难性简单命令进入 `HIGH`，在本次保护会话中拒绝；没有命中规则时返回 `PASS`。

检查发生在命令执行前。它处理宿主交给 Hook 的命令文本，不能替代宿主权限、操作系统隔离或调用方自己的授权。`PASS` 只表示 Careful 没有追加限制；用户同意一条 `MEDIUM` 命令，也只授权那条命令。

本入口可独立使用。用户正在执行哪个 Skill、是否有 Plan、上游是否完成或交付部分产物，都不改变这里的命令判定。`freeze` 管理编辑目录边界；Careful 的启用、单次批准和会话清理保持该边界的原有状态。

## Contract Relations

| Contract | Responsibility |
|---|---|
| [Skill Build](scripts/gen-skill-docs.md) | 无前言等级、模板展开、两宿主生成目录和构建失败 |
| [Host Documents](scripts/host-docs.md) | 调用名称、frontmatter、路径和 Codex 钩子说明的宿主改写 |
| [Natural Expression](scripts/resolvers/preamble/gen-make-ai-speak-like-a-human.md) | 通过现有 `MAKE_AI_SPEAK_LIKE_A_HUMAN` 占位直接引用自然表达规则 |

运行时沿安装后的 `${PARAX_ROOT}` 定位已有入口。上述 `notes/` 链接用于合同引用；用户业务项目消费的是安装后的 Skill、Hook 和状态文件。

## Inputs and Outputs

| Object | Source | Consumer | Contract |
|---|---|---|---|
| 启用请求 | Claude 的 `/parax:careful` 或 Codex 的 `$parax-careful` | 当前宿主的会话 Hook | 只启用当前会话；重复启用保持已激活状态 |
| Hook 事件 | 宿主的 `hook_event_name`、`session_id`、`tool_name`、`tool_input`、`cwd` | 宿主适配与命令判定 | 解析真实 JSON；命令只取 `tool_input.command` 的完整字符串 |
| Git 上下文 | 本次命令工作目录中的本地 Git 引用 | 默认分支强推判定 | 只读查询；保留完整分支名；无法确定时按普通危险命令处理 |
| 附加规则 | 全局及当前项目的 `careful-patterns.txt` | 内置规则之后的匹配步骤 | 一行一条 POSIX ERE；文件内容只作模式数据 |
| 权限结果 | 共享命令规则和宿主适配 | Claude 或 Codex | `PASS`、`MEDIUM`、`HIGH` 按下文转换成宿主真正识别的输出 |
| 会话状态 | 当前宿主 Hook | 同一宿主、同一会话的后续事件 | 启用后持续生效；`SessionEnd` 清理当前会话状态 |

可明确识别的非 Bash 检查事件、未激活会话，以及解析成功但缺少命令、命令为空或不是字符串的输入，均不追加命令限制。空原始输入也返回空结果。非空输入损坏、依赖不可用或无法完成本次必要安全检查，进入询问而不是声称检查通过。

不能确认激活成功、会话身份或清理结果时，报告实际限制；不声称保护已启用或已解除。其他会话的状态不能充当当前会话的激活依据。

## Flow

```text
构建模板 → 现有占位展开 → 宿主改写
 ├─ 改写锚点缺失或重复 → 构建失败，报告准确错误
 └─ 构建成功 → 安装后的宿主入口

用户原任务（有 Plan、无 Plan、部分上游均适用）→ 启用请求
 ├─ Claude：Skill(parax:careful) → 插件 Hook 记录当前会话
 └─ Codex：careful-enable 控制命令 → 已安装的 Hook 记录当前会话
      ├─ 激活未确认 → 报告限制，不能宣称保护生效
      └─ 激活确认 → 说明保护范围，回到用户原任务

后续 Hook 事件
 ├─ 空原始输入 → PASS
 ├─ 非空输入损坏或必要检查失败 → MEDIUM
 └─ 输入可解析
      ├─ SessionEnd → 清理当前会话 → 成功则结束；失败则报告未确认解除
      ├─ 启用控制 → 记录当前会话；重复启用保持激活
      ├─ Codex 批准控制
      │    ├─ 未获用户批准 → 保持等待，不执行控制命令
      │    ├─ token 不匹配当前 pending → block，保留未批准状态
      │    └─ token 匹配 → 记录一次批准，等待原命令重试
      ├─ 非 Bash 事件或明确未激活 → PASS
      ├─ command 缺失、为空或非字符串 → PASS
      ├─ 当前会话身份无法确认 → 报告限制；必要安全检查无法完成则 MEDIUM
      └─ 已激活的 Bash 检查 → 完整命令文本
                ├─ 命中 IFS / 解码后交给 shell 的混淆形态 → MEDIUM
                └─ HIGH 判定
                     ├─ 可识别简单命令，递归删除整棵根目录或家目录 → HIGH
                     ├─ 可识别简单命令，强推可确定的默认分支 → HIGH
                     └─ 复合命令、不满足 HIGH 或默认分支不可确定
                          ├─ 完整匹配单条生成目录清理例外 → PASS
                          └─ MEDIUM 内置规则
                               ├─ 命中第一类危险操作 → MEDIUM
                               └─ 未命中 → 全局附加规则 → 当前项目附加规则
                                    ├─ 项目不可识别或无项目规则 → 只用适用的全局规则
                                    ├─ 文件缺席、空行、注释或无效正则 → 跳过对应项
                                    ├─ 规则无法正常读取或检查 → MEDIUM
                                    ├─ 第一条有效规则命中 → MEDIUM
                                    └─ 全部未命中 → PASS

权限结果
 ├─ PASS → {} → 宿主原有权限继续生效
 ├─ HIGH
 │    ├─ Claude → hookSpecificOutput.permissionDecision = deny
 │    └─ Codex → decision = block；解释 HIGH 拒绝，不签发可批准重试
 └─ MEDIUM
      ├─ Claude → hookSpecificOutput.permissionDecision = ask
      │    ├─ 用户批准 → 由宿主决定本条命令能否执行
      │    └─ 拒绝或未回答 → 不执行，Careful 仍激活
      └─ Codex → block
           ├─ 因检查失败无法取得准确命令 → 说明限制，不签发 token；取得准确输入后重新检查
           └─ 准确命令可得 → 记录准确命令和待批准 token
                ├─ 拒绝或未回答 → 不生成批准，不重试
                └─ 用户批准 → careful-approve <token>
                     ├─ token 不匹配当前 pending → block，保持未批准
                     └─ token 匹配 → 原命令只重试一次，先重新判定
                          ├─ HIGH → 拒绝，旧批准不能越过 HIGH
                          ├─ MEDIUM 且准确 token 相符 → 消费一次批准，再交宿主原权限
                          ├─ MEDIUM 且批准不符 → 继续 block，等待该命令的真实批准
                          └─ PASS → 如有该命令的相符批准则一并消费，再交宿主原权限
```

## Activation and Lifecycle

Claude 使用插件级 `PreToolUse(Skill|Bash)` 和 `SessionEnd` 接线。准确的 `Skill(parax:careful)` 请求激活当前 Claude 会话；后续 Bash 调用即使发生在 Skill 返回后的其他轮次，也读取同一会话标记。其他 Skill 的调用不激活 Careful。

Codex 使用已安装的用户级 `PreToolUse(Bash)` 和 `SessionEnd` Hook。入口先执行已有命令：

```bash
bun ${PARAX_ROOT}/bin/parax-codex-safety.ts careful-enable
```

控制 CLI 发出请求，实际状态由收到该事件的 Hook 写入。CLI 返回 `activation requested` 不是 Hook 已安装或激活已生效的独立证据。缺失宿主接线或激活未确认时说明限制，保留用户原任务，不伪称已经保护后续命令。

激活不预先批准任何危险操作。重复启用不延长某条命令的批准范围。两宿主按各自会话保存状态；结束当前会话只清理它的 Careful 状态，新会话需要自己的启用请求。

## Command Policy

### Order

按完整输入依次执行：JSON 解析与事件识别 → 当前会话范围 → 完整命令提取 → 混淆形态 → `HIGH` → 生成目录例外 → `MEDIUM` 内置规则 → 附加规则 → `PASS`。任何较早的明确结果结束本次判定。

这里的“简单命令”仅指固定检查可直接识别的形式。含分号、`&&`、`||`、管道或换行的命令不进入 `HIGH`，而是继续按完整文本检查 `MEDIUM`；不能因此放行，也不能只检查末尾一条子命令。

### Obfuscated Shell Text

`${IFS}`、`$IFS`、含 base64 解码的命令替换，以及 `base64 -d` / `--decode` 后管道交给 `sh` 或 `bash` 的参考匹配形态，进入 `MEDIUM`。检查只识别文本并说明原因，不执行命令替换、解码结果或模式文件内容。

### High Risk

`HIGH` 只有以下两类，均须满足简单命令条件：

1. **递归删除整棵根目录或家目录。** 固定可识别的 `rm` 或 `sudo rm` 带 `-r`、`-R` 或 `--recursive`；去除可识别的选项和重定向装饰后，所有目标均属于 `/`、`//`、`/*`、`~`、`~/`、`$HOME`、`$HOME/`、`${HOME}`、`${HOME}/`。允许识别一层包裹引号。混入其他目标、只是家目录下的子目录或无法确定目标集合时，继续按 `MEDIUM` 规则判断。
2. **强推默认分支。** 固定可识别的 `git push` 使用 `-f`、`--force` 或加号 refspec，且可确定目标是默认分支。默认分支先取本地 `refs/remotes/origin/HEAD`；缺席时依次检查 `refs/remotes/origin/main`、`refs/remotes/origin/master`。保留 `release/2.0` 这类完整名称，按字面目标比较；`+main`、`+HEAD:main`、`HEAD:main` 及一层包裹引号按目标分支判定。只有 force 参数的裸 `git push`，在当前分支就是已确定默认分支时进入 `HIGH`。不能确定默认分支时保留普通强推警告。

`--force-with-lease` 本身不触发 `HIGH`；命令另带 `-f`、`--force` 或加号强推 refspec 时，仍判断那些显式强推形式。`HIGH` 不是可被同一条确认覆盖的普通警告。模型不能通过改写命令、切换宿主或自行关闭保护来绕过拒绝。

### Safe Cleanup

单条、完整匹配的递归 `rm` 命令，全部目标均为以下生成目录时返回 `PASS`：

`node_modules`、`.next`、`dist`、`__pycache__`、`.cache`、`build`、`.turbo`、`coverage`。

允许参考形态中的路径前缀、多个生成目录目标和大写 `-R`。以整条命令匹配例外；包含命令串联、管道、注释、换行、反引号或 `$()` 命令替换的文本不能借一个生成目录后缀获得例外。普通 `$VAR` 路径前缀按参考形态匹配；前面的混淆检查仍有优先权。例外未命中就继续判定，不能把“不能证明安全”直接当作 `PASS`。

### Medium Risk

按下表顺序取第一条内置匹配，返回相应危险原因。匹配作用于完整命令字符串；SQL 匹配不区分大小写。

| Order | Family | Handling |
|---|---|---|
| 1 | `rm -r`、`rm -R`、包含递归标志的短选项、`rm --recursive`，以及 `rm -f`、`rm --force` | 递归形式提醒目录及文件丢失；仅强制参数提醒文件删除，不称为递归删除 |
| 2 | `DROP TABLE`、`DROP DATABASE`、`DROP SCHEMA` | 提醒删除数据库对象或命名空间 |
| 3 | `TRUNCATE` | 提醒清空表数据 |
| 4 | `git push` 的 force 形式及加号 refspec | 提醒重写远端历史；`--force-with-lease` 不升级为 HIGH，但仍按参考的普通 force 匹配发出警告 |
| 5 | `git reset --hard` | 提醒丢失未提交修改 |
| 6 | `git checkout .`、`git restore .` | 提醒丢弃工作区修改 |
| 7 | `kubectl delete` | 提醒删除集群资源 |
| 8 | `docker rm -f`、`docker container rm`、`docker rmi -f`、`docker system prune`、`docker volume rm`、`docker network rm` | 按实际操作提醒容器、镜像、卷数据或网络资源删除；不夸称所有命令都会删除持久化数据或断开运行中的连接 |

同一删除家族中的这些命令形式都直接进入 MEDIUM，保留各自准确的风险原因；家族顺序、HIGH 条件和八类清理例外保持上述定义。用户需要其他命令警告时，通过下节的附加规则表达。

### Additive Patterns

`STATE_ROOT` 使用现有 ParaX 状态根规则，默认 `~/.parax`；已设置 `PARAX_STATE_ROOT` 时使用该根。附加规则的正式位置为：

- 全局：`${STATE_ROOT}/careful-patterns.txt`。
- 当前项目：`${STATE_ROOT}/projects/${SLUG}/careful-patterns.txt`；`SLUG` 沿既有项目识别规则从本次工作目录定位。

每行一条 POSIX ERE。先全局、后当前项目，第一条有效匹配结束检查并进入 `MEDIUM`。空行、以 `#` 开头的注释和无效正则行跳过。缺席的文件跳过；项目身份不可确定时只使用全局文件，不能选取另一个项目。没有项目规则文件时，避免为每条 Bash 命令重复做无用的项目解析。

这些文件在内置危险规则没有命中时才参与匹配。它们只能增加警告，不能取消 `HIGH` 或覆盖内置警告；已命中的生成目录清理例外按前面的顺序结束判断。文件存在但无法正常读取或匹配过程失败时，说明检查不完整并进入 `MEDIUM`。

模式语法与参考的 `grep -E` 语义对齐；改用 TS 不等于可以把模式格式换成另一种正则语言。读取模式文件不执行其中的文本，也不自动创建或修改用户规则。

## Host Decisions

Claude 的 `PASS` 输出 `{}`；`MEDIUM` 与 `HIGH` 使用同一 JSON 包装，分别把 `permissionDecision` 设为 `ask` 与 `deny`：

```json
{
  "hookSpecificOutput": {
    "hookEventName": "PreToolUse",
    "permissionDecision": "ask",
    "permissionDecisionReason": "[careful] <specific reason>"
  }
}
```

决定必须位于 `hookSpecificOutput` 内，原因字符串正确 JSON 编码。命中规则时给具体原因；未能检查时说明未能检查，不把检查失败伪装成已匹配某种危险操作。普通警告批准、拒绝或未回答后，Careful 都继续保持会话激活状态。

Codex 的 `PASS` 输出 `{}`；需要暂停或拒绝时输出：

```json
{"decision":"block","reason":"[careful] <specific reason>"}
```

`MEDIUM` 使用“准确命令、一次批准、原样重试一次”的宿主适配。检查失败且无法取得准确命令时，只返回说明限制的 block，不签发 token；取得准确输入后重新走正常检查。先由 Hook 保存待批准命令，再向用户展示准确命令和风险；只有真实批准后才执行：

```bash
bun ${PARAX_ROOT}/bin/parax-codex-safety.ts careful-approve <token>
```

批准必须对应当前会话中正在等待的准确 token。错 token、拒绝或未回答都不构成批准。重试时重新执行命令分类：`HIGH` 始终拒绝；仍为 `MEDIUM` 才可消费相符的一次批准；命令改变则不能借原批准通过。获批的准确命令重试时若变为 PASS，也要消费该命令相符的批准及待批准记录，防止一次许可留给后续调用；其他普通命令不消费不相符的批准。批准控制 CLI 的成功输出只代表控制请求，实际放行由 Hook 判定。重试后的其他命令仍按正常规则检查。

`HIGH` 使用相同的 Codex `block` 输出表达拒绝，不签发可用于这次 HIGH 重试的批准。两宿主权限输出不同，三种业务结果及先检查后执行的顺序相同。

## State and Consumption

| Artifact | Content | Writer | Reader and Lifecycle |
|---|---|---|---|
| `${STATE_ROOT}/claude-hooks/sessions/<session-key>/careful` | `active` 和末尾换行 | Claude 启用事件 | 同会话后续 Bash；SessionEnd 清理当前会话目录 |
| `${STATE_ROOT}/codex-hooks/sessions/<session-key>/careful` | `active` 和末尾换行 | Codex 启用控制事件 | 同会话后续 Bash；SessionEnd 清理当前会话目录 |
| 同一 Codex 会话目录的 `pending.json` | JSON 字段 `command`、`token`，保留完整准确命令 | 首次需要批准的 MEDIUM 检查 | 批准控制读取；相符的获批命令通过本次 Careful 检查时移除 |
| 同一 Codex 会话目录的 `approved` | 准确 token 和末尾换行 | 已获用户批准的控制事件 | 相符的获批命令通过本次 Careful 检查时消费一次；SessionEnd 清理 |
| 两处 `careful-patterns.txt` | 一行一条模式 | 用户维护 | 检查时按全局、当前项目顺序只读消费 |

`session-key` 保留现有会话编号到私有目录名的映射；现有摘要用于隔离会话路径。Codex 的现有命令摘要用于准确命令的一次批准匹配。二者各司其职，不作为产物完成或合同验收的证据。

会话文件由 TS 和既有原子写入能力负责。模型不拼造另一个会话的目录或 token。读取、写入或清理失败时保留真实错误和未确认状态，不把失败返回视为成功启用、成功批准或成功解除。

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| Claude 准确启用请求 | 激活当前会话 | 既有插件 Skill Hook 写会话标记 | 后续另一轮 Bash 仍接受检查 |
| Codex 启用请求 | 通过既有 Hook 激活 | `careful-enable` 只发控制请求 | 验证 Hook 实际写入，而非只看 CLI exit 0 |
| 重复启用 | 保持激活 | 使用同一会话标记 | 不产生另一会话或通用批准 |
| 宿主接线、身份或激活未确认 | 说明保护限制 | 不宣称生效；必要检查不能完成时进入 MEDIUM | 缺失接线、错误身份不冒充成功 |
| SessionEnd | 清理当前会话 | 删除本会话安全状态 | 后续新会话不继承激活，其他会话保持原状 |
| 清理失败 | 保留未确认解除 | 报告真实失败 | 不声称已清理，不扩大删除范围 |
| 空原始输入 | PASS | 返回 `{}` | 与非空坏 JSON 分开 |
| 非空坏 JSON、必要检查失败 | MEDIUM | 说明不能完成安全检查 | 不静默放行，不伪造危险匹配 |
| 可识别非 Bash 事件或明确未激活 | PASS | 不追加 Careful 命令限制 | 不影响正常会话和其他 Hook 职责 |
| command 缺失、为空或非字符串 | PASS | 完整 JSON 解析后返回空结果 | 与输入损坏分开 |
| IFS 或参考解码混淆形态 | MEDIUM | 在 HIGH 和清理例外之前判断 | 命令文本只识别、不执行 |
| 简单递归 rm，全部目标为根类 | HIGH | 识别选项、根类目标及一层引号 | 根、家目录、`-R`、长选项保持拒绝 |
| 家目录子目录、混合目标或复杂 rm | 继续普通规则 | 不推断 HIGH；也不只看最后一个 rm | 危险文本进入 MEDIUM |
| 简单强推默认分支 | HIGH | 显式 force、加号或 refspec 目标判定 | 引号与含斜杠默认分支保持准确 |
| origin/HEAD 缺席 | 依序取本地默认引用 | `origin/main`，再 `origin/master` | 不截断分支名，不做网络更新 |
| 默认分支不可确定或强推非默认分支 | MEDIUM | 保留普通强推规则 | 无 Git 上下文不清除强推警告 |
| 默认分支上的裸强推 | HIGH | 仅 force 参数且当前分支等于默认分支 | 非默认分支同形命令仍 MEDIUM |
| 复合命令 | 不进入 HIGH，继续完整文本判断 | 分号、串联、管道、换行排除 HIGH | 保留 MEDIUM，不能借安全后缀通过 |
| 单独 --force-with-lease 形式 | 不进入 HIGH，普通 force 告警 | 与额外显式 force 或加号形式分开 | 只排除 HIGH，不写成永远 PASS |
| 单条生成目录清理完整匹配 | PASS | 固定八类目录及参考完整命令形态 | 多目标、大写 R、路径前缀；混入危险目标不适用 |
| 未命中清理例外 | 继续 MEDIUM | 按完整文本匹配八类内置规则及其中列明的删除形式 | 第一条匹配返回具体风险；非递归删除不冒称递归删除 |
| 内置规则未命中 | 检查附加规则 | 全局在前，当前项目在后 | 首条有效匹配追加 MEDIUM |
| 附加文件缺席、空行、注释或无效正则 | 跳过对应项 | 继续后续有效模式 | 不抑制内置结果，不因无效行终止其他规则 |
| 项目不可识别或没有项目规则 | 只用适用的全局规则 | 沿现有项目标识规则 | 不读取其他项目，不做无用的逐命令项目解析 |
| 规则文件无法读取或匹配失败 | MEDIUM | 说明检查不完整 | 不伪装没有规则或没有命中 |
| 全部规则未命中 | PASS | 返回 `{}` | 宿主自己的权限仍生效 |
| Claude MEDIUM 获批 | 宿主处理本次命令 | `ask` 包装输出 | 不形成后续通用批准 |
| MEDIUM 被拒或未回答 | 保持未批准和会话保护 | 不执行命令、不自动重试 | 不伪记批准或解除 |
| Codex token 不匹配当前 pending | block | 不写成功批准 | 准确待批准命令不被错 token 放行 |
| Codex MEDIUM 获批且原命令重试 | 先重判，再消费相符批准 | `careful-approve`，原样重试一次 | 改变命令不复用批准；相符重试只消费一次 |
| 重试变为 HIGH | 拒绝 | 先判 HIGH，再考虑普通批准 | 任何旧批准不能越过 HIGH |
| 重试变为 PASS | 交宿主原权限 | 消费该命令相符的批准及 pending；不动不相符的批准 | 一次批准不残留到后续调用 |
| Codex 检查失败且没有准确命令 | block 并说明限制 | 不签发 token；取得准确输入后重新检查 | 不猜造命令、token 或批准 |
| HIGH | 本次保护中拒绝 | Claude deny；Codex block 且不签发可批准重试 | 与 MEDIUM 的“先暂停再批准”分开 |
| 有 Plan、无 Plan、部分上游或其他工作流 | 相同命令规则 | 消费当前命令及宿主上下文 | 不把上游完成状态当作危险命令批准 |
| 宿主改写缺失或重复锚点 | 构建失败 | 沿公共构建与宿主合同 | 不以手改生成文件或绕过改写冒充接通 |

## Alignment

参考根目录：`/media/wjq/WUS4BB076D7P3E3/Documents/Git/gstack`。下表参考路径相对该根；ParaX 路径相对本仓库。

| Responsibility | Reference | ParaX Contract | Difference |
|---|---|---|---|
| 独立入口与当前会话保护 | `careful/SKILL.md.tmpl:5–31,82` | 两宿主的 Activation and Lifecycle | 宿主形式按自有构建；业务范围保持会话级 |
| 激活后持续检查 Bash | `careful/SKILL.md.tmpl:17–23` | Claude 插件 Hook；Codex 用户级 Hook | 同一机制的 TS 与宿主适配 |
| 真实 JSON 提取及安全编码 | `careful/bin/hook-extract.sh:11–63` | Inputs and Outputs、Host Decisions | TS 解析和编码实现相同职责 |
| 空命令与读取失败分开 | `careful/bin/check-careful.sh:21–57` | 空值 PASS；不能检查时 MEDIUM | 相同业务结果 |
| 混淆检查先行 | `careful/bin/check-careful.sh:66–81` | Obfuscated Shell Text | 相同位置与匹配范围 |
| 有限 HIGH 与复合命令回落 | `careful/bin/check-careful.sh:83–179` | High Risk | 相同高风险边界和默认分支判定 |
| 清理例外 | `careful/bin/check-careful.sh:181–206` | Safe Cleanup 的八类与整条命令匹配 | 相同名单和判断时机 |
| 普通危险家族 | `careful/SKILL.md.tmpl:5–8`、`careful/bin/check-careful.sh:208–259` | Medium Risk 的八类顺序；`lib/careful-policy.ts:37,60,75–80` 对同类删除形式的保护 | 同一破坏性操作机制的更完整识别，仍在原家族进入 MEDIUM；lease 的 HIGH 与 MEDIUM 分开 |
| 附加规则 | `careful/bin/check-careful.sh:261–298` | Additive Patterns | 项目身份及状态根采用 ParaX 既有规则 |
| ask、deny 由宿主消费 | `careful/bin/check-careful.sh:300–306`、`careful/bin/hook-extract.sh:54–63` | Host Decisions | Codex 用现有 block 与一次批准适配普通询问 |
| 使用及命中统计 | `careful/SKILL.md.tmpl:33–36`、`careful/bin/hook-extract.sh:66–81` | 参考产品统计，与本入口命令权限结果分开 | gstack 自身产品业务 |
| frontmatter | `name/version/description/triggers/allowed-tools/hooks/sensitive` | `name/description/allowed-tools/when_to_use/metadata` 及宿主转换 | 自有动态构建；Claude 的工具集保持 Bash |
| 前言与生成器 | 参考模板无前言占位 | 无 PREAMBLE；直接消费既有 `MAKE_AI_SPEAK_LIKE_A_HUMAN` | 自有动态构建 |

## Build and Runtime Wiring

| Layer | Owner | Contract |
|---|---|---|
| 模板与生成正文 | `skills/careful/SKILL.md.tmpl`、公共 Skill Build | 模板承载本合同语义，生成目录与宿主命名沿公共合同 |
| 自然表达 | 现有 `MAKE_AI_SPEAK_LIKE_A_HUMAN` / `genMakeAiSpeakLikeAHuman` | 模板只直接引用一次；不带完整前言 |
| Claude 激活、事件与输出 | `hooks/hooks.json`、`hosts/claude/hooks/careful-hook`、`hosts/claude/hooks/careful-hook.ts` | 当前会话激活、Bash 判定和 SessionEnd 清理；wrapper 交给 Bun |
| 共享判定 | `lib/careful-policy.ts` 的 `checkCareful` | 完整命令规则、顺序和三种业务结果；各宿主消费相同结果 |
| Codex 激活、批准与输出 | `bin/parax-codex-safety.ts`、`hosts/codex/hooks/safety-hook.ts` | 保留既有控制入口和准确命令的一次批准机制；HIGH 与普通批准分开 |
| Codex 注册 | `lib/codex-hooks.ts` 的既有安装接线 | Bash 与 SessionEnd 指向已安装运行时；共享文件的其他 Hook 职责保持原边界 |
| Codex 文字投影 | 公共 `rewriteCodexSafetySkill` | 在宿主改写阶段输出与三种结果一致的实际执行说明；缺失或重复锚点按公共合同报错 |

宿主转换不能把 HIGH 改成可批准的普通警告，也不能把检查失败写成已检查通过。构建产物存在或 CLI 返回成功，分别只证明对应步骤的结果，不证明 Hook 已运行或全部业务分支已经验证。

## Verification

参考同类测试为 `gstack/test/hook-scripts.test.ts` 的 Careful 部分：用隔离子进程向 Hook 喂 JSON，检查真实退出、解析后的宿主结果、具体原因与错误输入；默认分支使用临时 Git 仓库；附加规则使用临时状态根。命令是检查输入，不实际执行其中的删除、数据库或强推操作。

定向验证覆盖本合同 Branches：Claude 与 Codex 激活后跨轮检查、未激活与另一会话隔离、三种权限结果、空值与坏输入、HIGH 与 MEDIUM、完整白名单、混淆和复合文本、默认分支回落、全局和项目附加规则、准确批准一次消费及清理。对现有 TS 入口做合成输入验证，对 Hook 用子进程验证，对 Skill 散文与宿主生成正文做结构和逐项对照；测试预期以本合同的实际分支为准。

公共构建按已有工具核对直接占位、前言等级、宿主改写和真正生成的说明。生产调用、测试以及散文必须指向同一份规则；核对本流程替换后失去生产调用的判断、脚本、散文及测试，验证清单包含真实生产消费。合同静态审查与产品运行验证分别报告，未执行的测试保持未执行；全量、浏览器和付费 E2E 沿单独授权。
