# Careful Contract

## Purpose

`careful` 为当前宿主会话的 Bash 命令或 AGY `run_command` 增加破坏性操作检查。普通危险命令进入 `MEDIUM`，等待用户决定；少量可明确识别的灾难性简单命令进入 `HIGH`，在本次保护会话中拒绝；没有命中规则时返回 `PASS`。

检查发生在命令执行前。Hook 检查宿主传入的命令文本。宿主权限、操作系统隔离和调用方授权仍各自生效。`PASS` 只表示 Careful 没有追加限制；用户同意一条 `MEDIUM` 命令，也只授权那条命令。

本入口可独立使用。用户正在执行哪个 Skill、是否有 Plan、上游是否完成或交付部分产物，都不改变这里的命令判定。`freeze` 管理编辑目录边界；Careful 的启用、单次批准和会话清理保持该边界的原有状态。

## Contract Relations

| Contract | Responsibility |
|---|---|
| [Skill Build](scripts/gen-skill-docs.md) | 无前言等级、模板展开、各宿主生成目录和构建失败 |
| [Host Documents](scripts/host-docs.md) | 调用名称、frontmatter、路径和 Codex 钩子说明的宿主改写 |

运行时按安装后的 `${PARAX_ROOT}` 定位入口和 Hook；状态文件按下文的 `${STATE_ROOT}` 定位。

## Inputs and Outputs

| Object | Source | Consumer | Contract |
|---|---|---|---|
| 启用请求 | Claude 的 `/parax:careful` 或 Codex 的 `$parax-careful`，以及 AGY 原生 Careful Skill | Claude：宿主加载本 Skill 并挂载 Hook；Codex、AGY：已安装的会话 Hook | 只启用当前会话；重复启用保持已激活状态 |
| Claude、Codex 事件 | 宿主的 `hook_event_name`、`session_id`、`tool_name`、`tool_input`、`cwd` | 宿主适配与命令判定 | 解析真实 JSON；命令只取 `tool_input.command` 的完整字符串 |
| AGY 事件 | `hookEventName`、`conversationId`、`cwd`、`toolCall.name` | `PreToolUse(run_command)` | 读取完整的 `toolCall.args.CommandLine` |
| Git 上下文 | 本次命令工作目录中的本地 Git 引用 | 默认分支强推判定 | 只读查询；保留完整分支名；无法确定时按普通危险命令处理 |
| 附加规则 | 账号与项目配置的 `careful_patterns` | 内置规则之后的匹配步骤 | 一行一条 POSIX ERE；规则原文只作模式数据 |
| 权限结果 | 共享命令规则和宿主适配 | Claude、Codex 或 AGY | `PASS`、`MEDIUM`、`HIGH` 按下文转换成宿主真正识别的输出 |
| 会话范围 | Claude 由宿主管理本 Skill 挂载的会话作用域；Codex、AGY 由会话 Hook 记录 | 同一宿主、同一会话的后续事件 | 启用后持续生效；会话结束时 Claude 由宿主结束挂载，Codex 在 `SessionEnd` 清理当前会话状态，AGY 在非受管会话的 `SessionStart` 清理超过七天未使用的其他会话 |

Claude、Codex 可明确识别的非 Bash 检查事件、未激活会话，以及合法 Bash 事件中缺少命令、命令为空或类型有误的输入，均不追加 Careful 命令限制；其他 Hook 仍按各自职责处理。

Claude 的空原始输入返回 PASS，非空损坏输入进入 MEDIUM。Codex 的共享 Hook 先校验原生事件：空原始输入、损坏输入或无法识别的事件以 `[parax]` 原因返回 block，说明检查未完成，不签发 token。Codex 启用、批准及非空 Bash 命令检查需要会话身份，缺失时 block，不签发 token。已取得准确命令但依赖不可用或必要命令检查失败时，按 MEDIUM 处理并说明实际原因。

激活、会话身份或清理结果未确认时，报告实际限制。激活依据必须来自当前会话。

## Flow

```text
构建模板（占位展开、宿主改写及其失败处理按 Skill Build 和 Host Documents）→ 安装后的宿主入口

用户原任务（有 Plan、无 Plan、部分上游均适用）→ 启用请求
 ├─ Claude：Skill(parax:careful) → 宿主挂载本 Skill frontmatter 的 Bash Hook，作用域为当前会话
 ├─ AGY：careful-enable → PreToolUse 写本会话标记 → overwrite.CommandLine 追加会话编号 → CLI 核对标记并回执
 └─ Codex：careful-enable 控制命令 → 已安装的 Hook 记录当前会话，原子写入成功后通过原生 additionalContext 返回本次启用确认
 → 核对本宿主的激活结果
      ├─ 激活未确认 → 保留原任务，报告保护尚未确认
      └─ 激活确认 → 说明保护范围，回到用户原任务

后续 Hook 事件
 ├─ AGY SessionStart → 受管会话跳过清理；其余保留当前和近期会话，清理超过七天未使用的其他会话
 ├─ AGY PreToolUse
 │    ├─ 解析失败、身份或标记异常、激活后缺少有效命令或工作目录 → deny
 │    ├─ 规范启用请求 → 按上述激活流程处理
 │    ├─ 未激活 → allow
 │    └─ 已激活 → CommandLine 进入下方完整命令判定
 ├─ AGY 包装器启动或运行失败 → force_ask
 ├─ 空原始输入 → Claude PASS；Codex 共享入口 block，不签发 token
 ├─ 非空原始输入的 JSON 解析失败 → Claude MEDIUM；Codex 共享入口 block，不签发 token
 └─ 输入可解析
      ├─ Codex 原生事件无法识别或结构无效 → block，不签发 token
      ├─ Codex 的 SessionEnd → 清理当前会话；缺身份或清理失败时写 stderr，退出 1
      ├─ Codex 启用、批准或非空 Bash 命令检查缺会话身份 → block，不签发 token
      ├─ Codex 启用控制（只认安装目录中该入口的完整独立调用）→ 记录当前会话；重复启用保持激活
      ├─ Codex 批准控制（同样只认完整独立调用）
      │    ├─ 未获用户批准 → 保持等待，不执行控制命令
      │    ├─ token 不匹配当前 pending → block，保留未批准状态
      │    └─ token 匹配 → 记录一次批准，等待原命令重试
      ├─ 非 Bash 事件或明确未激活 → PASS
      ├─ 合法 Bash 事件中的 command 缺失、为空或非字符串 → 不追加 Careful 限制
      ├─ 已取得准确命令但必要检查失败 → MEDIUM
      └─ 已激活的 Bash 检查 → 完整命令文本
                ├─ 命中 IFS、含 base64 解码的命令替换或解码后交给 shell 的混淆形态 → MEDIUM
                └─ HIGH 判定
                     ├─ 可识别简单命令，递归删除整棵根目录或家目录 → HIGH
                     ├─ 可识别简单命令，强推可确定的默认分支 → HIGH
                     └─ 复合命令、不满足 HIGH 或默认分支不可确定
                          ├─ 完整匹配单条生成目录清理例外 → PASS
                          └─ MEDIUM 内置规则
                               ├─ 按表中顺序命中任一内置规则 → MEDIUM
                               └─ 八类都未命中 → 全局附加规则 → 当前项目附加规则
                                    ├─ 项目不可识别或无项目规则 → 只用适用的全局规则
                                    ├─ 规则缺席、空行、注释或无效正则 → 跳过对应项
                                    ├─ 规则无法正常读取或检查 → MEDIUM
                                    ├─ 第一条有效规则命中 → MEDIUM
                                    └─ 全部未命中 → PASS

权限结果
 ├─ PASS → Claude、Codex 返回 {}，AGY 返回 allow → 宿主自己的权限继续生效
 ├─ HIGH
 │    ├─ Claude、AGY → 分别用 permissionDecision、decision 返回 deny
 │    └─ Codex → decision = block；解释 HIGH 拒绝，不签发可批准重试
 └─ MEDIUM
      ├─ AGY → force_ask，本次同意只放行当前命令，拒绝或未答则不执行
      ├─ Claude → hookSpecificOutput.permissionDecision = ask
      │    ├─ 用户批准 → 由宿主决定本条命令能否执行
      │    └─ 拒绝或未回答 → 不执行，Careful 仍激活
      └─ Codex → block
           ├─ 因检查失败无法取得准确命令 → 说明限制，不签发 token；取得准确输入后重新检查
           └─ 准确命令可得 → 同一命令沿用 token，另一条 MEDIUM 命令覆盖唯一 pending 并换 token
                ├─ 拒绝或未回答 → 不生成批准，不重试
                └─ 用户批准 → careful-approve <token>
                     ├─ token 不匹配当前 pending → block，保持未批准
                     └─ token 匹配 → 原命令只重试一次，先重新判定
                          ├─ HIGH → 拒绝，旧批准仍受 HIGH 限制
                          ├─ MEDIUM 且准确 token 相符 → 消费一次批准，再交宿主原权限
                          ├─ MEDIUM 且批准不符 → 继续 block，等待该命令的真实批准
                          └─ PASS → 如有该命令的相符批准则一并消费，再交宿主原权限
```

## Activation and Lifecycle

Claude 的 Careful 检查由本 Skill frontmatter 声明 `PreToolUse(Bash)` Hook，调用本 Skill 后由宿主挂载并随本会话生效；Skill 返回后其他轮次的 Bash 调用同样经过检查，会话结束时宿主结束这个作用域。Hook 命令定位安装后的 `hooks/claude/careful-hook`（Windows 使用 `.cmd` 包装器），由 TS 调用共享命令判定。其他 Skill 的调用不挂载 Careful。

Codex 使用已安装的用户级 `PreToolUse(Bash)` 和 `SessionEnd` Hook。入口先用已安装运行时的绝对路径替换示例中的 `${PARAX_ROOT}`，路径含空格时用引号括住整个脚本路径，再单独执行这条命令。Hook 在 Shell 展开变量前读取命令原文。

```bash
bun ${PARAX_ROOT}/bin/parax-codex-safety.ts careful-enable
```

控制 CLI 发出请求，实际状态由收到该事件的 Hook 写入：Hook 原子写入本会话的 careful 记录，成功后通过原生 `hookSpecificOutput.additionalContext` 返回本次启用确认，返回方式与 [Freeze](freeze-doc.md) 的启用确认相同，内容为 mode=careful、active=true 和本会话 session_id；项目认不出来不影响启用。Hook 只把安装目录中该入口的完整独立调用当作控制命令，显示命令的文字、其他脚本和复合命令都按普通 Bash 检查。入口只认当前这次调用的原生确认。CLI 返回的 `activation requested` 和普通输出只表明已发出请求，之前的回执属于之前的调用。缺失宿主接线或激活未确认时说明限制，保留用户原任务，不伪称已经保护后续命令。

激活不预先批准任何危险操作。重复启用不延长某条命令的批准范围。Claude 的会话作用域由宿主管理；Codex 按会话保存状态，结束当前会话时清理这个会话的状态目录（同一目录里还有 Freeze 的启用记录，一起清理）。其他会话的状态和项目边界不受影响；新会话需要自己的启用请求。

### AGY Activation

在 AGY 用运行时的绝对路径替换 `${PARAX_ROOT}`，通过 `run_command` 单独调用 `bun "${PARAX_ROOT}/bin/parax-agy-safety.ts" careful-enable`。`hooks/agy/careful-hook` 将原生事件交给 `safety-hook.ts`。只有安装目录中该入口的独立命令才触发写入。Hook 以 `conversationId` 定位私有目录，原子写入 `careful`，返回 `decision=allow` 和 `overwrite.CommandLine`，在命令末尾追加 `--confirmed-session <conversationId>`。AGY 不用 `additionalContext`，调用方不得自行追加参数。

CLI 核对对应会话的标记后才输出 `mode=careful`、`active=true`、`conversationId`。只接受本次改写后退出零且身份匹配的回执。只有 `requested=true`、执行失败、缺标记或收到旧回执时说明保护未确认，保留原任务。重复启用不授予命令权限。非受管会话的 `SessionStart` 只清理超过七天未使用的其他 AGY 会话目录，保留当前会话、近期活跃会话和项目边界；清理失败报告错误。

## Command Policy

### Order

按完整输入依次执行：JSON 解析与事件识别 → 当前会话范围 → 完整命令提取 → 混淆形态 → `HIGH` → 生成目录例外 → `MEDIUM` 内置规则 → 附加规则 → `PASS`。任何较早的明确结果结束本次判定。

这里的“简单命令”仅指固定检查可直接识别的形式。含分号、`&&`、`||`、管道或换行的命令跳过 `HIGH`，继续检查整条命令的 `MEDIUM` 风险。

### Obfuscated Shell Text

`${IFS}`、完整变量名 `$IFS`（如 `$IFS_FOO` 属于其他变量）、含 base64 解码的命令替换，以及 `base64 -d` / `--decode` 后管道交给 `sh` 或 `bash` 的形态，进入 `MEDIUM`。检查只识别文本并说明原因，不执行命令替换、解码结果或模式文本。

### High Risk

`HIGH` 只有以下两类，均须满足简单命令条件。识别目标时略过引号外的 `&>`、`&>>` 及其重定向去向，引号内的同名文本仍按目标内容处理。

1. **递归删除整棵根目录或家目录。** 固定可识别的 `rm` 或 `sudo rm` 带 `-r`、`-R` 或 `--recursive`；`--` 之前均可识别递归选项，`--` 之后的参数按操作数处理。去除可识别的选项和重定向装饰后，所有目标均属于 `/`、`//`、`/*`、`~`、`~/`、`$HOME`、`$HOME/`、`${HOME}`、`${HOME}/`。允许识别一层包裹引号。混入其他目标、只是家目录下的子目录或无法确定目标集合时，继续按 `MEDIUM` 规则判断。
2. **强推默认分支。** 固定可识别的 `git push` 使用 `-f`、`-fu`、`-uf`、`--force` 或加号 refspec，且可确定目标是默认分支。默认分支先取本地 `refs/remotes/origin/HEAD`；缺席时依次检查 `refs/remotes/origin/main`、`refs/remotes/origin/master`。保留 `release/2.0` 这类完整名称，按字面目标比较；`+main`、`+HEAD:main`、`HEAD:main` 及一层包裹引号按目标分支判定。参数全为 `-f` 或 `--force` 的裸 `git push`，在当前分支就是已确定默认分支时进入 `HIGH`。默认分支未知时保留普通强推警告。

`--force-with-lease` 本身不触发 `HIGH`；命令另带 `-f`、`-fu`、`-uf`、`--force` 或加号强推 refspec 时，仍判断那些显式强推形式。`HIGH` 直接拒绝。模型须保留原命令与当前宿主的保护设置。

### Safe Cleanup

单条、完整匹配的递归 `rm` 命令，全部目标均为以下生成目录时返回 `PASS`：

`node_modules`、`.next`、`dist`、`__pycache__`、`.cache`、`build`、`.turbo`、`coverage`。

允许路径前缀、多个生成目录目标和大写 `-R`。以整条命令匹配例外；包含命令串联、管道、注释、换行、反引号或 `$()` 命令替换的文本继续接受普通检查，哪怕结尾是生成目录。普通 `$VAR` 路径前缀同样可以匹配；前面的混淆检查仍有优先权。例外未命中就继续判定。

### Medium Risk

按下表顺序取第一条内置匹配，返回相应危险原因。AGY 从 `CommandLine` 取命令，Claude 和 Codex 从 `tool_input.command` 取命令。递归删除与强推检查去掉引号外的行尾注释并合并反斜杠续行，其余六类匹配原始命令。SQL 匹配不区分大小写。

| Order | Family | Handling |
|---|---|---|
| 1 | `rm -r`、`rm -R`、包含递归标志的短选项、`rm --recursive` | 提醒递归删除会永久删掉目录及文件 |
| 2 | `DROP TABLE`、`DROP DATABASE` | 提醒删除数据库对象 |
| 3 | `TRUNCATE` | 提醒清空表数据 |
| 4 | `git push` 的 `-f`、`-fu`、`-uf`、`--force` 及加号 refspec | 提醒重写远端历史；`--force-with-lease` 不升级为 HIGH，但仍按普通 force 匹配发出警告 |
| 5 | `git reset --hard` | 提醒丢失未提交修改 |
| 6 | `git checkout .`、`git checkout -- .`、`git restore .` | 提醒丢弃工作区修改 |
| 7 | `kubectl delete` | 提醒删除集群资源 |
| 8 | `docker rm -f`（含 `-fv`、`-vf`、`-f=1`、`--force`、`--force=1`、`--force=true`，不含 `--force=false`）、`docker system prune` | 提醒强制删除容器或清理镜像和缓存 |

用户需要其他命令的警告时，通过下节的附加规则表达。

### Additive Patterns

`STATE_ROOT` 取自 `PARAX_STATE_ROOT`，非空时须为绝对路径，纯空白和相对路径均拒绝；未设置或为空串时用 `~/.parax`。两级规则由用户通过 [parax config careful-patterns](config-doc.md#commands-and-storage) 查看、替换或清空。Hook 按需只读当前用户和当前项目的 `careful_patterns`。项目按[工作目录](scripts/resolvers/preamble/gen-preamble-bash.md#project-slug)识别，不写缓存。缺库、缺行或空串表示没有附加规则；项目身份未知时只使用全局规则。

内置规则未命中时才匹配附加规则。先全局、后当前项目，第一条有效匹配进入 `MEDIUM`。每行一条 POSIX ERE，跳过空行、以 `#` 开头的注释和无效表达式。`grep -E` 退出码 1 或 2 时继续下一条。读取或匹配失败时说明检查不完整并进入 `MEDIUM`。启用和检查均不执行规则文本，也不创建或修改规则。`HIGH`、内置警告和生成目录清理例外仍优先生效。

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

Codex 包装器缺少 Bun 或运行崩溃时以 stderr 说明原因并退出 2；`SessionEnd` 清理失败保留原非零退出码、stderr 原因和空 stdout。Codex 的 `PASS` 输出 `{}`；需要暂停或拒绝时输出：

```json
{"decision":"block","reason":"[careful] <specific reason>"}
```

`MEDIUM` 使用“准确命令、一次批准、原样重试一次”的宿主适配。Codex 控制或非空命令检查缺会话身份，或检查失败且缺少准确命令时，只返回说明限制的 block，不签发 token；取得准确输入后重新走正常检查。先由 Hook 保存待批准命令，再向用户展示准确命令和原因。检查失败时说明未完成的检查，命中危险规则时说明具体风险。用户明确同意后，原样执行 Hook 本次返回的独立批准命令，其中已填入安装路径和本次 token。命令格式如下：

```bash
bun ${PARAX_ROOT}/bin/parax-codex-safety.ts careful-approve <token>
```

`careful-approve` 同样只认安装目录中该入口的完整独立调用。批准必须对应当前会话中正在等待的准确 token。token 有误、用户拒绝或未回答时保留未批准状态。重试时重新判定原命令：`HIGH` 始终拒绝；仍为 `MEDIUM` 时，完整命令和 token 均匹配才使用这次批准并清除两条记录，随后交给宿主处理。若重试变为 `PASS`，清除与该命令相符的批准和待批准记录后，交给宿主处理。其他命令按各自的判定结果处理，不使用这次批准。批准控制 CLI 的成功输出只代表控制请求，实际放行由 Hook 判定。重试后的其他命令仍按正常规则检查。

`HIGH` 使用相同的 Codex `block` 输出表达拒绝，不签发可用于这次 HIGH 重试的批准。各宿主权限输出不同，三种业务结果及先检查后执行的顺序相同。

AGY `PreToolUse` 的 `PASS` 返回 `{"decision":"allow"}`，仍遵守宿主权限；空对象会阻断工具。`HIGH`、事件解析失败、身份或启用记录异常、已激活时命令或工作目录无效均返回 `deny`。`MEDIUM`（含 `checkFailed`）返回 `force_ask` 并给出具体原因和原命令，忽略持久允许，用户只决定本次执行。包装器在 Bun 缺失、进程失败或无输出时退出零并返回 `force_ask`，不宣称检查成功。

## State and Consumption

| Artifact | Content | Writer | Reader and Lifecycle |
|---|---|---|---|
| `${STATE_ROOT}/codex-hooks/sessions/<session-key>/careful` | `active` 和末尾换行 | Codex 启用控制事件 | 同会话后续 Bash；SessionEnd 清理当前会话目录 |
| 同一 Codex 会话目录的 `pending.json` | JSON 字段 `command`、`token`，保留完整准确命令 | 每次不同命令触发 MEDIUM 时覆盖单槽 | 批准控制读取；相符的获批命令通过本次 Careful 检查时移除 |
| 同一 Codex 会话目录的 `approved` | 准确 token 和末尾换行 | 已获用户批准的控制事件 | 相符的获批命令通过本次 Careful 检查时消费一次；SessionEnd 清理 |
| `${STATE_ROOT}/agy-hooks/sessions/session-<conversationId>/careful` | `active` 和末尾换行 | AGY 原生启用请求 | CLI 与本会话命令检查；读取有效记录时更新会话活跃时间 |
| 两级配置的 `careful_patterns` | 一行一条模式 | 用户维护 | 检查时按全局、当前项目顺序只读消费 |

`session-key` 由当前会话编号转换为可安全用作目录名的字符串。每个会话只有一个 pending，其他 MEDIUM 命令会覆盖它并生成新 token。待批准记录保存准确命令和本次请求的 token；批准时匹配当前 pending 的 token，命令未变且尚未批准时沿用原记录。重试时逐字比较命令原文，相符时才读取批准。

TS 负责以原子方式写入会话文件。模型不拼造另一个会话的目录或 token。读取、写入或清理失败时保留真实错误和未确认状态，不把失败返回视为成功启用、成功批准或成功解除。

## Branches

| Branch | Handling | Execution | Verification |
|---|---|---|---|
| Claude 准确启用请求 | 挂载本会话的 Bash 检查 | 本 Skill frontmatter 的 Hook，会话作用域由宿主管理 | 后续另一轮 Bash 仍接受检查 |
| AGY 独立启用请求 | 本会话原子写入后改写命令 | CLI 核对本会话标记 | 缺回执或身份不符时保留原任务并报告未确认 |
| AGY 命令检查 | PASS、MEDIUM 或检查失败、HIGH | 分别返回 allow、force_ask、deny | 逐次批准，不留通用许可 |
| AGY 解析或激活状态异常 | 拒绝执行 | deny；包装器启动或运行失败则 force_ask | 不静默放行 |
| AGY SessionStart | `PARAX_SUPERVISED_JOB_ID` 去除首尾空白后非空时跳过清理，否则清理超过七天未使用的其他会话 | 只处理 AGY 会话目录 | 保留本会话、活跃会话及项目边界 |
| Codex 启用请求 | 通过已安装的 Hook 激活 | `careful-enable` 只发控制请求；Hook 原子写入成功后返回原生启用确认 | 只认本次原生确认，不只看 CLI exit 0 |
| 重复启用 | 保持激活 | Claude 沿用同一会话的挂载，Codex、AGY 使用同一会话标记 | 不产生另一会话或通用批准 |
| 显示文字、其他脚本或复合命令里出现控制命令 | 不当作启用或批准 | 只识别完整的规范入口调用，其余按普通 Bash 检查 | 不借控制分支放行同一条命令里的其他内容 |
| 宿主接线、身份或激活未确认 | 说明保护限制 | 不宣称生效；Codex 控制或非空命令检查缺身份时 block 且不签发 token | 缺失接线、错误身份不冒充成功 |
| 会话结束 | Claude 由宿主结束挂载；Codex 清理当前会话 | Codex 的 SessionEnd 删除本会话安全状态 | 后续新会话不继承激活，其他会话保持原状 |
| 清理失败 | 保留未确认解除 | 报告真实失败 | 不声称已清理，不扩大删除范围 |
| 空原始输入 | Claude PASS；Codex block | Claude 返回 `{}`；Codex 共享入口说明事件无法解析，不签发 token | 分别验证两宿主的结果 |
| Codex 原生事件无法识别或结构无效 | block | 共享入口说明检查未完成，不签发 token | 不把可解析 JSON 当作合法原生事件 |
| 非空原始输入的 JSON 解析失败 | Claude MEDIUM；Codex block | Claude 询问；Codex 在解析阶段停止，不签发 token | 两个宿主均说明解析失败 |
| 已确认身份和命令，必要检查失败 | MEDIUM | 说明未完成的检查 | 不静默放行，不伪造危险匹配 |
| 可识别非 Bash 事件或明确未激活 | PASS | 不追加 Careful 命令限制 | 不影响正常会话和其他 Hook 职责 |
| 合法 Bash 事件中的 command 缺失、为空或非字符串 | 不追加 Careful 限制 | 保留其他 Hook 的职责 | 与损坏或无法识别的原生事件分开 |
| IFS、含 base64 解码的命令替换或解码后交给 shell 的混淆形态 | MEDIUM | 在 HIGH 和清理例外之前判断 | 命令文本只识别、不执行 |
| 简单递归 rm，全部目标都在 HIGH 第 1 类列出的写法里 | HIGH | 识别选项、这些目标写法及一层引号 | 根目录、家目录、`-R`、长选项保持拒绝 |
| 家目录子目录、混合目标或复杂 rm | 继续普通规则 | 不推断 HIGH；也不只看最后一个 rm | 危险文本进入 MEDIUM |
| 简单强推默认分支 | HIGH | 显式 force、加号或 refspec 目标判定 | 引号与含斜杠默认分支保持准确 |
| origin/HEAD 缺席 | 依序取本地默认引用 | `origin/main`，再 `origin/master` | 不截断分支名，不做网络更新 |
| 默认分支不可确定或强推非默认分支 | MEDIUM | 保留普通强推规则 | 无 Git 上下文不清除强推警告 |
| 默认分支上的裸强推 | HIGH | 仅 force 参数且当前分支等于默认分支 | 非默认分支同形命令仍 MEDIUM |
| 复合命令 | 不进入 HIGH，继续完整文本判断 | 分号、串联、管道、换行排除 HIGH | 按整条命令检查 MEDIUM |
| 单独 --force-with-lease 形式 | 不进入 HIGH，普通 force 告警 | 与额外显式 force 或加号形式分开 | 只排除 HIGH，不写成永远 PASS |
| 单条生成目录清理完整匹配 | PASS | 固定八类目录及完整命令形态 | 多目标、大写 R、路径前缀；混入危险目标不适用 |
| 未命中清理例外 | 继续 MEDIUM | 按完整文本匹配八类内置规则 | 第一条匹配返回具体风险 |
| 内置规则未命中 | 检查附加规则 | 全局在前，当前项目在后 | 首条有效匹配追加 MEDIUM |
| 附加规则缺席、空行、注释或无效正则 | 跳过对应项 | 继续后续有效模式 | 不抑制内置结果，不因无效行终止其他规则 |
| 项目不可识别或没有项目规则 | 只用适用的全局规则 | 按项目识别规则 | 不读取其他项目 |
| 规则读取失败或匹配失败 | MEDIUM | 说明检查不完整 | 不伪装没有规则或没有命中 |
| 全部规则未命中 | PASS | AGY 返回 `allow`，其他宿主返回 `{}` | 宿主自己的权限仍生效 |
| Claude MEDIUM 获批 | 宿主处理本次命令 | `ask` 包装输出 | 不形成后续通用批准 |
| MEDIUM 被拒或未回答 | 保持未批准和会话保护 | 不执行命令、不自动重试 | 不伪记批准或解除 |
| Codex token 不匹配当前 pending | block | 不写成功批准 | 准确待批准命令不被错 token 放行 |
| Codex MEDIUM 获批且原命令重试 | 先重判，再消费相符批准 | `careful-approve`，原样重试一次 | 改变命令不复用批准；相符重试只消费一次 |
| 重试变为 HIGH | 拒绝 | 先判 HIGH，再考虑普通批准 | 任何旧批准仍受 HIGH 限制 |
| 重试变为 PASS | 交宿主原权限 | 消费该命令相符的批准及 pending；不动不相符的批准 | 一次批准不残留到后续调用 |
| Codex 控制或非空命令检查缺身份，或检查失败且缺少准确命令 | block 并说明限制 | 不签发 token；取得准确输入后重新检查 | 不猜造命令、token 或批准 |
| HIGH | 本次保护中拒绝 | Claude、AGY deny；Codex block 且不签发可批准重试 | 与 MEDIUM 的“先暂停再批准”分开 |
| 有 Plan、无 Plan、部分上游或其他工作流 | 相同命令规则 | 消费当前命令及宿主上下文 | 不把上游完成状态当作危险命令批准 |

## Build and Runtime Wiring

| Layer | Owner | Contract |
|---|---|---|
| Skill identity | `skills/careful/SKILL.md.tmpl` frontmatter | `name: careful`，工具声明为 `Bash`；description 说明命令范围、普通批准和高危拒绝，when_to_use 说明使用场景及与 Freeze 的区别 |
| 模板与生成正文 | `skills/careful/SKILL.md.tmpl`、公共 Skill Build | 模板承载本合同语义，生成目录与宿主命名按公共合同 |
| Claude 挂载、事件与输出 | `skills/careful/SKILL.md.tmpl` frontmatter 的 `PreToolUse(Bash)`、`hooks/claude/careful-hook`（Windows 为 `careful-hook.cmd`）、`hooks/claude/careful-hook.ts` | 本会话的 Bash 判定；wrapper 交给 Bun |
| 共享判定 | `lib/safety/careful.ts` 的 `checkCareful` | 完整命令规则、顺序和三种业务结果；各宿主消费相同结果 |
| AGY 激活与输出 | `bin/parax-agy-safety.ts`、`hooks/agy/careful-hook`、`hooks/agy/safety-hook.ts`、`lib/safety/agy-session.ts` | CLI 核对启用回执，安全 Hook 检查命令。`lib/safety/agy-session.ts` 管理 AGY 会话目录和过期清理；非受管会话启动时，`hooks/agy/recovery-hook.ts` 在 `SessionStart` 调用 `cleanAgySessions` |
| Codex 激活、批准与输出 | `bin/parax-codex-safety.ts`、`hooks/codex/safety-hook.ts` | 控制入口和准确命令的一次批准；HIGH 与普通批准分开 |
| Codex 注册 | `lib/platform/codex-hooks.ts` 的安装接线 | Bash 与 SessionEnd 指向已安装运行时；共享文件里其他 Hook 各管各的职责 |
| Codex 正文改写 | 公共 `rewriteCodexSafetySkill`，见 [Host Documents](scripts/host-docs.md) | 在宿主改写阶段输出与三种结果一致的实际执行说明 |

宿主转换保留 HIGH 拒绝，并如实报告检查失败。

## Verification

用隔离子进程向 Hook 喂 JSON，检查真实退出、解析后的宿主结果、具体原因与错误输入；默认分支使用临时 Git 仓库；附加规则使用临时状态目录。命令只作检查输入，不实际执行其中的删除、数据库或强推操作。

定向验证覆盖本合同 Branches：Claude、Codex 与 AGY 激活后跨轮检查、未激活与另一会话隔离、三种权限结果、空值与坏输入、HIGH 与 MEDIUM、完整白名单、混淆和复合文本、默认分支回落、全局和项目附加规则、准确批准一次消费及清理。对 TS 入口做合成输入验证，对 Hook 用子进程验证，对 Skill 散文与宿主生成正文做结构和逐项对照；测试预期以本合同的实际分支为准。

公共构建确认模板没有占位符，核对前言等级、宿主改写和生成的说明。
