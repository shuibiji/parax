# plan-design-review 完整实施约定

> **上下文恢复入口：每次上下文压缩或新会话继续本任务时，先完整读取本文件，再读取 `CLAUDE.md`、当前工作树状态和本批次要改的 gstack/parax 对应文件。不得只靠会话摘要继续实现。**

状态：生产实现、确定性测试、完整免费门、双宿主构建、无 UI 与 UI Autoplan 全链、Phase 2 中断恢复、七项独立语义判官、真实 Codex 评审和真实图片批准链均已完成验证，当前为 **DONE**。本机 Codex 已恢复为官方 `openai` provider，CC Switch 的 Codex per-app takeover 已通过其 v3.20.0 UI 关闭且 Claude takeover 保持开启：普通评审使用本地 Codex Pro，Claude 主会话和语义判官继续使用 CC Switch 当前路由；真实 `$imagegen` 已生成并检查 PNG，完整 UI Autoplan 已完成 comparison board、生产 HTTP feedback、批准、Approved Mockups 和设计身份传播。本文记录截至 2026-08-23 本会话确认的业务、边界、产物、动态构建、Autoplan 接线、测试和执行纪律。

## 1. 固定目标与边界

1. 新增 `/plan-design-review`，用于**实现前审查包含 UI/UX 的计划**，不是实现后的前端代码审查。
2. 核心业务、技术检查维度、骨架、动态构建、产物生产/消费和 Autoplan 条件阶段按 gstack 的 `plan-design-review` 对齐。人物、专家、角色扮演、人格、审美“视角”等表达不移植；七项技术检查、图片/board/反馈/批准和任务/台账机制保留。
3. `/plan-design-review` 同时支持 standalone 和 Autoplan 条件阶段。Autoplan 仅在 UI scope 为 yes 时运行它；无 UI 时明确跳过且不写假记录。
4. `/plan-case` 永远不进入 Autoplan。主线为 `plan → autoplan（UI 时内部 design review）→ plan-case → implement → review → ship`。
5. 不复制 gstack 的 OpenAI HTTP API 传输：图片由本地 Codex 系统 `$imagegen` 生成。Codex 子进程按 `CODEX_API_KEY` → 映射后的 `OPENAI_API_KEY` → `codex login` 订阅顺序使用官方 provider；禁止 parax 自行调用 `api.openai.com`、硬编码图片模型或静默切到 `scripts/image_gen.py`。
6. 图片质量由当前宿主会话真实读取图片检查。Claude 宿主由当前 Claude Code 实际路由模型检查；Codex 宿主由当前 Codex 会话使用图片查看能力检查。检查不可用为 `unchecked`，不能当 pass。
7. 保留 gstack 同类长期 design daemon、多 board、comparison board、结构化反馈、regenerate/remix 和批准机制；不先做一次性服务器再重构。
8. `DESIGN.md` 可选：存在就读作项目级设计规范，不存在仍正常审查；本技能默认不创建或修改它。
9. 现有 parax 机制优先复用：项目计划定位、完整计划原子替换、append-only review log、共享报告/dashboard、任务 JSONL 聚合、ExitPlanMode gate、模型继承和隔离测试。禁止平行再造 design review log、第二份计划写入器或第二套任务聚合器。
10. review log 仍只有普通 `write/read`，不增加 write-once 身份去重；计划写入仍是完整 staging → validate → 单目标 rename，无计划锁、无多文件事务、无跨文件恢复协议。

## 2. 开工前强制读取与证据规则

每个实现批次开始前，必须完整读取该批次对应的 gstack 和 parax 文件，不能只搜片段。最低读取范围：

- 技能流程：gstack `plan-design-review/SKILL.md(.tmpl)`、`sections/review-sections.md(.tmpl)`、manifest；parax 新技能模板和调用它的 Autoplan 模板。
- 设计运行时：gstack `design/src/` 中本批次对应的完整模块及其测试；parax 对应 `bin/`、`lib/` 完整文件。
- 构建接线：两边 resolver 注册表、section 构建、host 构建、setup/runtime 安装接线。
- 产物接线：plan、tasks、review log、report/dashboard、Approved Mockups、feedback/approved、implement/review/ship 消费方。
- 测试：gstack 对应测试文件完整读取；不能只抄测试名或 grep 结果。先确认它测到了链路哪一端，再决定 parax 从哪一端喂真实输入。

每条计划项必须能写成：`上游完整证据 → parax 现有合同 → 具体改动 → 生产者/消费者 → 先红测试`。没有证据的推理标 `【未读·推理】`，不能直接实现。确认的 gstack 缺陷不复制，但必须在测试中证明 parax 没有该缺陷。

## 3. 最终业务流程

### 3.1 Standalone `/plan-design-review`

1. 运行 Preamble，定位精确计划。无计划时使用 required-plan 提议：当场运行 `/plan` 后恢复原技能，或干净停止。
2. 冻结所选计划绝对路径并全文读取。多计划不猜，交给用户选择。
3. 判断 UI scope：新/改 screen/page、用户交互、表单、导航、前端框架或设计系统变化为 yes；纯后端、内部工具、无用户体验影响的重构为 no。
4. UI scope=no：说明不适用并退出；不创建 design run、task JSONL、review row、Approved Mockups 或假 clean。
5. UI scope=yes：读取可选 `DESIGN.md`、现有 UI 组件和页面模式；无 `DESIGN.md` 时只依据计划、现有代码和用户反馈，不伪造项目级设计规范。
6. 评估设计完整度，执行七项技术检查：Information Architecture；Interaction State Coverage；User Journey & Emotional Arc；AI Slop Risk；Design System Alignment；Responsive & Accessibility；Unresolved Design Decisions。
7. 创建唯一 design run，调用 Codex `$imagegen` 逐次生成 variant；当前宿主真实读取每张图片并记录 `pass|fail|unchecked` 与问题。fail 可带问题重新生成，unchecked 不冒充 pass。
8. design daemon 发布 comparison board。用户可评分、评论、regenerate、remix、Submit。每次 board 带 revision；旧 tab 的旧 revision 反馈必须拒绝，避免同一 run 内反馈错配。
9. Submit 后读取 `feedback.json`，不得再问“选了哪张”。允许 AskUserQuestion 只确认对反馈的理解。确认后写 `approved.json`，新修改方向创建新 run，不覆盖旧 run 的历史批准。
10. 将设计语义写回计划合适正文；维护唯一 `## Approved Mockups` 和 `## Implementation Tasks`；更新唯一 design review run marker；完整 staging 后通过现有 `plan-replace` 原子替换。
11. 发布 `tasks-design-review-*.jsonl`；写 standalone `plan-design-review` review row；读回 ledger；通过共享 report replacer 重画 `## PARAX REVIEW REPORT`；运行 ExitPlanMode gate。
12. 如果设计评审发生在已有 plan-eng-review 或 plan-case 之后，新的 design run 会使下游证据失配；明确要求重新运行 `/autoplan` 或 `/plan-eng-review`，随后重新运行 `/plan-case`。

### 3.2 Autoplan 条件接入

固定阶段编号，不因 UI 条件改变后续编号：

- Phase 0：Intake、冻结计划、UI scope 判断、restore point。
- Phase 1：plan-review。
- Phase 2：plan-design-review。UI=yes 完整执行；UI=no 输出固定的 skipped marker，但不写设计评审 row。
- Phase 3：plan-eng-review。
- Phase 4：Final Approval Gate。

必须更新当前三阶段 marker、恢复测试、phase observer 和 ledger completeness，不允许有 UI 时临时插入阶段导致恢复逻辑错位。Phase 2 无 UI 也要有明确“skipped, no UI scope”完成证据，使 Phase 3/4 编号固定。

Autoplan 使用同一份 plan-design-review 核心协议，但：

- 不重新定位计划，不执行 standalone 的 prerequisite offer、独立 report/ExitPlanMode 尾部。
- 中间设计问题按 Autoplan 六原则分类和决策；board 反馈是设计输入步骤，不代替 Phase 4 对整份计划的最终批准。
- board Submit 可形成该图片 run 的 `approved.json`；Phase 4 若推翻该设计方向，必须回到 Phase 2 创建新 run，再重跑受影响的 Phase 3，不能让旧 approved 与新计划并存。
- Phase 2 完成后可写设计正文和 phase task artifact；只有 Phase 4 选择 A/B 后才聚合任务并写 `via:"autoplan"` 的 plan-review、plan-design-review、plan-eng-review 及既有 voice audit rows。C/D/E 不写这些最终 ledger rows。
- 现有 Autoplan **不写 `## PARAX REVIEW REPORT`**；新增设计阶段也不能改变该合同。Autoplan 只写计划正文、Decision Audit Trail、tasks 和 ledger。下一个 standalone plan review/codex 再从 ledger 重画报告。
- `/plan-case` 仍在 Phase 4 持久化完成后才成为下一技能。

### 3.3 图片不可用与 headless

- Codex/imagegen 不可用：记录明确降级，继续完整七项文字设计审查；`visual_status:"unavailable"`，不创建假图片或假批准。
- 当前宿主不能读取图片：`visual_status:"unchecked"`，图片可继续给用户看，但不得声称质量通过。
- headless/spawned 无人能操作 board：不得自动批准图片。Autoplan 可继续文字审查并把视觉批准列为未决；standalone 返回 BLOCKED 或按现有 AUQ/session 规则交回父会话。测试夹具可以通过生产 HTTP endpoint 注入明确反馈，但不能在真实散文中伪造用户点击。

## 4. 产物目录与生命周期

最终目录使用 parax 现有状态根，支持 `PARAX_STATE_ROOT`/隔离 HOME：

```text
~/.parax/
├── design-daemon.log
├── design-daemon-startup.log
└── projects/<slug>/
    ├── <author>-<origin>-plan-<timestamp>.md
    ├── <branch>-autoplan-restore-<timestamp>.md
    ├── <branch>-reviews.jsonl
    ├── question-log.jsonl
    ├── learnings.jsonl
    ├── tasks-plan-eng-review-<timestamp>.jsonl
    ├── tasks-design-review-<timestamp>.jsonl
    ├── design-daemon.json
    ├── design-daemon.lock
    ├── evals/
    └── designs/
        └── <screen>-<YYYYMMDD-HHMMSS>-<run-id>/
            ├── session.json
            ├── variant-A.<actual-ext>
            ├── variant-B.<actual-ext>
            ├── variant-C.<actual-ext>
            ├── design-board.html
            ├── feedback-pending.json
            ├── feedback.json
            └── approved.json
```

与 gstack 主体同构：project bucket、branch review log、phase task JSONL、`designs/<run>`、variants、board、feedback、approved。明确差异：

1. run 目录增加时间和唯一 run ID，修复同日同 screen 串旧图片/反馈/board。
2. session 放进 run 目录，修复 `/tmp` 无清理、重启丢恢复状态及与 variants 断开。
3. daemon discovery state 放 `~/.parax/projects/<slug>/`，不是 repo-local `.parax/design.json`。复核后确认这是 parax 现有计划模式合同要求：设计技能在 plan mode 只应写所选 plan 和 `~/.parax` 状态；repo-local 运行时状态会扩大允许写入边界。不同会话仍通过 slug 找到同一 daemon，机制不丢。
4. gstack repo-local `.gstack/` 已被其自身 `.gitignore` 忽略；parax 不据此新增或修改用户仓库 `.gitignore`。

生命周期规则：

- `session.json` 创建后是本 run 恢复索引；状态至少区分 created、generating、board_ready、feedback_pending、approved、review_complete、failed。
- `feedback-pending.json` 带 board revision，消费后可原子替换；它不是最终选择。
- `feedback.json` 只由 Submit endpoint 写；`approved.json` 只在理解确认后写。
- 图片来源必须来自本次 Codex NDJSON 的明确机器标记 `PARAX_IMAGE_SAVED=<absolute-path>`；adapter 在 prompt 中要求最后一条 `item.completed/agent_message` 逐字输出该标记，只接受唯一绝对路径并验证它位于本次指定输出目录。禁止按 mtime 找“最新图片”，也禁止从 `command_execution` shell 文本猜路径。2026-08-22 的受控真实 `$imagegen` 探针证明当前 Codex NDJSON 没有独立 image event 或 `saved_path` 字段，只有最终 `agent_message` 返回绝对路径，因此原先写死 `saved_path` 的方案与真实协议不符，已据实修正。
- 不把非 PNG 字节改名为 `.png`；验证实际媒体类型并保留允许扩展名。
- 每个 JSON/HTML 状态文件使用单文件原子替换；不建立跨文件事务。恢复按已存在事实前进：有 approved 无 plan marker → 补计划；有 plan marker 无 standalone ledger → 验证后补 row；Autoplan 未过 Phase 4 → 不补 final rows。
- 图片和本地产物当前不做跨机器同步。计划中的 Mockup Path 使用 `~/.parax/projects/<slug>/designs/...`；消费端缺文件时必须明确 `MISSING_MOCKUP`，回退到计划内语义约束，不能假装看过图片。

## 5. 计划文件结构与设计修订身份

计划正常正文后，机器管理的尾部顺序为：

```markdown
## Approved Mockups
...

## Implementation Tasks
...

## Decision Audit Trail
...

## PARAX REVIEW REPORT
...

## PARAX CASE REPORT
...
```

`Decision Audit Trail`、REPORT、CASE 保持现有顺序；CASE 存在时永远最后。`Approved Mockups` 在 task section 之前，使现有 task aggregator 重画 tasks 时仍稳定地把任务放在 tail headings 之前。

新增计划 artifact helper 负责：唯一 `Approved Mockups` section、按 screen/run upsert 表格、唯一 design review marker、顺序验证。普通设计语义仍由技能写入现有 Constraints/Recommended Approach/Failure Modes 等正文，不把语义藏在 JSON 或薄报告中。

当前 parax 明确采用“without fingerprints”合同，`test/plan-review-interruption-recovery.test.ts` 还断言记录没有 `plan_body_sha256`；本任务不得偷偷恢复全计划 fingerprint。为检测设计阶段之后的 eng/CASE 是否覆盖当前设计，只增加设计专用 run identity：

- 计划携带唯一 `parax-design-review-run` marker。
- `plan-design-review` row 记录 `design_review_run_id` 和可选 `approved_mockup_run_ids`。
- 后续 `plan-eng-review` 与 `plan-case` 读取当前 marker/approved runs，并把同一组 ID 写入自己的计划绑定记录。
- `implement` 比较计划当前 ID 与最新 eng/CASE 记录覆盖的 ID；不一致表示设计修改发生在这些评审之后，必须重跑相应阶段。

这只证明“后续阶段是否看过当前设计 run”，不声称检测用户任意手改计划；不扩大为通用计划内容 fingerprint。

## 6. review log、report、dashboard 接线

复用 `bin/parax-review-log.ts` 的 write/read 和 append-only 文件。扩展规划评审类型验证，使 `plan-design-review` 同样必须带合法 plan basename。记录字段最少包含：type、plan、ts、status、unresolved、issues_found、visual_status、design_review_run_id、approved_mockup_run_ids、commit；Autoplan 增加 `via:"autoplan"`。

写入时机：standalone 完成计划替换后写；Autoplan 仅 Phase 4 A/B 后写；no UI、未提交、拒绝、中断、计划替换失败均不写 clean row。`visual_status` 与整体 `status` 分开，图片不可用不自动使七项文字审查失败，但绝不能标视觉 pass。

共享 `PLAN_FILE_REVIEW_REPORT` 从固定三行扩为四行：Plan Review、Design Review、Eng Review、Codex Review。Design row 按当前 plan basename 聚合；Unresolved 汇总加入最新 design row。Autoplan 仍不写报告。Standalone design review 写 row、读回后通过共享 report replacer 更新报告。

`REVIEW_DASHBOARD` 增加 plan-design-review 信息行，但它是计划阶段证据，不参与 `/review` 对代码 diff 的 ship clearance。ship 最终 CLEAR 仍由最新 plan-scoped code `review`、HEAD 和 CASE coverage 决定。设计评审不能替代 plan-eng-review，也不能替代代码 review。

## 7. 任务 JSONL 接线与已确认的现有问题

`gen-tasks-section.ts` 当前只允许 `plan-eng-review`，新增 `design-review`。沿用分支、最近 5 commits、每 phase 最新 run、原子发布和 degradation 时不覆盖现有 plan tasks。

增加 design phase 后，必须同时修两个已确认问题，不能照搬 gstack：

1. **phase-local task ID 冲突**：design 和 eng 都可能发 `T1`；当前 parax 和 gstack aggregator 都原样渲染 `.id`，会在同一计划出现两个 T1。解决：JSONL 保留 `source_id`/phase-local id，最终 aggregator 按稳定排序对显示任务统一编号 T1..Tn。
2. **零任务 run 不能覆盖旧任务**：当前空 JSONL 没有 run_id；aggregator 只聚合记录，因此“最新 run 零任务”无法压过旧的非空 run。解决：新格式始终写一条 phase-complete metadata record（含 phase、run_id、branch、commit、task_count），任务行标 `kind:"task"`。aggregator 先按 metadata 选最新 run，再过滤 task 行；task_count=0 才真正表示本 phase 本 run 零任务。旧格式继续可读，新写方不再发布物理空文件。

精确 dedupe 对齐 gstack：按 component、排序后的 files、title 去重；非精确相似任务不由脚本猜测合并。最终排序按 priority，再按 phase 顺序 design-review → plan-eng-review（parax 没有 gstack 其他业务 phase）。

## 8. design daemon 技术合同

daemon 长期运行、绑定 `127.0.0.1` 随机端口，一个项目 daemon 管理多个 board，默认 active board 上限 50。提供 health、boards publish/list、board page、progress、feedback、reload、shutdown。状态文件单文件原子写；启动 lock 只防双启动，不是计划锁；PID signal 前验证命令行身份。

安全和正确性：

- sourceDir 只能从发布 HTML 的 realpath 推导，不能信任请求 body 提供的目录。
- board ID 和写 endpoint 使用随机 capability token；限制 Host/Origin、请求体大小和方法；浏览器输入不能执行命令。
- reload/feedback 只能访问当前 board allowlist 目录。
- 同一 sourceDir 再发布不能直接返回旧 HTML；新 run 建新 board，同 run reload 必须更新 board revision。
- 旧 tab 提交旧 revision 返回冲突，不能覆盖当前 feedback。
- daemon 版本与当前 parax 不一致且有 active boards 时不自动 kill；提示完成/关闭或显式 stop。无 active boards 可安全重启。
- 所有 board 完成后进入 idle；达到约定空闲时间后自动退出。清洁退出清状态；崩溃留下的 state 必须通过 health/PID identity 判 stale。
- 日志不记录完整 feedback、图片内容、token 或认证信息，并有大小上限/轮转。
- 测试启动的 daemon 必须记录 PID 并在 finally 清理整个进程；禁止泄漏到用户会话或真实 HOME。

## 9. Codex imagegen 与宿主差异

Claude host：扩展现有 Codex adapter 的独立 `imagegen` subcommand，复用 Codex 版本/auth/NDJSON 进程管理，但不走 `codex_reviews` 开关；该开关只控制评审第二声音，不能误拦用户明确进入的设计图片业务。adapter 始终调用本机 Codex CLI，不把 Codex 绑到 Claude 的 CC Switch 路由。子进程认证顺序由 adapter 真正执行：非空 `CODEX_API_KEY` 优先；否则把非空 `OPENAI_API_KEY` 仅在子进程内映射为 `CODEX_API_KEY`；两者都没有时移除空变量并使用 `codex login` 的 ChatGPT/Codex Pro 订阅。密钥不得进入日志或结果。

Codex host：skill 直接使用系统 `$imagegen`，不得从 Codex 再调用 `parax-codex.ts` 启动第二个 Codex。resolver 按 host 生成两种明确散文。两边都把实际 saved path 交给同一 design artifact helper 复制/验证。

测试不硬编码任何真实 provider model。Claude 代理和语义判官使用 `evalsModel()` 继承当前 CC Switch 路由；真实 Codex 评审与 `$imagegen` 使用本机 Codex 的官方 provider、API-key 优先/订阅兜底合同。图片工具不由 parax 传 provider image model ID。只有 API transport 错误可原样重试；确定性解析/断言失败先修代码。

## 10. 动态构建和文件职责

新增产品文件：

- `skills/plan-design-review/SKILL.md.tmpl`、生成的 `SKILL.md`。
- `skills/plan-design-review/sections/review-sections.md.tmpl`、生成的 `.md`、`manifest.json`。
- `scripts/resolvers/gen-plan-design-review.ts`：只生成 host-aware imagegen/daemon/setup 和 standalone/Autoplan mode fork散文。
- `bin/parax-design.ts`：薄 CLI dispatch。
- `lib/design-artifact.ts`：run/session/feedback/approved schema、路径和原子文件规则。
- `lib/design-board.ts`：自包含 board HTML 与输入校验。
- `lib/design-daemon-state.ts`：state、lock、PID/version identity。
- `lib/design-daemon-client.ts`：ensure/publish/status/stop client。
- `lib/design-daemon.ts`：HTTP endpoints 与 board registry。

扩展现有文件至少包括：`bin/parax-codex.ts`、`bin/parax-review-log.ts`、`lib/plan-artifact.ts`、resolver 注册表、tasks/report/dashboard/Autoplan voice rules、Autoplan template、plan-eng-review、plan-case、implement、review、ship 的模板和生成产物、`llms.txt`、技能完整性/预算/基线清单。2026-08-22 实施前动态构建实际发现 21 个技能；新增后是 22 个。`CLAUDE.md` 和 `.notes` 中仍声称“全部 19 个”的文字已经过期：描述当前事实的要更新，历史例子中单纯表示当时数量的记录不随意改写。

Claude section 继续生成 STOP+Read 指针；Codex 继续内联同一 section 模板；未知/残留 placeholder 构建失败；两个 host 都跑 dry-run freshness。代码放已有 bin/lib runtime，通常不改 host symlink 清单。

禁止：把 daemon、HTML、schema、Codex parser 全塞进一个大文件；在 Autoplan 复制七遍正文；手改生成文件不改 tmpl；新增流水账注释；固定字符串/技能散文写中文；顺手清理无关代码。

## 11. 测试方法和文件计划

实现必须先红后绿。先完整参考 gstack：`design/test/auth.test.ts`、daemon discovery/state、daemon、serve、feedback roundtrip、gallery、retry-after，以及全部 plan-design paid E2E。借它的测试类型，不复制其缺口：gstack 标准 test 不含 design/test、真实图片主链未覆盖、旧 E2E 主动 skip AskUserQuestion、quality check fail-open。

建议新增/扩展测试文件：

- `test/plan-design-review-contract.test.ts`：standalone/Autoplan文字合同、七项检查、no UI、无 persona/expert/viewpoint、plan-case boundary。
- `test/plan-design-review-build.test.ts`：tmpl/resolver/section/manifest、Claude pointer、Codex inline、metadata、无残留 placeholder、22 技能完整性。
- `test/plan-design-review-autoplan.test.ts`：固定 Phase 0..4、UI conditional、skipped marker、phase order、最终门写入时机、no plan-case。
- `test/design-artifact.test.ts`：run ID、路径、schema、media type、atomic writes、resume states、旧 run 隔离。
- `test/design-board.test.ts`：A/B/C、评分/评论/regenerate/remix/submit、HTML 自包含、revision/token。
- `test/design-daemon-state.test.ts`：state/lock/PID identity/version/stale lock/atomic state。
- `test/design-daemon.test.ts`：health、publish、多 board、上限、reload、shutdown、idle、path/Host/Origin/body boundary。
- `test/design-feedback-roundtrip.test.ts`：真实子进程 HTTP 往返，pending→regenerate→new revision→submit→feedback，旧 tab 冲突。
- `test/codex-imagegen.test.ts`：fake NDJSON `PARAX_IMAGE_SAVED`、无/multiple path、认证优先级、auth/version/timeout、无 mtime fallback、无 HTTP API fallback、Codex host 不自调。
- `test/design-task-aggregation.test.ts`：design+eng 最新 run、全局 T 编号、exact dedupe、零任务 sentinel、损坏行降级。
- `test/plan-design-review-consumption.test.ts`：plan marker/Approved Mockups唯一性、eng/CASE run identity、implement/read image、missing image、ship informational。
- `test/plan-design-review-prose-commands.test.ts`：从生成散文抽 Bash 送真实子进程，不把“读过”和“另跑命令”算同一链。
- `test/skill-e2e-plan-design-review.test.ts`：付费 standalone 行为。
- `test/skill-e2e-autoplan-design.test.ts`：付费 Autoplan UI/no-UI、interruption/recovery。

必须迁移现有 Autoplan chain、interruption/recovery、phase observer、ledger completeness、task emit/aggregate、report/dashboard、model inheritance、artifact handoff、required-reads、parity baseline 和 skill count测试；不能只新增孤岛测试。

### 11.1 免费场景矩阵

- required-plan：唯一计划、多计划、无计划 inline `/plan` 恢复、无计划 stop。
- UI scope：明确 UI、明确后端、前端代码但无用户体验变化、设计系统变化、误判防守。
- `DESIGN.md`：存在并读取；不存在仍完成；不得自动创建。
- imagegen：A/B/C成功；单张失败；全失败降级；saved_path越界/缺失/多值；真实媒体扩展名。
- image inspection：pass、fail→regenerate、unchecked；Transcript 必须有真实图片 Read/view call。
- board/daemon：首次启动、复用、两个 board、两个会话同时启动、版本不匹配、daemon崩溃、active board上限、idle/stop/restart。
- feedback：pending、remix、regenerate、submit、旧 revision、重复 submit、畸形/超大 payload、路径穿越、恶意 sourceDir。
- artifacts：唯一 run、同日同 screen两次、图片后中断、feedback后中断、approved后plan未写、plan后ledger未写、最终恢复。
- plan：Approved Mockups唯一、screen upsert、task/report/CASE顺序、完整 plan-replace失败不改原文件。
- tasks：design only、eng only、两者合并、重复任务、重复ID、最新零任务覆盖旧任务、坏行不清空计划。
- ledger/report：standalone row、Autoplan row、no UI无row、C/D/E无row、visual unavailable/unchecked、Design report row、unresolved汇总。
- staleness：design后eng未重跑、design后CASE未重跑、Autoplan正确顺序、设计override回Phase2/3、missing mockup。
- boundaries：Autoplan有/无UI固定marker，plan-case永远不读不写，Autoplan不写 REPORT，standalone design写REPORT。
- headless/spawned：无人不批准，测试注入必须走生产HTTP，不在prompt里直接说“假装用户选B”。
- mutation：每个核心守卫先断言锚点唯一、变异到达生成产物、守卫真失败、finally还原并核对git status。

### 11.2 付费 periodic 场景

每条单独运行并显示进度：

1. 当前会话模型 standalone UI plan：真实读skill/section、生成/检查、七项审查、计划/ledger/report消费。
2. 真实 Codex `$imagegen` 一张图：只用临时 CODEX_HOME symlink，核对真实 auth mtime前后不变，保存真实 NDJSON trace和saved_path证据。
3. UI Autoplan：Phase1→Phase2 design→Phase3 eng→Phase4 final；design row `via:"autoplan"`，plan-case不存在。
4. no-UI Autoplan：Phase2 skipped，无图片/board/task/设计row，Phase3/4正常。
5. 图片不可用：文字七项继续，visual unavailable，不假通过图片。
6. 中断恢复：图片后、board feedback后、Phase2 complete后、Final Gate前；重跑不重复批准、不写提前ledger。
7. 行为歧义判官：技术七项完整、无人物/专家/视角角色、board反馈与Final Gate职责不混、Autoplan不写REPORT。

Claude 付费模型调用继承当前路由，除非操作者显式设置 `PARAX_EVALS_MODEL`；真实 Codex 场景使用本机 Codex 官方 provider 和现有认证，不把 Codex 重定向到 Claude 的 CC Switch。两类场景都不在测试中写死真实模型 ID。不并发付费 E2E 与真实工作树编辑。Codex 声称执行命令不算证据，必须有工具/adapter trace。

### 11.3 2026-08-23 最终验证结果

- 完整免费门：`2851 pass / 173 skip / 0 fail`，3024 tests、269 files、10597 assertions，183.25 秒。
- `eslint .`、`tsc --noEmit`、`bun run skill:check` 均退出 0；Claude 为 22 skills + 11 sections，Codex 为 18 skills / 37 files，两个宿主 dry-run 与模板一致。
- 无 UI Autoplan 完整真实代理链：当前继承路由 `gpt-5.6-sol`，Phase 0→1→2 skipped→3→4 全部按序出现，38 个工具调用，574.87 秒，最终只有 plan-review、plan-eng-review 和两条对应 voice row；无 design/CASE 副作用。
- Autoplan 中断恢复：Phase 2 标记处停止后 ledger 为空；同一隔离项目重跑到 Phase 4 后再写完整 review/voice rows。两个阶段分别 245 秒与 515 秒，总计 760 秒，`1 pass / 0 fail`。
- standalone no-UI 与 post-publication recovery 的既有真实代理结果保持通过；本轮生产改动仅规范 Codex 子进程认证环境，未改这两条业务路径。
- 本机 Codex active provider 已从 CC Switch 恢复为内置 `openai`，`codex login status` 为 ChatGPT；当前 `CODEX_API_KEY`/`OPENAI_API_KEY` 均未设置。CC Switch v3.20.0 的 Codex per-app takeover 已通过其受支持 UI 开关关闭，数据库最终为 Claude `enabled=1`、Codex `enabled=0`，本地路由仍监听 `127.0.0.1:15721` 服务 Claude。真实普通 Codex adapter 评审通过 `1 pass / 0 fail`、12 assertions、26.09 秒，真实 auth mtime 未变化。
- 生产 `parax-codex.ts imagegen` 通过官方 Codex Pro 登录生成 `password-recovery-ui.png`：611779 字节，PNG magic bytes 正确，唯一 `PARAX_IMAGE_SAVED` 路径位于指定 run 目录，adapter 返回 `status:"ok"`，真实 auth mtime 前后相同。没有 parax HTTP API、API key 或固定图片模型 fallback。
- 七项设计语义通过当前 Claude 路由的真实 LLM 分层验证：7 个短、非流式、有界调用按生产 `review-sections.md` 顺序执行，每项读取规范决策账本和完整前序段落，确定性组装 living plan；第 8 个独立调用按七项逐项判定。结果 `1 pass / 0 fail`、249 assertions、887.80 秒。全部调用继承 `gpt-5.6-sol`，没有固定 provider model、fail-open 或 skip。
- UI Autoplan 完整真实图片链通过：Claude 主代理继承 `gpt-5.6-sol`，Phase 0→1→2 design→3 eng→4 final 顺序完整；production Codex imagegen 生成真实 PNG，当前宿主 Read 检查并记录 visual pass，comparison board 发布后测试操作者通过生产 loopback HTTP endpoint 提交 A 反馈，runtime 写入 `feedback.json`、`approved.json` 和一行 Approved Mockups；Phase 3 与最终 plan/design/eng rows 消费同一 design review ID 和 image run ID，无 CASE。结果 `1 pass / 0 fail`、45 assertions、1105.35 秒；共享边界报告和硬断言确认真实 auth mtime 不变，finally 强制停止测试 daemon。
- 关闭 CC Switch Codex takeover 后再次运行生产 imagegen 验证官方路径：adapter 返回 `status:"ok"`，生成 `verification-checkmark.png` 911069 字节，PNG magic bytes 为 `89504e470d0a1a0a0000000d`，0 malformed lines，真实 auth mtime 不变；`model_provider="openai"`、active custom base 为空、`codex login status` 仍为 ChatGPT。CC Switch 关闭 takeover 时确实恢复了过时的 Codex config 备份，执行过程检测到该事实后原子恢复关闭前的完整官方配置，避免丢失新加入的 desktop/plugin/project 设置。

---

## 12. 自审发现并已修正的方案问题

1. 先前说 daemon state 放 repo-local `.parax`：撤销。它与 parax plan-mode只写计划和 `~/.parax` 的边界冲突；最终放项目状态桶。
2. 先前说 Autoplan完成后写 REPORT：错误。现有 Autoplan明确不写 REPORT；只写ledger，standalone后续重画。
3. 先前目录树漏了 Autoplan restore point、question-log 和既有项目产物：已补。
4. 条件插入设计阶段会破坏固定Phase2/3恢复：改为固定Phase0..4，no UI也发skipped marker。
5. board选择与Final Gate职责不清：board负责设计输入/图片批准，Phase4负责整份计划批准；设计override必须回跑Phase2/3。
6. design+eng会产生重复T1：最终聚合统一编号。
7. 空task文件无法压过旧非空run：改phase-complete metadata sentinel。
8. standalone design发生在eng/CASE后会留下陈旧下游证据：增加design run identity覆盖检查，不恢复全计划fingerprint。
9. 重跑可能重复Approved Mockups/读旧图片：增加唯一section helper、run ID、board revision和明确approved image_file。
10. 绝对本机路径和跨机器缺图：使用tilde状态路径并显式MISSING_MOCKUP；本轮不假装完成资产同步。
11. `codex_reviews`开关会误拦imagegen：imagegen独立subcommand，不受评审第二声音开关控制。
12. gstack fail-open图片检查、同日目录、旧board 409复用、`/tmp` session、approved schema缺path、标准test漏design/test、E2E绕过AUQ均列入反向测试，不复制。

## 13. 执行与提交纪律

- 当前工作树已有无关改动；不得reset、clean、覆盖或顺手修。实现前记录基线，逐个文件读取后再Edit。
- 不使用worktree，除非用户明确要求。不得直接调用Agent/subagent，除非用户明确要求。
- 临时脚本和记录放 `$CLAUDE_JOB_DIR/tmp`；真实可保留方案在本文件。
- bin smoke必须隔离HOME；daemon测试必须隔离HOME/PARAX_STATE_ROOT并清进程。
- 先测试红，再最小生产修改，再目标测试、免费gate、构建dry-run、必要付费单场景。
- 源码固定字符串、技能散文、模板、测试名和断言消息不新增中文；TS注释可中文但只解释当前行为，禁止日期/调查/修复流水账。
- 每个changed line可追到本文一条需求；不新增未要求的gallery、taste profile、diff、evolve、design-to-code等旁支。
- 不提交前必须完成全量验证和双声/语义检查；只逐文件`git add`本任务文件，不`git add <目录>`。用户要求提交/推送时才做；push不进管道并独立核对origin/main SHA。
- 不修改本机已安装旧parax；所有测试针对checkout/隔离fixture。

## 14. 实现顺序

1. 先补静态合同、动态构建和Autoplan条件阶段的失败测试。
2. 补artifact/task/review schema和production helper失败测试。
3. 实现design artifact与Codex imagegen adapter，跑fake trace测试。
4. 实现board/daemon/state/client和HTTP roundtrip、安全、清理测试。
5. 完成standalone skill模板/section/resolver及host build。
6. 接入Autoplan固定Phase2、任务/ledger/最终门、interruption recovery。
7. 接入plan-eng-review、plan-case、implement、review、ship消费者及设计run identity。
8. 跑免费gate、守卫变异、散文bash、all-host dry-run、预算基线。
9. 在无工作树编辑并发时，按单场景运行真实Codex imagegen和付费agent行为。
10. 复读本文逐条勾销，完成最终自审后才提交。

## 15. 变更记录

- 2026-08-22：完成gstack全链读取与parax现有合同复核；记录最终方案、自审修正、测试矩阵和执行纪律。
- 2026-08-22：第一批 32 条 skill/Autoplan/task/ledger/report 合同测试全绿；Claude 构建为 22 skills，Codex 构建为 18 个受支持 skills。完整免费门在待迁移旧合同下为 2707 pass / 65 fail / 167 skip，失败已逐项登记，不能当成最终验证通过。
- 2026-08-22：完整读取 gstack `design/src` 19 文件和 `design/test` 9 文件（7333 行索引，核心 runtime/test 再逐文件全文复读），先写 5 个 runtime/daemon 红测，结果 0 pass / 5 fail（五个生产模块均尚不存在）。
- 2026-08-22：受控真实 Codex `$imagegen` 初步探针成功。8 条 NDJSON 只有 `thread/turn/item` 事件；没有 image event、`saved_path` 或 `output_path` 字段。图片精确路径由最后一条 `item.completed/agent_message` 返回，真实文件生成于隔离仓库。adapter 合同因此改为自己要求并解析唯一 `PARAX_IMAGE_SAVED=<absolute-path>` 标记，仍禁止 mtime 和命令文本猜测。该次后台输出没有保留 auth 前后值，不能作为凭据不变的正式证据。
- 2026-08-22：正式 adapter 探针在当前路由进入内置 `image_gen__imagegen` 后返回 HTTP 404；未生成图片。临时 `CODEX_HOME` 的 auth 软链前后 mtime/size 逐值相同，证明没有改写真实凭据。当前产品按 `visual_status:"unavailable"` 走文字审查，不使用 API fallback。
- 2026-08-22：无 UI Autoplan 付费完整链通过 Phase 0→4（574.87 秒），Phase 2 中断后重跑到 Phase 4 的恢复场景通过（245 + 515 秒）；最终 ledger 时机、无设计副作用和 plan-case 边界均由真实产物断言确认。
- 2026-08-22：全量免费门最终为 2839 pass / 171 skip / 0 fail；lint、typecheck、skill-check、Claude/Codex dry-run 全绿。七项独立语义判官当日仍未取得有效通过结果，失败实验已完整回退并明确列为 concern。
- 2026-08-23：七项语义改为 7 个有界生成调用加 1 个独立判官，并通过 `1 pass / 0 fail`；真实 UI Autoplan Phase 0→4 与 unavailable-image 降级通过 `1 pass / 0 fail`。新增 Codex auth 边界报告后，最终免费门为 2847 pass / 173 skip / 0 fail，lint、typecheck、skill-check 和双宿主 dry-run 全绿，交付状态更新为 DONE。
- 2026-08-23：核准 Claude 与本地 Codex 的 provider 边界：Claude 继续走 CC Switch，本地 Codex 恢复官方 `openai` provider；adapter 将认证优先级落实到真实子进程环境。真实 Codex 评审、真实 PNG imagegen、comparison board、生产 HTTP feedback、批准、Approved Mockups 和 UI Autoplan Phase 0→4 全链均通过；最终免费门更新为 2851 pass / 173 skip / 0 fail。
- 2026-08-23：通过 CC Switch v3.20.0 受支持的 per-app UI 开关关闭 Codex takeover，保留 Claude takeover；检测并防止其旧备份覆盖当前 Codex Desktop/plugin/project 配置。关闭后官方 `openai` provider、ChatGPT 登录和真实 auth mtime 均保持不变，生产 imagegen 再次生成并验证真实 PNG。
