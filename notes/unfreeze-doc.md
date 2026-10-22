# Unfreeze Contract

## Purpose

`unfreeze` 显式删除当前项目的 Freeze 编辑边界，不结束当前宿主会话。它只解除 Freeze 追加的目录限制，不改变宿主权限、用户任务范围或 Careful 的命令检查，也不执行或回滚文件编辑。

本入口可独立运行，不依赖 Plan、评审或其他上游产物。是否需要删除取决于当前项目的边界文件，而不是本会话有没有运行过 Freeze；项目边界真正缺席才是幂等空操作。用户调用本入口就是解除请求，直接进入清理流程。

## Contract Relations

| Contract | Responsibility |
|---|---|
| [Freeze](freeze-doc.md) | 唯一项目边界、项目和固定根定位、严格状态读取、clear 字段及两宿主会话生命周期 |
| [Skill Build](scripts/gen-skill-docs.md) | 无前言等级、模板展开、两宿主产物路径和构建失败 |
| [Host Documents](scripts/host-docs.md) | 宿主调用名称、frontmatter、路径及 Codex 安全说明改写 |
| [Natural Expression](scripts/resolvers/preamble/gen-make-ai-speak-like-a-human.md) | 通过现有 MAKE_AI_SPEAK_LIKE_A_HUMAN 占位引用自然表达规则 |
| [Careful](careful-doc.md) | 独立的命令检查与批准，Unfreeze 不解除它 |

合同供开发时核对。业务项目使用安装后的 Skill 与状态命令；解除结果由同项目的已启用 Freeze 检查在后续调用时消费。

## Inputs and Outputs

| Item | Contract |
|---|---|
| Request | 用户明确解除当前项目的 Freeze 边界；无需先调用 Freeze，不以原冻结目录仍存在为前提 |
| Project | 沿 Freeze 合同定位当前项目：显式合法 SLUG 优先，否则从 origin、仓库根目录、当前目录推导；不按待编辑文件的位置切换项目 |
| State root | 默认 $HOME/.parax；覆盖值使用宿主启动环境中的绝对 PARAX_STATE_ROOT，与 Freeze 的 writer 和 Hook 使用同一固定根 |
| Command | bin/parax-freeze.ts clear，不接收目录、会话编号或任意状态文件路径 |
| Success | 退出零及有效 JSON：changed、path、removed、boundary，实际项目边界已确认缺席 |
| User result | 分别说明已删除的合法边界、已移除但没有可信旧边界值的状态、原本未设边界，或本次失败与当前可确认状态 |

项目无效、覆盖根为相对值或无法确定同一读写位置时，停止并说明原因，不尝试别的项目或状态根。所有命令使用同一请求上下文，路径和环境值按实际宿主正确引用，不当作 shell 代码执行。

## Flow

```text
宿主生成与安装
  ├─ Claude → 保留既有 Skill Hook 作用域的说明；不为 Unfreeze 新挂编辑 Hook
  ├─ Codex → 保留已有原生注册与会话记录的说明；解除只调用 clear
  └─ 唯一原文缺失、重复或宿主说明不符 → 按公共构建合同报错，不发布错误说明

用户调用 Unfreeze（独立运行，无需先开启 Freeze）
  原生 Hook 未启用或未受信任 → 不作为解除前置条件，仍遵守本次 Bash 权限
  ├─ 当前项目、固定绝对根或安装命令无法确定 → 停止并报告，不转用其他位置
  └─ 上下文明确 → 执行当前项目的 clear
       ├─ 宿主拒绝执行或命令无法启动 → 报告未完成，不换工具直接删除
       └─ 状态入口取得既有项目边界锁
            ├─ 加锁、受控清理或状态定位失败 → 返回失败
            └─ 严格读取当前项目边界
                 ├─ 真正缺席 → changed=false、removed=absent、boundary=null
                 ├─ 合法可读 → 保存原边界值，仅删除该状态项；原冻结目录失效不阻止解除
                 │    └─ 确认缺席 → changed=true、removed=valid、boundary=原边界
                 └─ 读取失败或不合法 → 按文件操作显式移除，不跟随链接、不递归、不采信边界值
                      ├─ 删除失败或无法确认缺席 → 返回失败
                      └─ 确认缺席 → changed=true、removed=corrupt、boundary=null
            合法状态的删除失败或任一最终缺席确认失败 → 返回失败
       消费命令结果
         ├─ 非零、JSON 无效、字段矛盾或 path 不匹配 → 报告失败，不宣称解除
         │    └─ 在已确定的同一上下文使用 read 确认当前状态
         │         ├─ 缺席 → 说明目前没有项目边界，不把失败的 clear 改判成功
         │         ├─ 存在合法边界 → 说明当前边界，不推断删除过程、不再次清除
         │         └─ 无法读取 → 说明状态无法确认，不承诺未改变或已回滚
         └─ 成功结果及缺席确认有效 → 按 valid / corrupt / absent 告知实际结果

解除后的检查与生命周期
  ├─ 当前会话从未启用 Freeze → 保持未启用，不因 Unfreeze 新增挂载或开启记录
  ├─ Claude 已有本会话 Skill Hook → 保留；正常检查读到项目边界缺席时不追加目录限制
  ├─ Codex 已有本会话 freeze 记录 → 保留；正常 apply_patch 检查读到边界缺席时不追加目录限制
  ├─ Hook、会话记录或检查输入自身有错误 → 仍按 Freeze 合同处理，解除不等于修复检查故障
  ├─ 同项目其他已启用会话 → 后续检查读取同一共享边界；其他项目不受影响
  ├─ 再次调用 Unfreeze 且边界仍缺席 → 幂等成功
  ├─ 用户再次 Freeze，或同项目另一会话重设边界 → 后续检查读取新边界
  └─ 正文结束、回复结束、压缩或真正会话结束 → 沿 Freeze 生命周期，不由 Unfreeze 改写
```

## State and Commands

唯一解除目标沿 Freeze 合同：

```text
${PARAX_STATE_ROOT:-$HOME/.parax}/projects/$SLUG/freeze-dir.txt
```

`${PARAX_ROOT}` 为安装根，`$STATE_ROOT` 为本次固定的绝对状态根，`$SLUG` 为当前项目标识。沿既有定位规则取得这些值，两宿主执行相同的状态操作：

```text
PARAX_STATE_ROOT="$STATE_ROOT" SLUG="$SLUG" bun "${PARAX_ROOT}/bin/parax-freeze.ts" clear
```

状态入口沿 `clearFreezeBoundary`，在既有锁内读取、删除并确认缺席。临时文件处理沿既有事务规则，只触及当前边界操作所属的临时文件；不清空项目目录或会话目录。`clear` 只操作固定状态项，不删除其中记载的目录及内容，不跟随状态文件符号链接删除目标；不能把文件清理失败升级成递归目录删除。

合法状态的格式沿 Freeze 合同严格读取。空文件、非法编码、多行、非法边界格式、符号链接、非普通文件及读取错误都不能当作缺席。显式解除允许移除无法取得可信边界的状态项；能安全移除且确认缺席才返回 corrupt。若状态项不能按文件操作移除，例如实际为目录，报告失败，不扩大删除范围。原冻结目录失效不阻止清理固定状态项。

| removed | changed | boundary | Meaning |
|---|---|---|---|
| valid | true | 严格读取到的原边界字符串 | 合法项目边界已删除并确认缺席 |
| corrupt | true | null | 既有状态未通过严格读取，已被显式移除并确认缺席；不能声称知道原边界 |
| absent | false | null | 项目边界原本真正缺席，未创建新边界 |

`path` 必须是当前项目在同一固定根下的状态文件路径。字段类型及组合必须符合上表；非零退出、缺字段、无效 JSON、错误项目路径或矛盾组合都不能作为成功结果。corrupt 不代表已经知道具体损坏原因；如实说明旧状态没有通过严格读取，不能把权限错误说成内容为空或格式损坏。

加锁、读取后的删除、受控临时文件处理或缺席确认失败，均保留失败结果。删除之前失败与删除之后失败不能混同；后者可能已经改变边界。使用已有 `read` 在同一项目与根下确认当前状态：

```text
PARAX_STATE_ROOT="$STATE_ROOT" SLUG="$SLUG" bun "${PARAX_ROOT}/bin/parax-freeze.ts" read
```

`read` 也须退出零且 JSON 有效，`path` 匹配当前状态文件；active=false、boundary=null 表示此刻缺席，active=true 则报告其合法边界。读取失败或无效结果时报告无法确认，不把失败的 clear 改报成功，不自动重删或回滚。未能确定项目与根时不运行此确认；宿主不允许执行时不换工具绕过。

成功确认描述的是本次操作观察到的状态，不承诺永久解除。`set` 与 `clear` 使用同一既有锁串行处理；之后另一会话可以重新设置边界。发现当前已有新边界时报告实际值，不把它当成可以自动删除的残留。

## Host and Session Behavior

Unfreeze 不以原生 Hook 是否启用、受信任或当前会话是否开启 Freeze 作为清理项目状态的前置条件，也不执行 Codex 的 activate。状态命令仍须遵守宿主对本次 Bash 调用的实际权限与其他检查；受阻就报告，不绕过。

Claude 只保留已由 Freeze Skill 挂载的本会话 Edit/Write Hook；Codex 保留既有原生 Hook 注册和本会话已有的 freeze 记录。没有会话范围时不会因为 Unfreeze 创建它。正常检查在项目边界缺席时不追加目录限制，但原生检查故障、会话记录错误、宿主权限及 Careful 仍按各自规则处理，不能承诺所有工具均已可执行。

一个项目只有一份共享边界。因此本会话没有开启 Freeze 时，也能明确解除同项目已有的边界；同项目其他已启用会话随后读取同一结果。只清理当前项目，不修改其他项目或其他会话记录。再次 Freeze、同会话切换项目、新会话、正文结束、压缩和真正 SessionEnd 均沿 Freeze 合同，不由本入口新增结束动作。

结果说明保留真实状态路径与可确认的旧边界。合法边界删除说明已解除哪个项目边界；corrupt 说明移除了无法严格读取的状态而没有可信旧边界值；absent 说明本项目原本未设边界。明确既有会话检查仍在，再次 Freeze 会重新设置边界。不能把“没有这项目录限制”说成扩大了用户任务授权。

## Branches

| Scenario | Action | Execution | Verification |
|---|---|---|---|
| 无计划、上游未做或当前会话未启用 Freeze | 正常独立解除 | 定位当前项目并调用 clear | 不把未启用会话当作项目状态缺席 |
| 项目无效、相对覆盖根或读写位置不能统一 | 停止并说明原因 | 不转用其他项目或根 | 未清理错误位置，也不执行无上下文的 read |
| 安装命令无法定位、宿主拒绝或命令无法启动 | 报告未完成 | 不用其他工具直接删除 | 不把未执行说成解除成功 |
| 原生 Hook 未启用或未受信任 | 不作为状态清理前置检查 | clear 仍遵守实际 Bash 权限 | 不先 activate，不修改原生配置或信任 |
| 状态真正缺席或重复解除 | 幂等成功 | absent、changed=false、boundary=null | 无新项目边界被创建 |
| 合法边界存在 | 删除固定状态项并确认缺席 | valid、changed=true、原 boundary | 原值准确，未删除原冻结目录 |
| 原冻结目录已失效 | 仍处理固定项目状态项 | 按状态读取结果执行 clear | 不要求恢复目录后才能解除 |
| 状态格式错误、符号链接、非普通项或读取错误 | 显式移除能按文件操作移除的状态项 | 严格读取失败后删除、确认缺席；corrupt、boundary=null | 不跟随链接删除目标，不把错误改报 absent 或伪造旧边界 |
| 状态项是目录或删除失败 | 报告失败 | 不改用递归删除 | 未扩大删除范围 |
| 加锁、受控清理或缺席确认失败 | 保留失败 | 同一事务工具及准确错误 | 不凭删除动作或退出文本宣称成功 |
| 非零退出、JSON 无效、字段矛盾或 path 不匹配 | 不接受成功结果 | 同一上下文用 read 确认当前状态 | 未把其他项目结果或无效字段当作解除证明 |
| 失败后 read 确认缺席 | 说明当前缺席，同时保留 clear 失败 | active=false、boundary=null、正确 path | 不把失败操作改判成功 |
| 失败后 read 发现合法边界 | 报告当前边界 | 使用合法 read 结果 | 不推断删除过程，不自动再次清除 |
| read 被拒绝、失败或结果无效 | 报告无法确认 | 不换根、不换工具、不回滚 | 不承诺状态未变 |
| 当前会话已有 Freeze 作用域 | 保留作用域，正常检查读缺席时不追加目录限制 | Claude 保留 Skill Hook；Codex 保留已有会话记录 | 不删除会话开启状态或注销 Hook |
| 当前会话未开启 Freeze | 保持未开启 | 不创建挂载或会话记录 | 仍按项目边界判断是否有实际清理 |
| Hook、会话记录或检查输入自身出错 | 仍按 Freeze 合同处理 | Unfreeze 只清理项目边界 | 不把解除边界说成修复了检查故障 |
| 同项目多会话或不同项目 | 同项目后续读取共享结果，其他项目不变 | 只 clear 当前项目文件 | 不以单会话范围误称项目文件为私有 |
| 用户再次 Freeze 或另一会话重新设置 | 后续检查读取新边界 | 沿既有 set、clear 锁与 Freeze 生命周期 | 不承诺永久解除，不自动删除后来的边界 |
| 正文结束、压缩、切换项目、新会话或真正会话结束 | 沿 Freeze 生命周期 | 无 Unfreeze 专属结束动作 | Careful 与会话状态不被本入口改写 |
| Claude 与 Codex 生成正文 | 分别描述实际保留的 Hook/会话范围 | 既有宿主改写与路径处理 | 两端解除都只使用 clear，工具名称与宿主一致 |
| 公共替换原文缺失、重复或宿主说明不符 | 按公共合同报错 | 既有唯一原文检查 | 不发布错误挂载或解除说明 |

## Alignment

参考根为 `/media/wjq/WUS4BB076D7P3E3/Documents/Git/gstack`。参考 Unfreeze 模板与生成正文完整对应“定位状态 → 有则删除、无则空操作 → 告知结果 → 保留会话 Hook”；ParaX 保持相同顺序，沿已定项目目录和两宿主合同接线。

| Structure or Step | Reference | ParaX | Basis |
|---|---|---|---|
| frontmatter 身份与版本 | name、version、description | name、metadata.version、description | 自有动态构建 |
| 调用提示 | triggers 和 description；生成正文 When to invoke | when_to_use、description 和正文调用说明 | 相同调用意图，自有文档结构 |
| 工具 | Bash、Read | Bash、Read，名称沿宿主处理 | 相同工具职责 |
| sensitive | 源模板有，参考生成正文未保留 | 源模板不声明；实际权限由宿主管理，元数据沿既有投影 | 自有动态构建 |
| Hook 与前言 | Unfreeze 无 Hook 声明、无前言 | 同样无新增 Hook、无前言 | 解除不重新开启检查 |
| 占位和生成器 | 无直接占位 | 唯一直接占位 MAKE_AI_SPEAK_LIKE_A_HUMAN | 自有动态构建 |
| 产品统计，模板 :23–26 | mkdir、echo 写 skill-usage | 产出为解除状态和真实结果 | 去掉参考产品自身业务 |
| 状态定位，模板 :31–32；bin/gstack-paths:27–40 | 共享路径工具和 freeze-dir.txt | 既有项目 slug、固定根和 freezeStatePath | 已定项目目录合同 |
| 存在分支，模板 :33–36 | 读取原值、删除、报告 | TS clear，区分 valid/corrupt，删除并确认缺席 | 同一状态解除用 TS 严格实现 |
| 缺席分支，模板 :37–39 | 报告原本未设置 | absent、changed=false、boundary=null | 同一幂等分支 |
| 结果与后续，模板 :42–44；生成正文 :46–48 | 告知结果，保留会话 Hook，再次 Freeze 可重设 | 保留 Claude 原生作用域或 Codex 既有会话记录，沿共享项目边界消费 | 相同生命周期；Codex 为已要求的宿主适配 |
| 状态命令 | gstack-paths、文件存在判断、cat、rm、echo | parax-freeze.ts clear；失败确认沿已有 read | TS 固定同一读取、删除和报告职责 |

差异沿既定六类：去掉人物角色视角、参考自身产品业务、用户不要的功能、同一机制用 TS 严格实现、用户要求的业务和自有动态构建。代码或散文的承载形式不改变解除业务及执行顺序。

## Build and Runtime Wiring

`skills/unfreeze/SKILL.md.tmpl` 是正文源。无 preamble-tier 或 PREAMBLE 占位，直接引用现有 MAKE_AI_SPEAK_LIKE_A_HUMAN。该直接占位的现有消费者为 bdd、careful、checklists、context-restore、context-save、freeze、tdd、unfreeze，带前言入口通过公共前言消费。

Claude 构建沿模板展开、调用名称改写和 frontmatter 整理；Codex 沿 Host Documents 的现有顺序进行安全说明、路径、调用名、frontmatter 和元数据处理。两宿主产物与安装路径由 Skill Build、Host Documents 持有。Codex 安全正文由既有 rewriteCodexSafetySkill 的 Unfreeze 分支承接，必须描述实际保留的原生注册及会话范围，不混入 Claude 专属挂载说明或 Freeze 的开启步骤。

运行链为“Unfreeze 正文 → bin/parax-freeze.ts clear → clearFreezeBoundary → 既有事务及严格状态读取 → 真实 JSON 结果”；后续检查沿 Freeze 合同消费项目边界缺席。原生 Hook 注册、启用事实与 SessionEnd 由 Freeze 及宿主处理，本入口仅消费和删除项目边界。

公共动态构建沿其独立合同，不因本入口改变公共机制。宿主说明应准确反映本合同；需要同步固定正文时，按既有公共修改边界处理，不保留错误说明来迁就旧匹配原文。

## Verification

参考 `gstack/test/skill-coverage-floor.test.ts:59–119` 的文件读取与结构检查，核对元数据、生成标记、正文和占位展开；`gstack/test/hook-scripts.test.ts:755–769` 通过隔离状态目录检查“边界缺席时 Hook 不追加限制”。状态命令与 Hook 的定向验证沿 Freeze 合同的临时目录、真实进程结果及 JSON 检查方法。

覆盖 Branches 的全部结果，特别是未开启会话但项目边界存在、重复解除、合法/坏状态/真缺席、权限与删除失败、错误 JSON 和项目路径、失败后的实际状态、会话记录保留、跨会话共享、其他项目隔离以及随后重设。只检查解除直接接口，不实际执行越界编辑或破坏性命令。

夹具隔离 HOME 和 TMPDIR，覆盖根仅在对应夹具内设置；不让并行夹具共享真实用户状态。正文、流程图、分支表、宿主生成说明及状态读写逐项对应；测试专用的孤儿判断、替换后无生产调用的代码和旧散文按实施范围核对。合同静态审查与产品运行验证分开报告；没有运行的单测、Browser 或付费 E2E 不能记为通过，后者沿单独授权。
