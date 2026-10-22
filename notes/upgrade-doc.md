# Upgrade Contract

## Purpose

`upgrade` 更新已安装的 ParaX，保留 Setup 记录的 npm global、npx 或 Git 来源，并说明实际升级结果。它可独立运行，也可被其他 Skill 的升级提示调用；不依赖 Plan、CASE、设计、工程评审或 QA 已完成。

本入口操作 ParaX 自身的受管安装和升级状态。当前业务项目不是升级对象；只有它本身就是已记录的 ParaX Git 来源时，才按该来源的规则处理。业务产物保持原状，恢复原任务也不代表其上游流程或验收已完成。

## Contract Relations

| Contract | Responsibility |
|---|---|
| [Skill Build](scripts/gen-skill-docs.md) | Upgrade 使用一级前言，展开既有 PREAMBLE，生成两宿主入口 |
| [Host Documents](scripts/host-docs.md) | 运行时根、Skill 路径、名称与工具适配 |
| [Preamble](scripts/resolvers/gen-preamble.md) | 一级公共前言的固定内容与顺序 |
| [Preamble Bash](scripts/resolvers/preamble/gen-preamble-bash.md) | 调用既有检查器，原样打印升级行 |
| [Upgrade Check](scripts/resolvers/preamble/gen-upgrade-check.md) | 刚升级通知、有新版本时转入 Inline upgrade flow，以及返回原任务 |

安装边界沿 `README.md:210`、`:289–291`：Git 来源只接受干净工作树和已核实的快进，npm global 与 npx 保持原模式。`setup.ts:2018–2024` 的既有 `--repair --quiet` 更新已受管宿主，不重新询问安装方案。

## Entry and State

| Entry | Handling |
|---|---|
| 用户直接要求升级 ParaX | 强制检查一次，然后由生产升级器核实记录来源并完成本次升级；不重复询问“是否升级” |
| 其他 Skill 的 UPGRADE_AVAILABLE | 进入 Inline upgrade flow，读取自动升级偏好或给出四个选项 |
| JUST_UPGRADED | 告知已完成的版本变化，不把通知当成新升级请求 |
| spawned / headless 的自动提示 | 按公共合同静默跳过，不进行自动升级 |
| 用户仅要求查看、或环境禁止安装写入 | 说明可读到的状态和限制，不把查看请求升级成安装授权 |

直接调用与内联调用使用同一执行链。公共前言只运行一次；从前言读取本文件时，直接进入被引用的章节，不递归启动前言。若原始请求就是升级 ParaX，Inline upgrade flow 按直接调用分支处理；该调用已经取得结果后，正文复用结果，不再检查、提问或安装一次。

全局升级状态位于 `$STATE=${PARAX_STATE_ROOT:-$HOME/.parax}`。它是 ParaX 安装状态，不是项目 Plan 产物。升级器通过合法 `.parax-owned.json` 找到受管 Runtime；来源、宿主、包身份和版本须相互一致。缺失安装、坏标记、来源冲突、版本冲突或读写失败都报告实际原因，不猜另一个安装目录。

## Flow

```text
进入 Upgrade → 区分原始调用；公共前言与本次处理只执行一次
  ├─ 已有本次处理结果 → 复用结果，不重跑
  ├─ 仅查看或禁止安装写入 → 说明状态与限制，结束
  ├─ 子会话/无人值守的自动提示 → 静默跳过，返回原任务
  ├─ 直接升级 → --force 检查一次，跳过四选一
  │    ├─ JUST_UPGRADED → 通知；仍按本次明确请求核实来源
  │    ├─ UPGRADE_AVAILABLE → 作为发布提示，不代替来源核验
  │    └─ 静默或检查失败 → 最新状态未确认；不据此宣布已最新
  │    → 生产升级器核实记录来源
  └─ 其他 Skill 内联提示
       ├─ 只有 JUST_UPGRADED → 通知并返回
       ├─ 没有 UPGRADE_AVAILABLE → 返回，不发起安装
       └─ 有 UPGRADE_AVAILABLE（可同时有 JUST_UPGRADED）
            → 先通知已升级事实，再处理真正的新版本提示
            ├─ 已启用自动升级 → 告知并进入生产升级器
            └─ 未启用 → 四选一；未答、取消或无法交互则不安装
                 ├─ 现在升级 → 生产升级器
                 ├─ 一直自动升级 → 保存 auto_upgrade=true → 生产升级器
                 │    └─ 保存失败 → 报告未保存，停止本次升级
                 ├─ 暂不 → --snooze 精确新版本 → 说明真实暂缓时长并返回
                 │    └─ 保存失败 → 报告未保存，返回
                 └─ 不再询问 → 保存 update_check=false → 说明重新开启方法并返回
                      └─ 保存失败 → 报告未保存，返回

生产升级器 → 受管宿主与来源一致性 → 从实际 Runtime 记录旧版本
  ├─ 安装、身份、来源或版本无效 → 失败收尾
  └─ 按记录来源核实目标
       ├─ npm global / npx → 查询同一包的身份与版本
       └─ Git → 检查源目录、干净工作树、upstream，fetch 并读取目标包
            ├─ 不干净、无 upstream、身份不符或不能快进 → 失败收尾
            └─ 源码已到目标但 Runtime 较旧 → 仍需 Repair
       ├─ 目标读取失败或版本无效 → 失败收尾
       ├─ 目标不高于 Runtime → 不降级、不重装，报告记录来源当前状态并返回
       └─ 目标更高 → 备份所有受管 Runtime
            ├─ 备份失败 → 不开始更新，失败收尾
            └─ 固定已核实目标 → 按原模式更新 → setup --repair --quiet
                 → 核实每个 Runtime 的身份、版本和来源
                 ├─ 更新、Repair 或核实失败 → 尝试恢复 Runtime
                 │    ├─ 恢复成功 → 说明仅 Runtime 已恢复，失败收尾
                 │    └─ 恢复失败 → 列出失败与保留备份，失败收尾
                 └─ 安装核实成功 → 检查当前项目旧浏览器进程
                      ├─ 无已登记进程或已是新版本 → 无停止操作
                      ├─ 旧版本且空闲、未在停止、身份可确认 → 普通 stop → 确认停止
                      ├─ staleRecovered → 登记已失效，警告；不承诺普通 stop 或下次切换
                      └─ 忙碌、正在停止、无响应、状态不明或 stop 失败 → 警告，不强杀
                           └─ 仍有有效登记的忙碌进程 → 提示工作结束后普通 stop
                      → 写升级通知标记，清检查缓存与暂缓
                           ├─ 状态更新失败 → 报告安装已升级但通知状态未完成，非零结束
                           └─ 成功 → 清理本次备份 → PARAX_UPGRADE_OK
                                └─ 备份清理失败 → 保留残留并警告，不回滚已验证的新 Runtime
                           → 从新 Runtime 读取 CHANGELOG
                                ├─ 有版本区间内容 → 概括真实用户可见变化
                                ├─ 文件缺席 → 只报版本
                                └─ 读取失败或区间缺失 → 说明无法提供该区间摘要
                           → 内联返回原任务；独立调用结束

失败收尾 → 保留真实错误与必要备份，不输出升级成功，不展示成功摘要
  ├─ 内联 → 说明自动/手动升级未完成；原任务按实际可用 Runtime 继续
  └─ 独立 → 说明失败与下一步，结束
原任务所需 Runtime 不可用 → 明确该限制，不假装可以继续

检查器（两种入口共用）
  ├─ 默认且 update_check=false → 静默返回
  ├─ --force → 绕过关闭、缓存与暂缓；清理失败说明但不复用残留状态
  └─ 允许检查 → 消费合法通知标记，再核实发布
       ├─ 默认且缓存有效、匹配本地版本、未过期 → 使用缓存状态
       └─ 强制或缓存坏、过期、版本不符、时间无效 → 重新查询
            ├─ 失败、身份不符或版本非法 → 无新版本提示，不记成 UP_TO_DATE
            ├─ 远端不更高 → 无新版本提示，不降级
            └─ 远端更高 → 记录真实发布结果
                 └─ 缓存写失败 → 说明未缓存，保留本次真实查询结果
       有新版本结果 → 默认检查再判断该版本的暂缓
         ├─ 仍在暂缓 → 静默返回
         └─ 无暂缓、已过期、新版本或强制检查 → UPGRADE_AVAILABLE
```

## Checks and Preferences

### Version Notifications

既有 `bin/parax-upgrade-check.ts` 的默认调用检查 npm 发布信息；包 description 与本地身份匹配、版本合法且更高时，才打印 `UPGRADE_AVAILABLE <old> <new>`。此行说明 npm 发布有新版本，不证明记录的 Git upstream 已有同一版本。实际升级始终按安装来源重新核验；Git 来源没有更高可用版本时，明确区分发布提示和该来源的实际状态。

默认调用受 `update_check=false`、缓存和暂缓约束。`--force` 是用户明确升级时的检查：绕过这三者，清理既有缓存和暂缓；清理失败须说明，仍不能读取残留状态当成这次的新鲜检查。强制检查不修改持久 `update_check` 偏好。

`JUST_UPGRADED <old> <current>` 来自消费合法通知标记。消费后清除该标记与暂缓，再继续检查发布；所以同一次输出可含两行，须分别处理。没有输出可能是无新版本、关闭、暂缓、身份不符或网络失败，不能单凭静默断言已最新。独立调用仍让已有升级器核实记录来源；内联无新版本行则不安装。

沿用现有状态结构和严格 TS 读写：

| File | Shape and Use |
|---|---|
| last-update-check | 规范单行 JSON 加 LF；token、local、ts，只有 UPGRADE_AVAILABLE 含 remote；ts 为毫秒 |
| just-upgraded-from | 合法旧版本加 LF；一次性通知，由成功升级生产，由检查器消费 |
| update-snoozed | `<version> <level> <epoch-seconds>` 加 LF；level 为 1、2、3 |

缓存 token 为 `UP_TO_DATE`、`UPGRADE_AVAILABLE`、`CHECK_FAILED`、`IDENTITY_MISMATCH`；有效期依次为 60、720、10、60 分钟。只复用本地版本匹配、时间有效且未过期的合法缓存；坏缓存重新检查，缓存写失败只说明未缓存，仍按已取得的真实查询结果处理；写入成功本身不代表远端核验成功。网络查询有既有超时上限，失败状态不能转换成 `UP_TO_DATE`。版本沿包的规范三段数字格式，比较数值而非字符串，不发出降级提示。

### Inline Choice

自动升级读取现有 `auto_upgrade`；用户设置的 `PARAX_AUTO_UPGRADE=1` 可对当前进程启用相同选择。默认关闭。自动升级只省去四选一，不能省略身份、来源、备份、Repair 和结果验证，也不能绕过工具权限。失败后不自动重试，提示用户以后显式调用。

四个选项保持“现在升级、以后一直自动升级、暂不、不再询问”。提问使用宿主工具；工具不可用但可以交互时，用同样选项等待明确回答。无回答、取消或无法交互时不安装、不保存偏好，返回原任务或报告等待选择。

“以后一直自动升级”先通过 `parax-config.ts set auto_upgrade true` 保存，成功才宣称偏好生效并继续。“不再询问”保存 `update_check false`，只关闭自动检查；用户主动升级仍可用，重新开启使用 `set update_check true`。写入失败报告真实结果，不声称已保存。

“暂不”使用 `parax-upgrade-check.ts --snooze <new>`，新版本来自本次有效提示，不由模型编造。消费 `SNOOZED <version> <level> <duration-seconds>`：同一版本依次暂缓 24 小时、48 小时、一周，后续保持一周；新版本从第一级开始。保存须成功，才告知确切时长。状态修改复用现有锁和原子写入，不用模板另写同一文件。

## Installation and Repair

### Resolve the Owned Installation

调用既有 `bun "${PARAX_ROOT}/bin/parax-upgrade.ts"`。生产入口先读取 Setup 的受管标记与实际包信息，再记录旧版本；提示行里的旧版本不代替实际安装版本。

正式来源为 `{method:"git", source:<absolute-path>}` 或 `{method:"npm", mode:"global"|"npx"}`。`package` 只属于 Setup 输入兼容，由既有 writer 归一为 npm global；不作为缺失 ownership 的兜底。所有受管宿主必须同来源、同包身份、同版本；不擅自把冲突宿主迁移到第一份来源，也不覆盖没有所有权依据的目录。

普通 npm/Git 命令可使用用户已配置的认证环境；认证失败就报告，不读取或复制凭证，不代为登录、换密钥或调整仓库信任。

### Update the Verified Target

| Source | Execution | Verification |
|---|---|---|
| npm global | 查询本地包名对应的 description 与最新版本；安装已核实的具体版本；从 `npm root --global` 的该包执行 `setup.ts --repair --quiet` | 包身份相同，安装及 Repair 均成功，每个受管 Runtime 等于目标版本，来源仍是 npm global |
| npx | 同样核实包身份和版本；使用 `npx --yes --package=<name>@<verified-version> parax setup --repair --quiet` | 新包只更新持久 Runtime，来源仍是 npx；不改成全局安装 |
| Git | 从记录的绝对 source 读取包身份与真实 upstream；`fetch --no-tags` 后核实目标提交和包；可快进时推进到该提交，再执行该源的 `setup --repair --quiet` | 工作树干净，来源身份相同，目标版本更高，快进关系成立，全部 Runtime 等于目标版本且保留 source |

npm 两条路径通过既有 `PARAX_INSTALL_METHOD=npm` 与准确 `PARAX_INSTALL_MODE` 向 Repair 传递来源。升级命令固定已检查的版本，避免查询后又用浮动 latest 安装另一版。Git 以 fetch 得到的准确提交作为目标，不擅自改 upstream、stash、reset 或丢弃本地工作。

目标不高于已安装 Runtime 时不降级、不重装。Git 源码已经到目标提交但 Runtime 仍旧时，依然执行所需 Repair；源码 HEAD 相同不等于 Runtime 已升级。所有已受管宿主更新并通过身份、版本、来源复核后，才能确认安装完成；仅子命令退出零不够。

### Backup and Failure

修改前为全部受管 Runtime 建立本次唯一备份，使用既有同父目录备份方式。任一备份失败都不开始更新。更新、Repair 或最终安装核验失败时，尝试恢复这些 Runtime；只有真实恢复成功才能说“旧 Runtime 已恢复”。恢复失败列明受影响位置并保留仍可用的备份。

回滚承诺只覆盖备份的 Runtime，不保证已变更的 npm 全局包、npx 缓存、Git 源提交或宿主注册也被还原。错误报告区分这些状态；不会以“已恢复 Runtime”代替整台机器恢复。后续操作根据实际可用状态决定，不自动重新安装。

安装已验证完成后的通知状态写入和备份清理，与安装失败的回滚分开。不能因为清理某份备份失败，再从已经删掉的备份回滚其他 Runtime。通知写入失败报告实际新版本与未完成状态，非零结束，不输出 PARAX_UPGRADE_OK 或成功摘要；备份清理失败则保留残留、说明路径，不撤销已核实升级。

## Completion

### Retire the Old Browser Process

在安装核验成功后、升级通知状态写入前，检查当前项目已有浏览器进程。保持原调用的项目目录和 slug，从已验证的新 Runtime 调用既有 `parax-browser.ts status`，消费公开的 running、runtimeVersion、active、stopping、staleRecovered 字段；不直接读取或输出控制令牌。

`running:false` 且没有 `staleRecovered` 时，表示没有可用的已登记进程；版本已相同也无需停止。`staleRecovered:true` 表示旧状态已被客户端清理，可能来自已退出进程、身份不符或健康检查失败，不能只据它断言进程已退出；此时按状态不明警告，不再发停止命令。以上分支都不新建浏览器。旧版本进程身份可确认，且 `running:true`、`active:false`、`stopping:false` 时调用普通 `parax-browser.ts stop`，只有成功返回且确认停止才报告已停。忙碌、正在停止、无响应、状态错误或停止失败均保留进程并警告；不得在升级中使用 force 或 restart 强杀。只有仍有有效登记的忙碌进程，才提示工作结束后使用普通 stop；确认旧进程停止后，下次浏览器命令才启动新版本。`staleRecovered` 分支明确说明登记已失效，现有接口无法确认或停止原进程，不承诺普通 stop 或下次浏览器命令能完成切换。

此项只处理当前项目，不遍历其他项目杀进程。浏览器检查或停止的警告不否定已经验证的 Runtime 安装，也不承诺忙碌的旧进程已经切换到新代码。接口依据为 `lib/browser-daemon-client.ts:114–145`、`:372–420` 与 `bin/parax-browser.ts:593–604`、`:639–654`；读取状态和停止均复用既有身份检查。

### Publish the Outcome

安装通过且浏览器处理已得到结果后，生产升级器在既有状态锁内写 `just-upgraded-from`，清除 `last-update-check` 与 `update-snoozed`。Skill 不重复写入。成功才返回 `PARAX_UPGRADE_OK <source> <old> <new>`；source 沿用 `npm:global`、`npm:npx`、`git`。无需更新则返回 `PARAX_ALREADY_CURRENT <local> <remote>`，仅表示记录来源当前没有更高可安装版本。

非交互工具调用消费退出码与这些正式结果，不能把输出中偶然出现的 success 字样当成功。交互终端可使用现有本地化展示，但必须保留相同结果含义。输出缺失、冲突或执行失败都说明实际状态，不编造新版本。

成功后读取新 Runtime 的 `CHANGELOG.md`，只概括 `(old, new]` 中真实存在的版本变化，优先给出按主题归类的 5–7 项用户可见变化；材料不足不凑数，不把内部重构硬写成用户收益。文件缺席只报版本，读取失败或区间缺失就说明无法提供该区间摘要。版本和升级来源取本次真实结果，不沿用过期提示或旧包的 CHANGELOG。

内联处理完成后返回原任务；暂缓、关闭提示和检查失败也不能把原任务当成已完成。升级失败时报告错误，只有原任务所需 Runtime 仍可用才继续。独立调用到结果说明为止，不顺带执行其他业务 Skill。

## Branches

| Scenario | Action | Execution | Verification |
|---|---|---|---|
| 无 Plan 或上游仅部分完成 | 独立升级安装 | 本入口既有运行链 | 不制造 Plan 或评审结果 |
| 同一调用由前言进入后又回到正文 | 复用本次结果 | 区分原始直接请求与内联通知 | 前言、问题和安装均不重复 |
| 仅查看或安装写入不允许 | 报告限制 | 只使用可读状态 | 不把查看当授权 |
| spawned / headless 自动提示 | 静默跳过 | 公共 Upgrade Check | 不安装、不询问 |
| 用户直接升级 | 强制检查后核实来源并执行 | --force，再生产升级器 | 不重复四选一，不被持久关闭或暂缓压住 |
| JUST_UPGRADED 单独出现 | 通知已升级事实 | 消费合法一次性标记 | 内联返回；独立仍按明确请求核实来源 |
| 两种升级行同时出现 | 分别通知和处理 | 既有输出逐行消费 | 不丢掉真正的新版本提示，不盲目重装 |
| 检查无输出或远端失败 | 最新状态未确认 | 内联返回；独立走来源核实 | 不把静默或失败当最新 |
| 缓存坏、过期、本地版本不符或时间无效 | 重新检查 | 既有严格缓存解析 | 不使用不适用缓存 |
| 缓存写入失败 | 说明未缓存，按真实查询结果处理 | 既有缓存 writer | 不将缓存写入结果当远端核验结论 |
| --force 清理失败 | 说明清理失败，仍绕过缓存与暂缓 | 强制检查分支 | 不回用残留缓存，不修改持久偏好 |
| 远端身份不符、版本非法或不更高 | 不发新版本提示 | 现有包身份核验与数值版本比较 | 错误不缓存成 UP_TO_DATE，不降级 |
| 自动升级已启用 | 告知后进入升级器 | 当前进程环境或持久配置 | 只省问题，保留所有核验与权限 |
| 四选一未答、取消或无法交互 | 不安装、不保存 | 宿主提问或同义消息等待 | 不代选、不重复发问 |
| 选择现在升级 | 执行一次 | 生产升级器 | 无自动重试 |
| 选择一直自动升级 | 先保存，再执行 | config set auto_upgrade true | 保存失败停止，不谎称生效 |
| 选择暂不 | 保存本版本暂缓 | --snooze，读取 SNOOZED | 同版本 24h/48h/7d，新版本重置；失败不宣称已保存 |
| 选择不再询问 | 关闭自动检查并返回 | config set update_check false | 失败照实报；直接调用仍可用 |
| 安装缺失、标记无效、多宿主来源或版本冲突 | 停止升级 | ownership 与实际包核验 | 不猜来源、不覆盖非受管目录 |
| npm global / npx | 保留原模式更新 | 固定已核实包版本，再 Repair | 全部 Runtime 版本、身份和来源符合目标 |
| Git 源干净且目标可快进 | 按真实 upstream 更新 | fetch、精确目标提交、Repair | 不改分支配置或丢弃工作 |
| Git 源不干净、无 upstream 或无法快进 | 报告并停止 | 既有非破坏性安装边界 | 不自动 stash/reset/clean |
| Git 源已最新但 Runtime 较旧 | 继续 Repair | 相同目标源码更新 Runtime | 不以 HEAD 相同误报 Runtime 当前 |
| 来源目标不高于 Runtime | 不重装、不降级 | PARAX_ALREADY_CURRENT | 区分该来源状态与 npm 发布提示 |
| 认证、目标读取或备份失败 | 停止 | 实际错误与必要材料 | 不改认证，不在备份不完整时更新 |
| 更新、Repair 或安装复核失败 | 恢复 Runtime 并报告 | 既有备份恢复 | 恢复成功与失败分开，不承诺其他位置已回滚 |
| 新安装通过，无已登记浏览器或同版 | 无停止动作 | status | 不启动浏览器 |
| status 返回 staleRecovered | 说明登记已失效，不再停止 | 既有公开字段 | 不断言进程已退出，不承诺普通 stop 或下次命令完成切换 |
| 旧浏览器空闲、未在停止且身份可确认 | 普通停止 | status → stop | 真正停止才报告成功 |
| 浏览器忙碌、正在停止、无响应或操作失败 | 警告并保留 | 现有状态和普通停止结果 | 不强杀；只有有效登记的忙碌进程才建议稍后普通 stop |
| 通知标记或缓存清理失败 | 报告已安装与状态未完成，非零结束 | 既有状态 writer | 不发升级成功结果，不回滚已验证安装 |
| 安装和通知状态成功、备份清理失败 | 保留残留并警告 | 只清本次备份 | 不从缺失备份启动回滚 |
| 完整成功 | 报告实际来源和版本 | PARAX_UPGRADE_OK | 成功来自全部安装核验和通知状态完成 |
| CHANGELOG 有、缺席、读取失败或区间缺失 | 真实摘要或仅版本及说明 | 新 Runtime 的对应版本区间 | 不凑条目、不拿旧包文本当新变化 |
| 内联结束或升级失败 | 返回原任务或指出其运行阻塞 | 检查实际 Runtime 可用性 | 不把失败包装成恢复，也不把原任务当完成 |
| 独立结束 | 报告结果后结束 | 本次真实结果 | 不顺带运行项目业务或发布 |

## Alignment

参考根为 `/media/wjq/WUS4BB076D7P3E3/Documents/Git/gstack`。下面逐项配对参考完整入口和自有安装业务；TS 固定执行不改变同一流程的目的，公共动态构建沿已定合同。

| Structure or Step | Reference | ParaX Contract | Basis |
|---|---|---|---|
| frontmatter | name、version、description、voice-triggers、triggers、allowed-tools | name、metadata.version、description、when_to_use、宿主工具声明 | 自有动态构建 |
| 前言与占位 | 无 PREAMBLE；SETUP_COMMAND 三处，仅该入口使用 | 一级 PREAMBLE 一处；Setup 由现有升级器调用 | 自有动态构建；TS 实现同一安装步骤 |
| 工具 | Bash、Read、Write、AskUserQuestion | Bash、Read、AskUserQuestion；固定状态由 TS writer 写 | 同一读写机制的严格实现 |
| 内联选择，模板 :28–81 | 进程覆盖、自动升级、四选一与暂缓 | 同义选择、相同暂缓时长；实际保存成功才宣布 | 同一业务 |
| 安装检测与旧版本，:83–119 | global/local Git、vendored，读取实际安装版本 | Setup ownership、npm global/npx/Git；核验后读取实际 Runtime 版本 | 自有安装业务与同一身份核验的 TS 实现 |
| Git 更新，:125–165 | 优先快进；自动保存本地改动及有确认的 reset 后备路径 | 保留已文档化的干净工作树、快进限定；不满足则停止 | 自有安装业务，README 的非破坏性来源约束 |
| 副本更新与回滚，:167–224 | vendored 替换、附加副本同步、失败恢复 | 更新既有全部受管 Runtime 并保留来源；失败恢复其备份 | 自有 npm/Runtime 安装布局，同一更新与备份目的 |
| team mode 和历史版本迁移，:178–253 | 仓库副本收拢、该产品历次状态迁移 | 宿主更新与已有注册整理统一由 Setup Repair 完成 | 参考产品专有目录及历史数据；自有安装业务 |
| 旧浏览器进程，:255–297 | 更新后、写通知前检查旧进程；忙碌不杀 | 同一时机；复用 runtimeVersion、status、非强制 stop | 同一机制，用现有 TS 版本和身份接口实现 |
| 升级通知状态，:299–306 | 写旧版本标记，清缓存及暂缓 | 相同文件职责，既有锁和原子写入 | 同一机制的严格 TS 写入 |
| 变化摘要与继续，:308–326 | 新版本 CHANGELOG，5–7 项，继续原任务 | 同一时机和摘要目的，缺失和失败照实说明 | 同一业务 |
| 独立入口，:330–360 | force check 后直接执行，不重复四选一；无更新时核实副本 | force check 后由既有升级器核实实际来源；无需更新不重装 | 同一直接调用时机；自有多来源安装业务 |
| 检查器 | VERSION、远端版本、缓存、snooze、just-upgraded | 包身份与三段版本、同职责状态文件；通知与实际来源核验分开 | 自有 npm 发布业务及同机制严格解析 |
| 命令全表 | config get/set；echo/printf/cat/basename；git status/rev-list/checkout/fetch/pull/stash/reset/clone/rm；find/sort/head/awk/sed/grep；mktemp/mkdir/mv/cp/rm；setup；migration bash；kill -0/curl/browse stop | config get/set；upgrade-check 默认/--force/--snooze；upgrade；npm view/install/root；npx；git status/rev-parse/fetch/merge-base/show/merge；setup --repair --quiet；browser status/stop；TS 文件与版本操作 | 相同职责分别落到自有安装方式、现有接口和固定 TS 操作；参考产品专有处理按上列配对 |

## Build and Runtime Wiring

源模板为 `skills/upgrade/SKILL.md.tmpl`，直接占位只有 PREAMBLE；一级前言固定给 learn、upgrade。该公共占位的全部使用方、等级和入口登记按 Skill Build 与 Preamble 合同，Upgrade 不重定义公共名单或前言内容。

直接生产链为“公共启动脚本 → upgrade-check → 公共 Upgrade Check → 精确读取 Upgrade 的 Inline upgrade flow → 已授权选择 → upgrade → 来源更新与 Setup Repair → Runtime 核验 → 当前项目旧浏览器处理 → 状态发布 → 摘要 → 原任务”。直接调用从强制检查进入同一生产链，不补造 Plan 或报告。

两宿主使用相同状态文件、ownership 与升级器，由 Host Documents 决定路径和调用名。固定读写、版本比较、备份和结果由 TS 保证；模型只解释真实结果、取得需要的选择和概括实际发布说明。

## Verification

参考 `gstack/test/upgrade-template-pins.test.ts:13–36` 的顺序和成功分支静态验证，检查授权、来源核验、安装、Repair、旧进程处理、通知与摘要的顺序；采用自有已定 Git 边界，不把参考的破坏性后备分支照搬成额外要求。参考 `gstack/test/update-check-crash-sentinel.test.ts:24–50` 的失败/静默区分，以及 `gstack/test/skill-validation.test.ts:301–398` 的生成入口消费和受控 Shell 片段方法。

生产升级命令沿既有 `test/upgrade-modes.test.ts`、`test/upgrade-identity-run.test.ts`、`test/upgrade-install-repair.test.ts` 的受控来源与子进程方式验证；缓存、暂缓、强制检查和通知使用 `test/upgrade-check.test.ts`。覆盖 Branches 的真实分支，尤其独立不重复问、两行共存、npm 提示不冒充 Git 来源、源已新但 Runtime 仍旧、失败回滚范围和已验证升级后的收尾失败。

浏览器阶段使用既有 daemon/CLI 测试的受控状态与 HTTP 响应，核对无进程、同版、旧版空闲、忙碌、状态失败和 stop 失败，不用真实用户浏览器会话作为夹具。免费验证隔离 HOME、TMPDIR 和对应状态目录；不得更新真实安装或远端仓库。真实宿主执行与付费流程另行授权，同版免费与付费完整两轮通过才是实施完成，合同双声通过不替代产品验证。
