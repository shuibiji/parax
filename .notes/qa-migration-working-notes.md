# QA 迁移工作记录（尚未定案）

> 状态：调研已完成，方案未拍板，尚无 QA 生产代码改动。
>
> 记录日期：2026-08-24。
>
> 本文把已经核准的事实、当前倾向和仍需决策的事项分开。标为“当前倾向”的内容不是最终方案，不能直接排进实施。

## 1. 目标与边界

ParaX 后续拟增加网页 QA 能力，至少覆盖两种业务动作：

- `qa-only`：打开真实网页进行检查，只报告问题，不读源码、不修改业务代码。
- `qa`：打开真实网页检查，定位问题，做最小修复，再用浏览器复测并补回归测试。

还需要决定 Ship 是否内联运行 report-only QA，以及 QA 如何消费 ParaX 已有的 Plan、Verify、CASE 和设计评审证据。

本轮先暂停 QA 设计，优先补齐 ParaX 的 design 工作流。恢复 QA 时必须从本文继续，不得把“当前倾向”当成用户已经批准的决定。

## 2. 已核准的 gstack 事实

### 2.1 浏览器调用链

gstack 的网页 QA 不是直接调用一个外部 MCP。真实链路是：

```text
qa / qa-only
→ browse/dist/browse（$B）
→ browse/src/cli.ts
→ browse/src/server.ts
→ read/write/meta commands
→ BrowserManager
→ Playwright
→ Chromium
```

关键实现：

- `~/.cache/parax-gstack-ref/browse/src/cli.ts:404-617`
- `~/.cache/parax-gstack-ref/browse/src/server.ts:1103-1149`
- `~/.cache/parax-gstack-ref/browse/src/browser-manager.ts:340-404`
- `~/.cache/parax-gstack-ref/browse/src/browser-manager.ts:483-593`
- `~/.cache/parax-gstack-ref/browse/src/commands.ts:13-39`

浏览器平台提供跨命令保留页面、Cookie 和标签页的 daemon，会启动或连接 Chromium，并暴露导航、点击、输入、快照、Console、链接、视口和截图等操作。

### 2.2 QA 与 qa-only 的职责

`qa-only`：

- 只测试和报告；
- 不读源码；
- 不修复；
- 生成报告和截图。

对应 `~/.cache/parax-gstack-ref/qa-only/SKILL.md.tmpl:14-19`、`:28-30`、`:76-114`。

`qa`：

- 要求干净工作树；
- 先按共享 QA 方法检查；
- 对确认的问题做最小修复；
- 一项问题一个提交；
- 修完重新用浏览器验证；
- 必要时补回归测试；
- 生成最终报告，并处理延期事项。

对应 `~/.cache/parax-gstack-ref/qa/SKILL.md.tmpl:69-85`、`:147-169`、`:173-221`、`:223-292`、`:296-340`。

共享 QA 方法由 `~/.cache/parax-gstack-ref/scripts/resolvers/utility.ts:89-367` 生成，包含：

- Diff-aware、Full、Quick、Regression 模式；
- Functional、Visual、UX、Content、Performance、Accessibility 检查；
- issue severity；
- before/after screenshot；
- QA health score；
- baseline 和报告。

### 2.3 浏览器操作范围

QA 正常使用的浏览器动作包括：

```text
goto
js
snapshot
fill
click
cookie-import
links
console
viewport
screenshot
```

QA 不会默认调用 Side Panel、pair-agent、browser skills 或远程隧道。但是 gstack 的 `$B` 是一套集成式浏览器产品，QA 与这些业务共享同一 CLI、daemon 和部分静态耦合的模块。

完整只读审计覆盖 `browse/src/` 全部 65 个源码文件，以及 browse 的 bin、scripts、文档、扩展和 QA 接线，共 71 个文件、26,510 行。分类结果：

- 24 个文件位于 QA 当前必经路径；
- 13 个文件属于代理、CDP、Xvfb 等条件基础设施；
- 其余主要服务 browser skills、domain skills、Side Panel、terminal agent、pair-agent 等业务；
- 由于 `server.ts`、`meta-commands.ts`、`cli.ts` 存在静态耦合，不能只按文件名裁剪后声称仍复用了完整 `$B`。

### 2.4 浏览器可见性与登录

- headless 模式通常看不到浏览器操作过程；
- headed 模式可以看到 Chromium 被实际操作；
- gstack 使用自己的 Chromium/Profile，不等于操作用户的系统默认浏览器；
- 登录态可来自持久 Profile、Cookie 导入或测试账号；
- QA 不会凭 Plan 推导真实密码。密码、2FA 或验证码必须由测试环境、已登录 Profile、用户提供或专门的认证夹具解决；
- 不得把凭据写入 Plan、CASE、报告、截图元数据或 ParaX 状态目录。

### 2.5 Ship 接线

gstack 把浏览器 QA 放在 Plan Completion 内部，不是另起一个无关的顶层阶段：

- `~/.cache/parax-gstack-ref/ship/sections/plan-completion.md.tmpl:25`
- `~/.cache/parax-gstack-ref/scripts/resolvers/review.ts:1123-1180`

ParaX 当前也已经在 Plan Completion 内执行 Plan 的 Verify 命令：

- `skills/ship/sections/plan-completion.md.tmpl`
- `scripts/resolvers/gen-review-completion-audit.ts:403-424`

因此，若最终决定在 Ship 内联 QA，当前合理接线位置是现有 Step 8.1 Plan Verification Execution 之后的 Step 8.2，而不是利用空着的 Step 10。这个位置判断已经有上游结构依据，但是否真的接入、跑什么模式、是否阻塞 Ship，仍未批准。

### 2.6 TODOS.md

gstack 的根目录 `TODOS.md` 是跨工作流共享 backlog，不是 QA 私有文件。规划、评审、QA、Ship、Retro 等多个技能都可能读取或更新它。

已核准的典型位置：

- `~/.cache/parax-gstack-ref/qa/SKILL.md.tmpl:335-340`
- `~/.cache/parax-gstack-ref/autoplan/SKILL.md.tmpl:193`
- `~/.cache/parax-gstack-ref/review/SKILL.md.tmpl:245-251`
- `~/.cache/parax-gstack-ref/ship/SKILL.md.tmpl:200-249`
- `~/.cache/parax-gstack-ref/retro/SKILL.md.tmpl:196-267`

`qa-only` 不负责更新 `TODOS.md`。此前“下一次 qa-only 会消费 TODOS.md”的说法已经撤回。

ParaX 已有局部 TODO 机制：

- standalone review 读取 `TODOS.md`：`scripts/resolvers/gen-review-scope-drift.ts:29-33`；
- 无 Plan 时把 `TODOS.md` 作为 intent fallback：`scripts/resolvers/gen-review-completion-audit.ts:211-234`；
- 用户选择 defer 时写入 `TODOS.md`：`scripts/resolvers/gen-review-completion-audit.ts:291-301`。

但 ParaX 尚未把规划、设计评审、QA、Ship、Retro 全部接成 gstack 式共享 backlog。

## 3. ParaX 当前条件

### 3.1 已有但不能误当 browser daemon 的机制

ParaX 的设计反馈系统已经有 localhost daemon、状态文件、健康检查、锁、进程身份、版本检查、重启、idle shutdown 和安全 token：

- `lib/design-daemon.ts:365-432`
- `lib/design-daemon-client.ts`
- `lib/design-daemon-state.ts`

它只托管设计 HTML、图片和反馈，不启动 Playwright/Chromium，也不管理页面、Cookie 或标签页。因此它可以提供 daemon 生命周期方面的实现经验，但不能直接充当 QA 浏览器控制层。

### 3.2 构建、安装与 npm 边界

新增技能目录只要含 `SKILL.md.tmpl`，构建器会自动发现并生成 Claude/Codex 产物：

- `scripts/gen-skill-docs.ts:227-231`
- `scripts/gen-skill-docs.ts:332-355`

`setup.ts:119-147`、`:292-333`、`:391-482` 会安装生成后的技能，但新的 resolver、行为守卫、测试注册表和 runtime 资产仍需显式接线。

当前 durable runtime 和 npm `files` 白名单不包含新的顶层 `browse/` 或浏览器依赖。若选择移植 gstack `$B`，必须补 runtime、npm 打包、Chromium 下载、doctor、repair、uninstall 和双宿主安装机制。不得用 `postinstall` 偷装浏览器。

## 4. 当前倾向，但尚未拍板

### 4.1 浏览器控制层（已由 Design 共用方案确定）

ParaX 不采用当前 `@playwright/cli` 直接替代 gstack `$B`。完整源码和真实本机测试确认：`@playwright/cli 0.1.18` 仍依赖 alpha Playwright，官方集成测试很少；常规操作和显式 storage state round-trip 可用，但持久 Profile 的 Cookie 在本轮真实关闭/重开测试中没有恢复。

Design 与后续 QA 共用同一条本机浏览器路线：以 gstack `$B` 的本机核心机制为基线适配，保留 CLI → daemon → Playwright → Chromium、稳定 Profile/Cookie/storage、tabs、headed/headless、本机 Chrome/CDP、snapshot、Console/network、viewport、截图、进程清理和 setup 真启动探针。远程非本机产品能力不进入当前范围。

实现组织必须服从 ParaX 的 `bin/lib/scripts/skills`、Claude/Codex 动态生成和 npm/setup 机制，但不能删掉上述本机业务效果。

### 4.2 技能与 Ship

候选范围：

- 新增 standalone `qa-only`；
- 新增 standalone `qa`；
- Ship 在 Plan Verify 后内联 report-only QA；
- standalone `qa` 才允许修复和提交；
- Ship 内联 QA 默认不修改业务代码，避免 Ship 中途引入新的实现循环。

是否采用这组边界仍待批准。

### 4.3 既有产物消费

候选数据流是：

```text
精确选择的 Plan
+ Plan 中每项 Verify
+ PARAX CASE REPORT
+ Approved Mockups / plan-design-review 证据
+ 当前实现和运行中的网页
→ QA 测试清单与实际浏览器检查
→ QA report / screenshots / baseline / deferred issues
```

尚未决定第一版是否强制消费全部证据，还是按可用性逐层增强。无论如何，不能只凭 Plan 宣称页面正确，必须实际打开页面验证；也不能忽略 Plan/CASE 后只做通用页面巡检。

## 5. 仍需用户拍板的决策

恢复 QA 工作时仍需逐项确认：

1. **认证来源**：测试账号、项目独立 Profile、Cookie 导入和 2FA/验证码分别如何处理。
2. **QA 模式**：第一版实现 Quick/Full/Diff-aware/Regression 中的哪些模式。
3. **证据消费**：Plan、Verify、CASE、Approved Mockups 和设计评审结果哪些是硬输入，缺失时如何降级。
4. **Ship 行为**：何时运行、是否默认运行、失败是否阻塞、无可访问 URL 时如何处理。
5. **报告位置**：业务仓库内 `.parax/qa-reports/`、用户状态目录 `~/.parax/projects/<slug>/`，或两者分工。
6. **修复协议**：`qa` 是否严格一项问题一个提交，以及工作树不干净时的处理。
7. **视觉职责边界**：QA 的 Visual/UX 检查与完整 `design-review` 如何去重、互相引用。
8. **baseline**：是否采用 gstack 式 `baseline.json`，其身份、失效和跨分支规则是什么。

`TODOS.md` 不再是 QA 私有待选项：共享合同已在 `.notes/todos-mechanism-alignment-audit.md` 完成审计。`qa` 只写用户确认延期的问题并给已修事项加 pending-ship 注解，`qa-only` 不写，真正完成由 Ship 负责。

浏览器后端、本机能力范围、Claude/Codex 共用命令路径和远程排除项已由 Design 共用浏览器方案确定，不再作为无证据选择题。

## 6. 共用本机浏览器实现必须验证的矩阵

迁移 gstack 本机 `$B` 机制并接入 ParaX 时，至少真实验证：

- setup 真启动探针在 Chromium 已有、缺失、安装失败和安装成功后的行为；
- Claude/Codex 生成 Skill 都调用同一套 ParaX browser CLI；
- 项目独立 Profile、Cookie、localStorage、sessionStorage、IndexedDB 和 tabs 跨命令保持；
- headed/headless、本机 Chrome/CDP、viewport、snapshot、Console、network、链接和截图；
- 浏览器退出、daemon 崩溃、陈旧 PID/state/profile lock 和版本不匹配的清理；
- 多项目和并发会话不串 Cookie、页面、端口、截图或状态；
- 输出路径、日志、报告和截图不会泄漏凭据；
- npm pack、setup、doctor/repair/uninstall 和升级后的 runtime 新鲜度；
- gstack 本机必经与条件平台路径均有免费行为测试，不能只检查文件名或命令存在。

实测必须使用临时项目、临时 HOME/Profile 和非敏感测试账号。不能读取、复制或输出真实凭据内容。

## 7. gstack 已发现、不得盲目复制的问题

完整审计已经发现以下上游问题，迁移时必须逐条验证，不能照抄：

1. QA 检查 `Mode: cdp`，但 BrowserManager 的模式返回值并不包含该值。
2. `/qa` 使用 `$REPORT_DIR`，但模板没有像 `qa-only` 一样可靠初始化。
3. 共享方法写“Never read source code”，与 `/qa` 的修复阶段要求读源码冲突。
4. QA assets 使用相对路径，安装 wrapper 不保证能解析。
5. Ship 通过相邻 skill 路径猜 `qa-only`，前缀安装形态可能失效。
6. `--quick` 同时承担探索时长和修复严重级别两种语义。
7. `test-outcome` 有写入方，但没有核准到确定性消费者。
8. 普通 headless daemon 约 60 秒后可能启动 terminal agent，超出普通 QA 所需范围。
9. 文档声称 workspace Cookie 隔离，但 headed profile 默认全局。
10. Ship 浏览器 QA 缺少行为 E2E。
11. 部分 QA E2E 断言过弱，不能证明真实浏览器业务合同。

## 8. 后续验证要求

实施前必须先从 gstack 同类型测试学习验证方法，再建立 ParaX 测试矩阵。至少覆盖：

- 技能/resolver/行为/touchfiles 注册完整性；
- 从生成散文抽取浏览器命令并在真实链路运行；
- 合成 Plan、CASE、设计证据和 QA transcript；
- `qa-only` 不读源码、不编辑；
- `qa` 修复后重新浏览器验证并补回归测试；
- Ship inline QA 的恢复、重跑和无 URL 降级；
- 报告、截图、baseline 和 TODOS 的生产/消费；
- Claude/Codex 双宿主生成与安装；
- 浏览器进程树、临时 HOME/Profile 和仓库隔离；
- 免费 gate 与付费 periodic/e2e 分层。

真实 Claude 测试和 LLM judge 必须继承当前会话路由，不得在测试中写死真实模型 ID。浏览器测试不得污染真实 `~/.parax`、真实浏览器 Profile 或当前仓库 Git 状态。

## 9. 恢复工作时的起点

QA 恢复时按以下顺序继续：

1. 读取已确定的 Design 共用本机浏览器合同，不重新讨论 MCP 与 `$B`；
2. 复用 `.notes/todos-mechanism-alignment-audit.md` 的共享 backlog 合同，不为 QA 另写一套；
3. 让用户拍板第 5 节仍属产品行为的决策；
4. 写可验证实施计划；
5. 先红后绿实施 `qa-only`、`qa` 和可选 Ship inline QA。

在第 3 步完成前，不开始 QA 生产实现。
