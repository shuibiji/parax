# Unfreeze Contract

## Purpose

`unfreeze` 显式删除当前项目的 Freeze 编辑边界，不结束当前宿主会话。它只解除 Freeze 追加的目录限制，不改变宿主权限、用户任务范围或 Careful 的命令检查，也不执行或回滚文件编辑。

本入口可独立运行，不依赖 Plan、评审或其他上游产物。是否需要删除取决于当前项目的边界文件，与本会话是否调用过 Freeze 无关；项目边界真正缺席才是幂等空操作。用户调用本入口就是解除请求，直接进入清理流程。

## Contract Relations

| Contract | Responsibility |
|---|---|
| [Freeze 状态](freeze-doc.md#state-and-commands) 与[会话生命周期](freeze-doc.md#directory-and-lifecycle) | 唯一项目边界、项目和状态目录定位、严格状态读取、clear 字段及各宿主会话生命周期 |
| [Skill Build](scripts/gen-skill-docs.md) | 无前言等级、模板展开、各宿主产物路径和构建失败 |
| [Host Documents](scripts/host-docs.md) | 宿主调用名称、frontmatter、路径及 Codex 安全说明改写 |
| [Careful](careful-doc.md) | 独立的命令检查与批准，Unfreeze 不解除它 |

业务项目使用安装后的 Skill 与状态命令；解除结果由同项目已启用的 Freeze 检查在后续调用时读取。

## Inputs and Outputs

| Item | Contract |
|---|---|
| Request | 用户明确解除当前项目的 Freeze 边界；无需先调用 Freeze，不以原冻结目录仍存在为前提 |
| Project | 按 Freeze 合同定位当前项目：显式合法 SLUG 优先，否则按 [Preamble Bash](scripts/resolvers/preamble/gen-preamble-bash.md) 的项目标识算法推导，不写 `slug-cache`；不按待编辑文件的位置切换项目 |
| State root | `PARAX_STATE_ROOT` 未设置或为空串时使用 `$HOME/.parax`，非空值须为绝对路径。与 Freeze 的写入命令和 Hook 使用同一个状态目录 |
| Command | bin/parax-freeze.ts clear，不接收目录、会话编号或任意状态文件路径 |
| Success | 退出零及有效 JSON：changed、path、removed、boundary，按本次删除或缺席结果报告 |
| User result | 分别说明已删除的合法边界、已移除但没有可信旧边界值的状态、原本未设边界，或本次失败与当前可确认状态 |

项目无效、`PARAX_STATE_ROOT` 为非空相对路径（含纯空格）或无法确定同一读写位置时，停止并说明原因，不尝试别的项目或状态目录。所有命令使用同一请求上下文，路径和环境值按实际宿主正确引用，不当作 shell 代码执行。

## Flow

```text
宿主生成与安装（按 Skill Build 和 Host Documents）
  ├─ Claude 正文 → 说明保留本会话 Skill Hook 作用域；Unfreeze 不新挂编辑 Hook
  ├─ AGY 正文 → run_command 直接调用 clear，不传启用参数；拒绝或失败按原上下文确认
  └─ Codex 正文 → 说明保留原生注册与会话记录；解除只调用 clear

用户调用 Unfreeze（独立运行，无需先开启 Freeze）
  原生 Hook 未启用或未受信任 → 不作为解除前置条件，仍遵守本次 Bash 权限
  ├─ 当前项目、绝对状态目录或安装命令无法确定 → 停止并报告，不转用其他位置
  └─ 上下文明确 → 执行当前项目的 clear
       ├─ 宿主拒绝执行或命令无法启动 → 报告未完成，仅在上下文明确且允许检查时按原项目 read，不直接删除
       ├─ 项目目录缺席 → 直接返回 absent，不建目录、不改权限、不取锁
       └─ 项目目录存在 → 取得项目边界的文件事务锁
            ├─ 目录查询、加锁或删除失败 → 返回失败
            └─ 严格读取当前项目边界
                 ├─ 真正缺席 → changed=false、removed=absent、boundary=null
                 ├─ 合法可读 → 保存原边界值，仅删除该状态项；原冻结目录失效不阻止解除
                 │    └─ 删除成功 → changed=true、removed=valid、boundary=原边界
                 └─ 读取失败或不合法 → 按文件操作显式移除，不跟随链接、不递归、不采信边界值
                      ├─ 删除失败 → 返回失败
                      └─ 删除成功 → changed=true、removed=corrupt、boundary=null
            合法状态的删除失败 → 返回失败
       消费命令结果
         ├─ 非零、JSON 无效、字段矛盾或 path 不匹配 → 报告失败，不宣称解除
         │    └─ 仅上下文明确且获准时在同一项目用 read 确认状态，否则报告状态未明
         │         ├─ 缺席 → 说明目前没有项目边界，不把失败的 clear 改判成功
         │         ├─ 存在合法边界 → 说明当前边界，不推断删除过程、不再次清除
         │         └─ 无法读取 → 说明状态无法确认，不承诺未改变或已回滚
         └─ 成功结果有效 → 按 valid / corrupt / absent 告知实际结果

解除后的检查与生命周期
  ├─ 当前会话从未启用 Freeze → 保持未启用，不因 Unfreeze 新增挂载或开启记录
  ├─ Claude 已有本会话 Skill Hook → 保留；正常检查读到项目边界缺席时不追加目录限制
  ├─ AGY 已有本会话 freeze 记录 → 保留；write_file、edit_file 读到边界缺席时返回 allow，检查失败返回 deny
  ├─ Codex 已有本会话 freeze 记录 → 保留；正常 apply_patch 检查读到边界缺席时不追加目录限制
  ├─ Hook、会话记录或检查输入自身有错误 → 仍按 Freeze 合同处理，各类检查故障照常报告
  ├─ 同项目其他已启用会话 → 后续检查读取同一共享边界；其他项目不受影响
  ├─ 再次调用 Unfreeze 且边界仍缺席 → 幂等成功
  ├─ 用户再次 Freeze，或同项目另一会话重设边界 → 后续检查读取新边界
  └─ 正文结束、回复结束、压缩、切换项目、新会话或真正会话结束 → 按 Freeze 生命周期，不由 Unfreeze 改写
```

## State and Commands

唯一解除目标按 [Freeze](freeze-doc.md#state-and-commands)：

```text
$STATE_ROOT/projects/$SLUG/freeze-dir.txt
```

`${PARAX_ROOT}` 为安装目录，`$STATE_ROOT` 为本次固定的绝对状态目录，`$SLUG` 为当前项目标识。按项目与状态目录的定位规则取得这些值，各宿主执行相同的状态操作：

```bash
export SLUG
bun "${PARAX_ROOT}/bin/parax-freeze.ts" clear
```

状态入口 `clearFreezeBoundary` 先检查项目目录，缺席即返回 absent；已有目录在锁内读取并删除状态项，删除成功即返回。清理不扫描历史临时文件，不清空项目目录或会话目录。`clear` 只操作固定状态项，不删除其中记载的目录及内容，不跟随状态文件符号链接删除目标；目录删除失败时保留错误。

合法状态的格式按 [Freeze](freeze-doc.md#state-and-commands) 严格读取。空文件、非法编码、多行、非法边界格式、符号链接、非普通文件及读取错误均按状态异常处理。显式解除允许移除无法取得可信边界的状态项；删除成功才返回 corrupt。若删除状态项失败，例如实际为目录，报告失败，不扩大删除范围。原冻结目录失效不阻止清理固定状态项。

| removed | changed | boundary | Meaning |
|---|---|---|---|
| valid | true | 严格读取到的原边界字符串 | 合法项目边界已删除 |
| corrupt | true | null | 当时的状态文件未通过严格读取，已被显式移除，原边界未知 |
| absent | false | null | 项目边界原本真正缺席，未创建新边界 |

`path` 必须是当前项目在同一个状态目录下的状态文件路径。字段类型及组合必须符合上表；非零退出、缺字段、无效 JSON、错误项目路径或矛盾组合一律按失败处理。corrupt 只记录移除结果；结果不含旧边界或具体读错原因。

定位目录、取锁或删除失败时保留实际错误。用 `read` 在同一项目与状态目录下确认当前状态：

```bash
export SLUG
bun "${PARAX_ROOT}/bin/parax-freeze.ts" read
```

`read` 也须退出零且 JSON 有效，`path` 匹配当前状态文件；active=false、boundary=null 表示此刻缺席，active=true 则报告其合法边界。读取失败或无效结果时报告无法确认，不把失败的 clear 改报成功，不自动重删或回滚。未能确定项目与状态目录时不运行此确认；宿主不允许执行时不换工具绕过。

成功确认描述的是本次操作观察到的状态，不承诺永久解除。`set` 与 `clear` 使用同一把文件事务锁串行处理；之后另一会话可以重新设置边界。发现当前已有新边界时报告实际值，不把它当成可以自动删除的残留。

## Host and Session Behavior

Unfreeze 不以原生 Hook 是否启用、受信任或当前会话是否开启 Freeze 作为清理项目状态的前置条件，也不执行 Codex 或 AGY 的 activate。状态命令仍须遵守宿主对本次 Bash 调用的实际权限与其他检查；受阻就报告，不绕过。

AGY 通过 `run_command` 在原项目执行相同的 `clear`，不传 `--confirmed-session`。执行受阻或结果无效时保留失败，允许检查时按原上下文调用 `read`。`PreToolUse(write_file|edit_file)` 继续核对已有的会话标记和项目边界。边界缺席返回 `allow`，检查异常仍返回 `deny`；不会解除 Careful。受管会话跳过 `SessionStart` 清理，其他会话只清理超过七天未使用的其他会话，见 [Careful](careful-doc.md#agy-activation)。

Claude 只保留已由 Freeze Skill 挂载的本会话 Edit/Write Hook；Codex 保留原生 Hook 注册和本会话已有的 freeze 记录。没有会话范围时不会因为 Unfreeze 创建它。正常检查在项目边界缺席时不追加目录限制，但原生检查故障、会话记录错误、宿主权限及 Careful 仍按各自规则处理。

一个项目只有一份共享边界。因此本会话没有开启 Freeze 时，也能明确解除同项目已有的边界；同项目其他已启用会话随后读取同一结果。只清理当前项目，不修改其他项目或其他会话记录。再次 Freeze、正文结束、回复结束、压缩、同会话切换项目、新会话和真正 SessionEnd 均按 Freeze 合同，不由本入口新增结束动作。

结果说明保留真实状态路径与可确认的旧边界。合法边界删除说明已解除哪个项目边界；corrupt 说明移除了无法严格读取的状态而没有可信旧边界值；absent 说明本项目原本未设边界。本会话已启用 Freeze 时说明检查仍在，未启用时说明保持未启用；再次 Freeze 会重新设置边界。原任务授权范围保持不变。

## Branches

| Scenario | Action | Execution | Verification |
|---|---|---|---|
| 无计划、上游未做或当前会话未启用 Freeze | 正常独立解除 | 定位当前项目并调用 clear | 不把未启用会话当作项目状态缺席 |
| 项目无效、状态根为非空相对路径或读写位置不一致 | 停止并说明原因 | 不转用其他项目或状态目录 | 未清理错误位置，也不执行无上下文的 read |
| 安装命令无法定位、宿主拒绝或命令无法启动 | 报告未完成 | 不用其他工具直接删除 | 不把未执行说成解除成功 |
| 原生 Hook 未启用或未受信任 | 不作为状态清理前置检查 | clear 仍遵守实际 Bash 权限 | 不先 activate，不修改原生配置或信任 |
| 状态真正缺席（含重复解除时仍缺席） | 幂等成功 | absent、changed=false、boundary=null | 无新项目边界被创建 |
| 合法边界存在 | 删除固定状态项 | valid、changed=true、原 boundary | 原值准确，未删除原冻结目录 |
| 原冻结目录已失效 | 仍处理固定项目状态项 | 按状态读取结果执行 clear | 不要求恢复目录后才能解除 |
| 状态格式错误、符号链接、非普通项或读取错误 | 显式移除能按文件操作移除的状态项 | 严格读取失败后删除成功；corrupt、boundary=null | 不跟随链接删除目标，不把错误改报 absent 或伪造旧边界 |
| 状态项是目录或删除失败 | 报告失败 | 不改用递归删除 | 未扩大删除范围 |
| 目录查询、加锁或删除失败 | 保留失败 | 同一事务工具及准确错误 | 不凭删除动作或退出文本宣称成功 |
| 非零退出、JSON 无效、字段矛盾或 path 不匹配 | 不接受成功结果 | 同一上下文用 read 确认当前状态 | 未把其他项目结果或无效字段当作解除证明 |
| 失败后 read 确认缺席 | 说明当前缺席，同时保留 clear 失败 | active=false、boundary=null、正确 path | 不把失败操作改判成功 |
| 失败后 read 发现合法边界 | 报告当前边界 | 使用合法 read 结果 | 不推断删除过程，不自动再次清除 |
| read 被拒绝、失败或结果无效 | 报告无法确认 | 不换状态目录、不换工具、不回滚 | 不承诺状态未变 |
| 当前会话已有 Freeze 作用域 | 保留作用域，正常检查读缺席时不追加目录限制 | Claude 保留 Skill Hook；Codex、AGY 保留已有会话记录 | 不删除会话开启状态或注销 Hook |
| 当前会话未开启 Freeze | 保持未开启 | 不创建挂载或会话记录 | 仍按项目边界判断是否有实际清理 |
| Hook、会话记录或检查输入自身出错 | 仍按 Freeze 合同处理 | Unfreeze 只清理项目边界 | 不把解除边界说成修复了检查故障 |
| 同项目多会话或不同项目 | 同项目后续读取共享结果，其他项目不变 | 只 clear 当前项目文件 | 不以单会话范围误称项目文件为私有 |
| 用户再次 Freeze 或另一会话重新设置 | 后续检查读取新边界 | 按 set、clear 的文件事务锁与 Freeze 生命周期 | 不承诺永久解除，不自动删除后来的边界 |
| 正文结束、回复结束、压缩、切换项目、新会话或真正会话结束 | 按 Freeze 生命周期 | 无 Unfreeze 专属结束动作 | Careful 与会话状态不被本入口改写 |
| AGY 解除请求 | run_command 执行 clear，失败时按原条件 read | 不启用新会话，不改原生注册 | 边界缺席时 allow，检查异常仍 deny，重设后按新边界判断 |
| Claude 与 Codex 生成正文 | 分别描述实际保留的 Hook/会话范围 | 宿主改写与路径处理按 Host Documents | 两端解除都只使用 clear，工具名称与宿主一致 |

## Build and Runtime Wiring

`skills/unfreeze/SKILL.md.tmpl` 是正文源，按 [Skill Build](scripts/gen-skill-docs.md) 的等级表不带前言。

各宿主的模板展开、宿主改写和安装路径按 Skill Build、[Host Documents](scripts/host-docs.md)。Codex 安全正文由 rewriteCodexSafetySkill 的 Unfreeze 分支生成，描述实际保留的原生注册及会话范围，不混入 Claude 专属挂载说明或 Freeze 的开启步骤。

运行链为“Unfreeze 正文 → bin/parax-freeze.ts clear → clearFreezeBoundary → 文件事务及严格状态读取 → 真实 JSON 结果”；后续检查按 Freeze 合同读取项目边界缺席。原生 Hook 注册、启用事实与 SessionEnd 由 Freeze 及宿主处理，本入口仅消费和删除项目边界。

## Verification

状态命令与 Hook 用隔离状态目录、真实进程结果和 JSON 检查，包括边界缺席时 Hook 不追加限制。

覆盖 Branches 的全部结果，特别是未开启会话但项目边界存在、重复解除、合法/坏状态/真缺席、权限与删除失败、错误 JSON 和项目路径、失败后的实际状态、会话记录保留、跨会话共享、其他项目隔离以及随后重设。只检查解除直接接口，不实际执行越界编辑或破坏性命令。

测试隔离 HOME 和 TMPDIR，`PARAX_STATE_ROOT` 只在对应测试内设置；不让并行测试共享真实用户状态。
