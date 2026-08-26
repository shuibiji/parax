# Code Style Audit

## Scope

- 目标：逐文件完整阅读并修正代码、脚本和测试的注释、格式、控制语句与确定的 import 警告
- 边界：不改变业务逻辑、场景、输出含义、产物合同或宿主行为
- 清单：162 个生产代码文件，共 36174 行
- TypeScript：154 个文件，共 36084 行
- JavaScript / MJS：2 个文件，共 45 行，其中 `assets/pretext/pretext.js` 是保留原始许可证的第三方压缩产物
- Shell：6 个文件，共 45 行
- 测试文件的继续清理按用户要求暂停；已完成的测试文件改动保留

## Rules

每轮先复核用户要求：自然中文注释、英文代码与固定输出、规范多行 JSDoc、参数注释、动态构建阶段与消费方说明、无分割线注释、控制语句必须使用大括号、固定产物结构保持英文、逐文件完整阅读后才登记完成。

## Progress

| File | Read | Findings | Changes | Verification |
|---|---|---|---|---|
| `lib/pretext-contract.ts` | complete | 缺少文件说明；导出常量缺少简短说明 | 已补中文文件说明和常量说明 | typecheck、lint 通过 |
| `hosts/claude/hooks/auq-error-fallback-hook` | complete | 三行英文说明应改成一句自然中文 | 已合并为一句中文说明 | `bash -n` 通过 |
| `hosts/claude/hooks/careful-hook` | complete | 三行英文说明应改成一句自然中文 | 已合并为一句中文说明 | `bash -n` 通过 |
| `hosts/claude/hooks/freeze-hook` | complete | 三行英文说明应改成一句自然中文 | 已合并为一句中文说明 | `bash -n` 通过 |
| `hosts/claude/hooks/question-log-hook` | complete | 三行英文说明应改成一句自然中文 | 已合并为一句中文说明 | `bash -n` 通过 |
| `hosts/claude/hooks/question-preference-hook` | complete | 三行英文说明应改成一句自然中文 | 已合并为一句中文说明 | `bash -n` 通过 |
| `setup` | complete | 缺少脚本作用说明 | 已补一句中文脚本说明 | `sh -n` 通过 |
| `eslint.config.mjs` | complete | 文件顶部三行说明过长且像配置过程说明 | 已改成一句中文 `@fileoverview` | lint 通过 |
| `scripts/resolvers/gen-plan-case-adversarial-review.ts` | complete | 缺少文件说明；动态构建函数未说明阶段、消费 Skill、参数和返回值 | 已补阶段、消费 Skill、参数和返回值说明 | 相关测试 44 pass |
| `scripts/resolvers/gen-implementation-parallelism-advisory.ts` | complete | 缺少文件说明；常量和动态构建函数未说明阶段、消费 Skill、参数和返回值 | 已补宿主常量及阶段、消费 Skill、参数和返回值说明 | 相关测试 44 pass |
| `scripts/resolvers/gen-plan-design-review.ts` | complete | 缺少文件说明；两个动态构建函数未说明阶段、消费 Skill、参数和返回值 | 已补计划设计评审阶段和直接及间接消费关系 | 相关测试 182 pass |
| `scripts/resolvers/preamble/gen-confusion-protocol.ts` | complete | 文件说明过长；函数未说明前言阶段、消费 Skills 和返回值 | 已压缩文件说明并补十八个消费 Skills 与返回值 | 相关测试 182 pass |
| `bin/parax-design-html.ts` | complete | 缺少文件说明和入口函数说明 | 已补中文文件说明和入口返回值说明 | typecheck、lint、相关测试通过 |
| `scripts/resolvers/preamble/gen-context-health.ts` | complete | 文件说明过长；函数未说明前言阶段、消费 Skills 和返回值 | 已压缩文件说明并补十八个消费 Skills 与返回值 | 相关测试 182 pass |
| `scripts/resolvers/preamble/gen-slug-setup.ts` | complete | 文件说明过长；函数未说明前言阶段、消费 Skills 和返回值 | 已压缩文件说明并补二十个消费 Skills 与返回值 | 相关测试 182 pass |
| `lib/browser-logs.ts` | complete | 缺少文件与函数说明；导出常量无说明；三处控制语句挤在一行 | 已补中文说明并展开全部控制语句 | `browser-logs` 测试及 typecheck、lint 通过 |
| `scripts/resolvers/gen-design-review-lite.ts` | complete | 缺少文件说明；动态构建函数未说明发布阶段、消费 Skill 和返回值 | 已补 ship 阶段和消费关系说明 | 相关测试 182 pass |
| `scripts/resolvers/preamble/gen-completeness.ts` | complete | 文件说明过长；函数未说明前言阶段、消费 Skills 和返回值 | 已压缩文件说明并补十八个消费 Skills 与返回值 | 相关测试 182 pass |
| `scripts/resolvers/preamble/gen-plan-mode.ts` | complete | 文件说明过长；函数未说明前言阶段、消费 Skills 和返回值；缩进不统一 | 已压缩说明并补二十个消费 Skills 与返回值并统一缩进 | 相关测试 182 pass |
| `test-setup.ts` | complete | 文件说明过长；浏览器选择和环境快照无简短说明；控制语句挤在一行 | 已补中文说明并展开控制语句 | typecheck、相关测试通过 |
| `assets/pretext/pretext.js` | complete | 第三方压缩产物包含原始 MIT 许可证和审核摘要 | 不修改生成产物或许可证内容 | Pretext 构建与内联测试通过 |
| `scripts/models.ts` | complete | 文件说明过长；单行 JSDoc；控制语句挤在一行；缩进与引号不统一 | 已补中文说明并统一函数、控制语句、缩进和引号 | typecheck、lint、模型测试通过 |
| `scripts/resolvers/gen-capture-learnings.ts` | complete | 文件说明过长且消费方已过期；函数缺少阶段、参数和返回值说明 | 已按真实模板登记十六个消费 Skills 并补完整函数说明 | 学习接线测试 20 pass |
| `scripts/resolvers/preamble/gen-upgrade-check.ts` | complete | 文件说明过长；参数说明放错在文件注释；消费方数量过期；缩进不统一 | 已登记二十个前言消费 Skills 并补函数参数和返回值 | 前言与升级测试通过 |
| `lib/browser-setup.ts` | complete | 缺少文件、接口和函数说明；三个控制语句挤在一行 | 已补中文说明并展开控制语句 | 浏览器设置测试通过 |
| `scripts/resolvers/gen-co-author-trailer.ts` | complete | 文件和函数注释写成修改历史 | 已改为发布阶段、ship 消费关系、参数和返回值说明 | Codex 生成测试通过 |
| `scripts/resolvers/gen-exit-plan-mode-gate.ts` | complete | 文件说明过长；函数缺少阶段、消费 Skills 和返回值 | 已登记四个消费 Skills 并补退出阶段说明 | Exit Plan Mode 测试通过 |
| `lib/pretext-artifact.ts` | complete | 缺少文件、常量和函数说明；四处控制语句挤在一行 | 已补中文说明、展开控制语句并命名资源校验结果 | Pretext 测试通过 |
| `scripts/completion-status.ts` | complete | 文件说明过长；固定输出中文；短变量名；控制语句挤在一行 | 已改为英文固定输出、可读变量和对齐列 | `bun run status` 输出正常 |
| `bin/parax-session-kind.ts` | complete | 文件说明过长；单行 JSDoc；函数参数和返回值不全 | 已补中文文件和函数说明 | 会话类型测试通过 |
| `scripts/resolvers/gen-preamble.ts` | complete | 文件说明过长；函数参数说明不全；import 和缩进不统一；消费方说明分散且部分过期 | 已登记二十个前言 Skills 与十八个第二层 Skills 并统一格式 | Skill 生成一致性与前言测试通过 |
| `test/helpers/completion-board.ts` | complete | 文件说明和历史注释过长；单行 JSDoc；固定名称与来源中文；控制语句挤在一行 | 已改为自然中文注释、英文固定数据、完整函数说明和规范控制语句 | 完成度看板测试 9 pass |
| `test/completion-board.test.ts` | complete | 测试名、断言消息和对象字段使用中文；注释包含历史记录；短变量名 | 已改为英文测试代码和消息、中文当前行为说明及可读变量 | 完成度看板测试 9 pass |
| `test/learnings-wiring.test.ts` | complete | 测试依赖已经过期的注释和九个消费方旧数字；测试名与断言消息中文；历史注释过长 | 已从真实产物核对十六个写端消费方并统一测试代码语言和函数说明 | 学习接线测试 20 pass |
| `scripts/resolvers/gen-plan-selection-policy.ts` | complete | 文件说明过长；常量与类型无简短说明；函数缺少阶段、消费 Skills、参数和返回值 | 已登记十一个真实消费 Skills 并补齐中文说明 | 相关测试 215 pass |
| `scripts/resolvers/preamble/gen-completion-status.ts` | complete | 文件说明过长；消费方数量过期；函数缺少阶段、参数和返回值 | 已登记二十个前言消费 Skills 并补齐函数说明 | 前言测试通过 |
| `hosts/index.ts` | complete | 文件和导出说明使用单行 JSDoc；宿主判断注释包含缺陷历史；短变量名 | 已改为当前行为说明、完整函数 JSDoc 和可读变量名 | 宿主测试通过 |
| `bin/parax.ts` | complete | 文件说明英文；嵌套条件表达式降低入口映射可读性 | 已补中文文件说明并改用显式命令入口表 | 生命周期帮助测试通过 |
| `hosts/claude.ts` | complete | 文件说明过长且夹杂英文；配置常量无简短说明 | 已压缩为中文文件说明并补配置说明 | 宿主测试通过 |
| `lib/registry-load.ts` | complete | 文件说明和注释写成缺陷历史；单行 JSDoc；函数返回值说明缺失；短变量名 | 已改为当前降级行为说明、规范 JSDoc 和可读变量名 | 登记表加载测试通过 |
| `scripts/resolvers/preamble/gen-explain-prompt.ts` | complete | 文件说明过长；参数说明放错在文件注释；消费方数量过期；缩进不统一 | 已登记二十个前言消费 Skills 并补参数返回值和统一缩进 | 前言测试通过 |
| `scripts/resolvers/preamble/gen-first-run-guidance.ts` | complete | 文件说明过长；消费方数量过期；函数缺少阶段和返回值说明 | 已登记二十个前言消费 Skills 并补完整函数说明 | 首次提示测试通过 |
| `bin/parax-pr-title-rewrite.ts` | complete | 文件说明包含用法和实现细节；三个单行 JSDoc；入口函数无说明 | 已压缩文件说明并补常量和函数说明 | 版本工具测试通过 |
| `scripts/resolvers/preamble/gen-context-recovery.ts` | complete | 文件说明过长；常量和两个函数无说明；动态构建函数未写消费 Skills | 已登记八个可恢复 Skills 并补参数返回值说明 | 上下文恢复测试通过 |
| `scripts/resolvers/gen-ship-subagent-protocol.ts` | complete | 缺少文件说明；宿主片段常量无说明；函数缺少阶段、消费 Skill、参数和返回值 | 已补 Ship 阶段、ship 消费分段及宿主片段说明 | typecheck、lint、定向测试通过 |
| `scripts/resolvers/gen-design-system-policy.ts` | complete | 缺少文件、类型和函数说明；模式条件过长；嵌套条件表达式降低可读性 | 已补六个消费 Skills 与参数返回值并展开模式分支 | 生成产物未变且定向测试通过 |
| `scripts/resolvers/gen-prior-learnings.ts` | complete | 文件说明过长且九个消费方数字过期；函数缺少阶段和返回值 | 已按真实模板登记十六个消费 Skills 并补函数说明 | 学习接线测试通过 |
| `scripts/question-registry.ts` | complete | 文件说明包含背景和缺陷历史；单行 JSDoc；类型与接口缺少说明；缩进和引号不统一 | 已改为当前行为说明和规范 JSDoc，并保留反向变异守卫使用的登记表锚点 | 提问登记表与钩子测试通过 |
| `scripts/resolvers/gen-review-suppressions.ts` | complete | 文件说明包含对比历史；函数缺少阶段、消费 Skills 和返回值 | 已保留生产守卫要求并补 review、ship 消费关系和 implement 排除原因 | 评审噪音测试通过 |
| `scripts/resolvers/preamble/gen-search-before-building.ts` | complete | 文件说明过长且十二个消费方数字过期；函数缺少阶段和返回值 | 已登记二十个前言消费 Skills 并补函数说明 | 前言测试通过 |
| `scripts/resolvers/preamble/gen-writing-style.ts` | complete | 文件说明过长且十个消费方数字过期；两个函数缺少规范说明 | 已登记十八个第二层前言消费 Skills 并补参数返回值说明 | 前言测试通过 |
| `scripts/resolvers/gen-codegraph-probe.ts` | complete | 文件说明过长；动态构建函数缺少阶段和返回值 | 已保留七个真实消费 Skills 并补完整函数说明 | Codegraph 合同测试通过 |
| `bin/parax-case-validate.ts` | complete | 文件使用单行 JSDoc；两个函数缺少说明 | 已补中文文件说明和规范函数 JSDoc | CASE 产物与视觉目标测试通过 |
| `scripts/resolvers/preamble/gen-model-overlay.ts` | complete | 文件说明过长且消费方数字过期；命名空间 import 可缩短；控制语句挤在一行；函数无规范说明 | 已改用 Node 命名导入、展开控制语句并登记二十个前言消费 Skills | 生成产物未变且前言测试通过 |
| `bin/parax-slug.ts` | complete | 文件说明包含用法和实现背景；常量使用单行 JSDoc；函数参数返回值不全；连续注释过长 | 已压缩文件说明并补全项目代号、目录、分支和入口函数说明 | slug 定向测试通过且固定字面量未变 |
| `bin/parax-first-task-detect.ts` | complete | 文件说明和契约描述过长；函数缺少参数说明；控制语句与 catch 注释挤在一行；部分中文生硬 | 已改为自然中文说明并展开控制语句和异常分支 | 首次任务检测测试通过且固定字面量未变 |
| `bin/parax-plan-locate.ts` | complete | 文件说明过长；接口字段使用单行 JSDoc；多个函数缺少参数返回值；控制语句挤在一行 | 已补计划分类、选择和命令参数函数说明并展开控制语句 | 计划定位与选择测试通过且固定字面量未变 |
| `bin/parax-codegraph.ts` | complete | 文件说明包含用法；接口常量和函数缺少规范说明；短变量名降低可读性 | 已补探测结果、退出码和各阶段函数说明并改用可读变量名 | Codegraph CLI 测试通过且固定字面量未变 |
| `bin/parax-checklist-stats.ts` | complete | 文件说明包含大段业务背景；常量使用单行 JSDoc；函数参数返回值不全；连续注释和短变量名较多 | 已压缩说明、补齐清单统计函数文档并改用可读变量名 | 清单统计测试通过且固定字面量未变 |
| `bin/parax-platform-detect.ts` | complete | 文件说明包含实现细节和用法；函数说明缺失；短变量名和行尾注释降低可读性 | 已补宿主版本、路径、安装状态和列对齐函数说明 | 平台探测测试通过且固定字面量未变 |
| `bin/parax-diff-scope.ts` | complete | 文件说明包含输出和用法；双空格缩进；多处控制语句无大括号；连续注释过长 | 已统一四空格缩进、展开全部控制语句并压缩当前行为说明 | 改动范围 CLI 测试通过且固定字面量未变 |
| `bin/parax-pretext-install.ts` | complete | 缺少文件说明；类型常量和全部函数无说明；多处控制语句挤在一行 | 已补包归属、包管理器、清单、检查、安装和入口函数说明并展开控制语句 | 定向测试和隔离检查冒烟通过且固定字面量未变 |
| `bin/parax-base-branch.ts` | complete | 文件说明包含完整探测流程和用法；函数使用单行 JSDoc；catch 注释挤在一行；短变量名较多 | 已补平台与基线探测函数说明并展开异常分支 | 基线分支测试通过且固定字面量未变 |
| `lib/image-metadata.ts` | complete | 缺少文件、类型、接口、常量和函数说明；多处 if、while、break、continue 挤在一行 | 已补三种图片格式解析说明并展开全部控制语句 | 图片元数据测试通过且固定字面量未变 |
| `lib/design-daemon-state.ts` | complete | 缺少文件、常量、接口和函数说明；多处控制语句与 catch 挤在一行 | 已补状态、进程身份和独占锁说明并展开全部控制语句 | 守护进程状态测试通过且固定字面量未变 |
| `lib/runtime-ownership.ts` | complete | 文件说明和单行 JSDoc 使用英文；导出类型和函数缺少说明；安装来源使用嵌套条件表达式 | 已改为自然中文说明并展开安装来源分支 | 安装来源测试通过且固定字面量未变 |
| `lib/browser-xvfb.ts` | complete | 缺少文件、接口和函数说明；多处 if、break、return 和 catch 挤在一行 | 已补 Xvfb 探测、进程身份和句柄说明并展开控制语句 | Xvfb 测试通过且固定字面量未变 |
| `lib/jsonl-store.ts` | complete | 文件说明和函数注释过长；多个函数参数返回值不全；短变量名和单行控制语句较多 | 已补 JSONL 解析、追加、覆盖和注入检查说明并使用可读变量名 | JSONL 测试通过且固定字面量未变 |
| `lib/bdd-case-shape.ts` | complete | 文件、接口和函数注释使用英文；多处控制语句无规范大括号；短变量名较多 | 已改为中文文档说明并展开围栏、场景和步骤解析分支 | BDD 结构测试通过且固定字面量未变 |
| `lib/option-key.ts` | complete | 文件说明包含大段设计历史；常量使用单行 JSDoc；函数参数返回值不全；短变量名较多 | 已压缩当前匹配规则说明并补全函数文档和可读变量名 | 选项键测试通过且固定字面量未变 |
| `lib/case-visual-target.ts` | complete | 缺少文件、接口、常量和全部函数说明；多处 continue、throw 和 return 挤在一行 | 已补视觉目标解析与批准记录对应关系说明并展开控制语句 | CASE 视觉目标测试通过且固定字面量未变 |
| `lib/file-transaction.ts` | complete | 缺少文件、常量、接口和辅助函数说明；导出函数使用单行 JSDoc | 已补目录锁回收、事务执行和原子替换说明 | 并发状态测试通过且固定字面量未变 |
| `scripts/eval-list.ts` | complete | 文件说明包含移植历史和用法；函数参数返回值不全；控制语句挤在一行；固定终端输出使用中文 | 已补列表读取排版说明并将固定终端结构改为英文 | 评测 CLI 测试通过且动态字段语义未变 |
| `scripts/eval-compare.ts` | complete | 文件说明包含移植历史和用法；函数使用单行或不完整 JSDoc；控制语句挤在一行 | 已补路径解析、记录选择和入口函数说明并展开控制语句 | 评测 CLI 测试通过且固定字面量未变 |
| `scripts/eval-summary.ts` | complete | 文件说明包含移植历史和用法；接口字段使用单行 JSDoc；控制语句挤在一行；固定终端输出使用中文 | 已补聚合与排版说明并将固定终端结构改为英文 | 评测 CLI 测试通过且动态用例名称保持输入语言 |
| `test/eval-cli.test.ts` | complete | 文件说明过长；测试名、断言消息和非必要测试数据使用中文；辅助函数说明不完整；控制语句挤在一行 | 已改为英文测试代码和消息、中文文档注释及规范辅助函数说明 | 评测 CLI 测试通过；该测试文件不在 ESLint 配置范围内 |
| `hosts/claude/hooks/auq-error-fallback-hook.ts` | complete | 缺少规范文件说明；命名空间 import 可缩短；接口和函数缺少说明；单引号、双空格和单行控制语句较多 | 已改用 Node 命名导入、四空格双引号、完整函数说明和规范控制语句 | AUQ 降级钩子测试通过；该 Hook 不在 ESLint 配置范围内 |
| `bin/parax-plan-artifact.ts` | complete | 文件使用单行 JSDoc；全部函数缺少说明；两处异常分支挤在一行 | 已补计划区段读取、校验、替换和入口函数说明并展开控制语句 | 计划产物 CLI 测试通过且固定字面量未变 |
| `hosts/claude/hooks/question-log-hook.ts` | complete | 缺少规范文件说明；命名空间 import 可缩短；接口和函数说明不全；单引号、双空格、连续历史注释和单行控制语句较多 | 已改用 Node 命名导入、四空格双引号、当前行为说明和规范控制语句 | 提问钩子测试通过；该 Hook 不在 ESLint 配置范围内 |
| `scripts/resolvers/gen-sections.ts` | complete | 文件说明过长；类型常量和辅助函数缺少说明；动态构建函数未完整登记阶段、消费 Skills、参数和返回值 | 已登记十一个真实消费 Skills 并补齐分段加载、指针和索引函数说明 | 分段解析测试通过且双宿主生成产物未变 |
| `scripts/resolvers/index.ts` | complete | 文件说明过长；接口字段和注册表条目使用单行 JSDoc；部分条目使用英文说明；前言解析函数说明不完整 | 已改为中文分组说明、简短行注释和完整前言消费关系 | resolver 矩阵测试通过且双宿主生成产物未变 |
| `hosts/claude/hooks/freeze-hook.ts` | complete | 文件说明包含用法；常量和函数说明不完整；边界展开重复；消息选择使用嵌套条件表达式 | 已补冻结边界函数说明、复用边界展开并展开消息分支 | Freeze Hook 测试通过；该 Hook 不在 ESLint 配置范围内 |
| `scripts/test-select.ts` | complete | 文件说明包含移植历史和用法；常量与入口函数说明不完整；固定终端输出使用中文；控制语句挤在一行 | 已补选择流程说明、展开控制语句并将固定终端合同改为英文 | 付费评测选择 CLI 测试通过 |
| `scripts/resolvers/gen-todos-policy.ts` | complete | 缺少文件、类型、常量和函数说明；动态构建函数未登记阶段、消费 Skills、参数和返回值 | 已登记十个真实消费 Skills、五种模式和格式参考生成关系 | 待办规则测试通过且双宿主生成产物未变 |
| `scripts/host-config.ts` | complete | 文件说明包含架构图和历史背景；接口字段使用单行 JSDoc 与分割线注释；函数参数返回值不全；短变量名较多 | 已改为自然中文行注释、规范函数说明和可读变量名 | 宿主配置测试通过且固定字面量未变 |
| `scripts/build-pretext.ts` | complete | 缺少文件、接口和函数说明；元数据条件过长；入口逻辑没有函数说明 | 已补 design-html 消费关系、资源校验函数和入口函数说明 | Pretext 构建测试通过且生成资源未变 |
| `test/test-select-cli.test.ts` | complete | 文件说明过长；测试名和断言消息使用中文；辅助函数说明不完整 | 已改为英文测试代码和消息、中文文档注释及规范辅助函数说明 | 付费评测选择 CLI 测试通过；该测试文件不在 ESLint 配置范围内 |
| `bin/parax-question-log.ts` | complete | 文件说明包含实现流程和用法；单行 JSDoc；命名空间导入留空格；双空格缩进和短变量名较多 | 已补日志校验、项目定位、去重和入口函数说明并统一命名导入与四空格缩进 | 提问日志与并发测试通过且固定字面量未变 |
| `scripts/host-docs.ts` | complete | 文件说明包含构建背景；函数使用单行或不完整 JSDoc；短变量名和历史性注释降低可读性 | 已补 frontmatter、Hook 提示、Codex 元数据和路径改写函数说明并使用可读变量名 | 宿主文档测试通过且双宿主生成产物未变 |
| `scripts/resolvers/gen-counter-evidence.ts` | complete | 文件说明包含大段业务推理；动态构建函数未按规范登记阶段、消费 Skills、参数和返回值；连续注释过长 | 已登记五个真实消费 Skills 并补齐反证规则和辅助构建函数说明 | 计划与 resolver 合同测试通过且双宿主生成产物未变 |
| `bin/parax-todos.ts` | complete | 缺少文件、类型和全部函数说明；长类型与参数列表降低可读性 | 已补参数解析、仓库边界、JSON 输入和子命令分派说明并统一排版 | 待办 CLI 与工作流测试通过且固定字面量未变 |
| `lib/design-board.ts` | complete | 缺少文件、接口和全部函数说明；多个控制语句挤在一行 | 已补反馈字段校验与设计评审页面生成说明并展开控制语句 | 设计评审页面测试通过且固定字面量未变 |
| `lib/browser-content-security.ts` | complete | 缺少文件、类型、常量和全部函数说明；多个 if、continue 和 return 挤在一行 | 已补会话标记、隐藏内容、包裹边界和过滤器说明并展开控制语句 | 浏览器内容安全合同测试通过且固定字面量未变 |
| `lib/design-system-artifact.ts` | complete | 缺少文件、类型、常量和全部函数说明；大量控制语句挤在一行 | 已补 Markdown 结构、来源对照、摘要和批准写入说明并展开控制语句 | 设计系统产物测试通过且固定字面量未变 |
| `lib/browser-daemon.ts` | complete | 缺少文件、接口和全部函数说明；多个控制语句与空 catch 挤在一行 | 已补请求解析、运行时、服务启动和停止清理说明并展开控制语句 | 浏览器守护进程测试通过且固定字面量未变 |
| `scripts/check-repo-clean.ts` | complete | 文件说明记录缺陷历史；单行 JSDoc；控制语句挤在一行；固定终端输出使用中文 | 已改为当前污染检查说明、规范函数文档和英文固定终端输出并展开控制语句 | 隔离定向测试后真实运行检查通过 |
| `scripts/resolvers/gen-design-html-policy.ts` | complete | 缺少文件说明；动态构建函数未说明阶段、消费 Skill 和返回值 | 已补 Design HTML 阶段、design-html 消费关系和返回值说明 | 设计原型消费测试通过且双宿主生成产物未变 |
| `scripts/resolvers/gen-base-branch-detect.ts` | complete | 文件说明包含完整探测背景；两个常量使用长段 JSDoc；动态构建函数缺少阶段、消费 Skills、参数和返回值 | 已补差异检查前置阶段、五个真实消费 Skills 和两个宿主规则说明 | resolver 合同测试通过且双宿主生成产物未变 |
| `scripts/resolvers/gen-plan-question-format.ts` | complete | 文件说明包含大段需求推理；动态构建函数缺少阶段、消费 Skill 和返回值 | 已补 Plan 需求澄清阶段、plan 消费关系和返回值说明 | 计划问题合同测试通过且双宿主生成产物未变 |
| `scripts/resolvers/preamble/gen-voice-directive.ts` | complete | 文件说明过长且十二个消费方数字过期；动态构建函数的层级与消费 Skills 说明不完整 | 已按真实模板登记二十个前言消费 Skills 及两个层级并补参数返回值 | 前言与双声测试通过且双宿主生成产物未变 |
| `hosts/codex.ts` | complete | 文件说明包含宿主实现细节；配置常量缺少简短说明；连续多行注释混入裁剪背景 | 已压缩为当前宿主配置说明并简化生成、resolver 和运行时资源注释 | 宿主测试通过且双宿主生成产物未变；该配置文件不在 ESLint 范围内 |
| `scripts/resolvers/gen-anti-shortcut.ts` | complete | 文件说明和三个常量注释包含大段业务推理；动态构建函数缺少阶段、消费 Skills、参数和返回值 | 已登记四个真实消费 Skills 并补评审与实现阶段说明 | resolver 合同测试通过且双宿主生成产物未变 |
| `scripts/resolvers/gen-review-scope-drift.ts` | complete | 文件说明包含完整流程和内部标记解释；动态构建函数缺少阶段、消费 Skills 和返回值 | 已补 Review 与 Ship 两个消费位置和范围检查作用说明 | 范围漂移合同测试通过且双宿主生成产物未变 |
| `scripts/resolvers/gen-benefits-from.ts` | complete | 文件说明包含提议分支的完整推理；动态构建函数缺少阶段、消费 Skills 和返回值 | 已登记四个真实计划消费 Skills 并补前置提议阶段说明 | 前置计划接线测试通过且双宿主生成产物未变 |
| `scripts/resolvers/preamble/gen-routing-injection.ts` | complete | 文件说明过长且十个消费方数字过期；参数说明放在文件注释；常量使用连续 JSDoc | 已按真实模板登记二十个前言消费 Skills 并补参数返回值和路由常量说明 | 前言合同测试通过且双宿主生成产物未变 |
| `scripts/one-way-doors.ts` | complete | 文件说明包含完整决策推理；导入可规范化；双空格单引号；类型与函数缺少说明 | 已补门类型输入、分类结果和两个函数说明并统一四空格双引号与扩展名导入 | 提问偏好和单向决策测试通过且业务字面量未变 |
| `scripts/skill-check.ts` | complete | 文件说明和函数内注释记录缺陷历史；单行 JSDoc；短变量名；固定终端输出使用中文 | 已改为当前只读新鲜度检查说明、规范函数文档、可读变量和英文固定输出 | 真实健康检查为 HEALTHY 且新鲜度测试通过 |
| `scripts/resolvers/gen-confidence-calibration.ts` | complete | 文件说明包含大段判分推理；函数内连续注释过长；动态构建函数缺少阶段、消费 Skills 和返回值 | 已登记四个真实消费 Skills 并补评审阶段和信心展示规则说明 | 评审噪音与 resolver 合同测试通过且双宿主生成产物未变 |
| `scripts/resolvers/gen-parax-review-log.ts` | complete | 文件说明包含台账消费背景；动态构建函数缺少阶段、消费 Skills、参数和返回值；三组嵌套条件表达式降低可读性 | 已登记三个真实消费 Skills、补齐台账写入说明并展开评审类型分支 | 评审台账结构测试通过且双宿主生成产物未变 |
| `scripts/resolvers/gen-outside-voice.ts` | complete | 文件说明包含宿主复核实现细节；阶段常量和动态构建函数缺少说明；产物处理使用嵌套条件表达式 | 已补三个规划消费 Skills、阶段映射和宿主产物处理说明并展开分支 | 双声与 resolver 合同测试通过且双宿主生成产物未变 |
| `bin/parax-deferred.ts` | complete | 文件说明和业务说明使用英文；接口、常量和全部函数缺少说明；多个 try、if 和入口控制语句挤在一行 | 已补延期记录解析、结构校验和写入说明并展开控制语句和规范导入 | 延期需求产物测试通过且固定字面量未变 |
| `scripts/resolvers/gen-plan-sections.ts` | complete | 文件说明包含计划结构的完整业务推理；动态构建函数缺少阶段、消费 Skill 和返回值；双空格缩进 | 已补 Plan 写作阶段、plan 消费关系和返回值并统一四空格缩进 | 计划分段与 resolver 合同测试通过且双宿主生成产物未变 |
| `scripts/resolvers/gen-test-failure-triage.ts` | complete | 文件说明包含完整失败归属推理；动态构建函数缺少阶段、消费 Skills 和返回值 | 已登记三个真实消费 Skills，并保留未知清单与空清单差异所需的简洁业务说明 | 失败分流和源码守卫测试通过且双宿主生成产物未变 |
| `scripts/resolvers/gen-plan-falsification-gate.ts` | complete | 缺少文件、常量和两个动态构建函数说明 | 已补 Plan 反证阶段、plan 消费关系、宿主差异、参数和返回值说明 | 计划反证门测试通过且双宿主生成产物未变 |
| `scripts/resolvers/preamble/gen-preamble-bash.ts` | complete | 文件说明包含完整环境探测推理且十二个消费方数字过期；参数说明放在文件注释 | 已按真实模板登记二十个前言消费 Skills 并补函数参数和返回值 | 前言合同测试通过且双宿主生成产物未变 |
| `hosts/claude/hooks/careful-hook.ts` | complete | 文件说明包含用法；常量、类型和函数缺少说明；短变量名降低命令检查可读性 | 已补删除白名单、判定结果和 Hook 输入输出说明并使用可读变量名 | Careful Hook 与散文对照测试通过；该 Hook 不在 ESLint 配置范围内 |
| `scripts/resolvers/gen-design-runtime.ts` | complete | 缺少文件、类型和全部函数说明；动态构建函数未说明阶段、消费 Skills、参数和返回值 | 已登记三个直接及间接消费 Skills，并补图片生成、运行创建和批准命令说明 | 设计生产消费测试通过且双宿主生成产物未变 |
| `scripts/resolvers/gen-review-cross-dedup.ts` | complete | 文件说明包含完整去重推理；动态构建函数缺少阶段、消费 Skills 和返回值；双空格缩进 | 已登记 review 与 ship 两个消费位置并补指纹、摘要和计划范围说明 | 跨轮去重合同测试通过且双宿主生成产物未变 |
| `scripts/resolvers/gen-review-dashboard.ts` | complete | 文件说明包含完整准入推理且三个消费方说明过期；动态构建函数缺少参数和返回值 | 已登记五个真实消费 Skills 并补台账状态表和发布准入说明 | CASE 准入与设计评审台账测试通过且双宿主生成产物未变 |
| `scripts/resolvers/gen-plan-file-review-report.ts` | complete | 文件说明包含报告数据流和写入过程；动态构建函数缺少阶段、消费 Skills 和返回值；双空格缩进 | 已登记四个真实消费 Skills 并补台账汇总和计划文件替换说明 | 规划评审报告合同测试通过且双宿主生成产物未变 |
| `scripts/verify-published-package.ts` | complete | 文件说明使用英文；包身份接口缺少说明；三个有返回值的函数未说明返回值 | 已补中文文件、接口和函数返回值说明 | 已发布包核验器测试通过且固定字面量未变 |
| `scripts/resolvers/gen-design-review-policy.ts` | complete | 缺少文件说明；动态构建函数未说明阶段、消费 Skill 和返回值 | 已补 Design Review 阶段、design-review 消费关系和页面评审作用说明 | 设计评审消费和台账测试通过且双宿主生成产物未变 |
| `scripts/resolvers/preamble/gen-question-tuning.ts` | complete | 文件说明位于 import 后且包含完整机制推理；十个消费方数字过期；参数说明放在文件注释；双空格缩进和嵌套条件表达式 | 已按真实模板登记十八个第二层前言 Skills，补齐参数返回值并展开选项键分支 | 提问调优和宿主生成测试通过且双宿主生成产物未变 |
| `scripts/resolvers/gen-planning-voice-protocol.ts` | complete | 缺少文件、常量、类型、接口和两个共享生成函数说明 | 已补五种规划阶段、四种来源、文件边界及五个间接消费 Skills 说明 | 规划双声和 Codex 生成测试通过且双宿主生成产物未变 |
| `scripts/resolvers/preamble/gen-ask-user-format.ts` | complete | 文件说明包含完整机制和修改历史；十二个消费方数字过期；动态构建函数缺少阶段和返回值；双空格缩进 | 已按真实模板登记十八个第二层前言 Skills 并补工具降级、格式和检查作用说明 | AskUserQuestion 格式与反面守卫测试通过且双宿主生成产物未变 |
| `lib/interactive-prompts.ts` | complete | 文件说明使用英文；命名空间 import 可缩短；接口与多个函数缺少说明；switch 分支挤在一行 | 已改用 Clack 命名导入，补安装和配置提示说明并展开 switch 分支 | 安装宿主终端交互测试通过且固定字面量未变 |
| `scripts/resolvers/gen-autoplan-voice-rules.ts` | complete | 缺少文件、两个宿主片段常量、辅助函数和动态构建函数说明 | 已补 Autoplan 分类复核验证汇总和审计阶段、autoplan 消费关系及参数返回值 | Autoplan 双声合同测试通过且双宿主生成产物未变 |
| `scripts/gen-llms-txt.ts` | complete | 文件说明使用英文且包含完整生成背景；接口、常量和全部函数缺少说明 | 已补文档构建阶段、索引条目、模板目录和写入函数说明 | llms.txt 形状测试通过且双宿主生成产物未变 |
| `scripts/resolvers/gen-qa-methodology.ts` | complete | 缺少文件、三个阶段常量和动态构建函数说明；switch 分支挤在一行 | 已登记 qa、qa-only 与 ship 三个真实消费 Skills 并展开模式分支 | QA 合同与消费接线测试通过且双宿主生成产物未变 |
| `lib/design-finalized.ts` | complete | 缺少文件、类型、接口、常量和全部函数说明；多个控制语句挤在一行 | 已补最终交付校验、依赖清单、原子复制、读取和计划绑定说明并展开控制语句 | 最终设计交付与中断恢复测试通过且固定字面量未变 |
| `bin/parax-review-log.ts` | complete | 文件说明包含用法；函数使用单行或过长 JSDoc；多个控制语句挤在一行；短变量名较多 | 已补计划归属、发现字段、QA 字段、参数解析和读写分派说明并展开控制语句 | 评审台账、QA 接线与参数合同测试通过且固定字面量未变 |
| `hosts/claude/hooks/question-preference-hook.ts` | complete | 文件说明包含完整机制；命名空间 import 可缩短；单引号、双空格、单行 JSDoc 和挤行控制语句较多 | 已改用 Node 命名导入、四空格双引号、完整函数说明和规范控制语句 | 提问钩子测试通过且除 Node 导入前缀外固定字面量未变；该 Hook 不在 ESLint 范围内 |
| `lib/browser-state.ts` | complete | 缺少文件、接口、常量和全部函数说明；多个控制语句与空 catch 挤在一行 | 已补状态路径、进程身份、私有写入和 Profile 独占锁说明并展开控制语句 | 浏览器状态与守护进程测试通过且固定字面量未变 |
| `lib/browser-daemon-client.ts` | complete | 缺少文件、类型、常量和全部函数说明；多个控制语句与异常分支挤在一行 | 已补健康检查、启动锁、进程组终止、控制调用和停止等待说明并展开控制语句 | 浏览器守护进程和 CLI 测试通过且固定字面量未变 |
| `scripts/resolvers/gen-review-adversarial-step.ts` | complete | 文件说明包含完整业务流程；动态构建函数缺少规范的阶段、消费 Skills 和返回值说明；双空格缩进 | 已登记 review 与 ship 两个消费位置并补对抗审查阶段说明 | 对抗审查 resolver 与宿主压制测试通过且双宿主生成产物未变 |
| `bin/parax-visual-compare.ts` | complete | 缺少文件、类型、常量和全部函数说明；嵌套条件表达式与多个控制语句挤在一行 | 已补计划上下文、视觉分析、产物初始化、状态检查和命令分派说明并展开分支 | 视觉对比 CLI 与 QA 执行测试通过且固定字面量未变 |
| `bin/parax-version-bump.ts` | complete | 文件说明包含完整业务背景和用法；单行 JSDoc；函数说明不全；多个控制语句挤在一行 | 已补版本分类、路径解析、参数解析、写入和漂移同步说明并展开控制语句 | 版本工具、Ship 命令和参数合同测试通过且固定字面量未变 |
| `scripts/resolvers/gen-tasks-section.ts` | complete | 文件说明包含完整设计和变更推理；常量使用单行 JSDoc；两个动态构建函数缺少规范的阶段、消费 Skills、参数和返回值说明；双空格缩进 | 已登记三个任务发射消费 Skills 与 autoplan 聚合消费关系并补齐函数说明 | 任务发射、聚合真实命令和 comment-ban 测试通过且固定字面量未变 |
| `bin/parax-qa-run.ts` | complete | 缺少文件、类型、常量和全部函数说明；多个控制语句与异常分支挤在一行 | 已补计划证据、运行初始化、身份检查、边界执行、当前状态和命令分派说明并展开控制语句 | QA 执行、产物与消费接线测试通过且固定字面量未变 |
| `lib/browser-commands.ts` | complete | 缺少文件、类型、接口、常量和全部函数说明；多个控制语句和循环挤在一行 | 已补命令结构、字段校验、元数据端点、网址、路径和敏感值处理说明并展开控制语句 | 浏览器 CLI、对齐与内容安全测试通过且固定字面量未变 |

## Final Production Audit

2026-08-26 对 154 个已跟踪 TypeScript 文件重新执行完整机械审计，结果全部为零：缺少 `@fileoverview`、单行 JSDoc、JSDoc 简短说明末尾中文标点、缺少函数文档、缺少 `@param`、缺少真实非空返回值的 `@returns`、中文运行时字符串和可合并重复 import。动态 resolver 登记表与全部模板消费位置交叉核对后，缺少精确消费 Skill 说明为零。

`test/production-code-style.test.ts` 将上述判据固化为免费 gate，并用反面夹具证明每条守卫都会咬住错误输入。该守卫另外检查自有生产注释至少包含中文；`assets/pretext/pretext.js` 的第三方 MIT 许可证和 `/// <reference ...>` TypeScript 指令是明确例外。最终定向结果为 3 pass、0 fail；`tsc --noEmit` 与完整 `eslint .` 均通过。

## Artifact Language Design

暂不修改前言或新增动态构建接线。待其他文件梳理完成后，再根据完整发现单独提醒用户决定：复用现有前言、增加独立 resolver，或只保留仓库规范与静态门禁。

## Next Batch

生产代码规范审计已清零。测试文件的继续清理保持暂停；产物语言设计仍按上一节作为独立范围处理。