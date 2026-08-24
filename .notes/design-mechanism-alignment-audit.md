# Design 机制对齐审计

> 状态：只读审计完成；后续确定方案见 `.notes/design-workflow-proposal.md`，浏览器与 Pretext 核准证据见 `.notes/design-browser-pretext-audit.md`。尚未开始生产实现。
>
> 审计日期：2026-08-24。
>
> 判据：按业务动作配对，覆盖骨架、机制、业务接线、产物、动态构建和验证方法；不按文件名猜，不把角色/人物/视角当成要迁移的机制。

## 1. 完整读取账本

### gstack

本轮完整读取 86 个 source-of-truth 或直接业务调用/验证文件，共 31,770 行、1,487,111 bytes，聚合 SHA-256：

```text
accf9f8e4f0eb55988aa36bce7022d38f1a26371724258cf09ef1d28696ade91
```

分层范围：

- 设计引擎源码：`design/prototype.ts`、`design/src/*.ts`，20 文件、4,586 行；
- 设计引擎/浏览器板/taste 测试：`design/test/*.ts`、`browse/test/compare-board.test.ts`、`test/taste-engine.test.ts`，11 文件、3,506 行；
- 五个设计 Skill 的模板、sections、manifest 和 Pretext vendor：10 文件、2,314 行；
- 共享 resolver、生成器、发现器、build/setup、taste CLI、design checklist：14 文件、5,414 行；
- Autoplan、Review、Ship、office-hours 和根路由调用方：10 文件、6,010 行；
- 设计付费 E2E、生成/section/路由/touchfiles/coverage 守卫：18 文件、8,432 行；
- 架构与设计工具说明：3 文件、1,508 行。

生成后的 `SKILL.md` 也在前序完整搜索中与模板/sections 对照过；上面的 86 文件统计只保留 source-of-truth，避免把同一正文重复计数。

### ParaX

完整读取当前设计运行时、`plan-design-review`、所有下游消费者、动态构建/安装/注册表和设计测试，共 48 个唯一文件、12,998 行、586,817 bytes，聚合 SHA-256：

```text
69db7e001af6269bd88ad856a2b42a657c14a211f7ec17a966777c2540f19d67
```

本审计没有修改 design 生产代码。

## 2. gstack 的真实业务，不按技能名字猜

### 2.1 `design-consultation`

业务动作是建立项目设计系统，不是评审某一份 Plan。

真实流程：读取产品和现有设计上下文，询问偏好，可选研究，提出完整设计系统方案，按需生成视觉方向并收集反馈，最后形成 `DESIGN.md`。

它有两种产物路径：

- 非 plan mode：用户确认后写业务仓库根目录 `DESIGN.md`；`design-consultation/sections/proposal-and-preview.md.tmpl:210-289`。
- plan mode：不直接写根目录文件，而是在当前 Plan 写入 `## Approved Design Direction` 和 `## Proposed DESIGN.md`，声称实现时再落成根目录文件；`:160-216`。

后一个“实现时再写”在 gstack 内没有确定性的 implementation Skill 消费者，是散文交接，不是完整机器接线。ParaX 若迁移，不能照抄成无人消费的 Plan section。

### 2.2 `plan-design-review`

业务动作是开发前评审一份已经存在的 UI Plan。Standalone 和 Autoplan inline 都支持。

- Autoplan 在检测到 UI scope 后读取并完整执行它：`autoplan/SKILL.md.tmpl:195-211`、`:401-474`。
- 它读取 Plan、可选 `DESIGN.md`、`TODOS.md`、现有 UI 模式和历史评审；`plan-design-review/SKILL.md.tmpl:139-179`。
- 有 UI 且设计引擎可用时，默认先生成视觉方案，再进入七项设计检查；`:188-255`。
- Plan 中会记录批准的 mockup 和设计复核结果；`plan-design-review/sections/review-sections.md.tmpl:119-151`。
- 无 `DESIGN.md` 时只推荐 `design-consultation`，不阻塞评审；`plan-design-review/SKILL.md.tmpl:174-176`。
- 它只推荐 `design-shotgun`、`design-html` 和实现后的 `design-review`，不自动调用这些独立 Skill；`plan-design-review/sections/review-sections.md.tmpl:139-214`。

### 2.3 `design-shotgun`

业务动作是独立视觉探索，不是 Plan 评审。

- 可 standalone；也定义了被别的 Skill 传入 `_DESIGN_BRIEF` 后跳过重复采集的嵌套入口；`design-shotgun/SKILL.md.tmpl:91-93`。
- 读取 `DESIGN.md`、历史 `approved.json` 和 `taste-profile.json`；先提出 N 个明显不同的文字方向，用户确认花费后并行生成；`:943-1194`。
- 通过比较板收集选中项、评分、评论、regenerate/remix；`:1217-1330`。
- 写 `approved.json`，更新 taste profile；standalone 时推荐继续 `design-html` 或保存到 Plan；`:1330-1364`。

`plan-design-review` 和 `design-consultation` 会复用 `{{DESIGN_SHOTGUN_LOOP}}` 这段共享机制，但这不等于自动调用 `/design-shotgun`。共享 resolver 在 `scripts/resolvers/design.ts:833-1034`，注册在 `scripts/resolvers/index.ts:66-70`。

### 2.4 `design-html`

业务动作是把批准图片、Plan 或文字描述变成一个可运行的设计原型，不是业务应用实现。

- Standalone 入口；自动检测 `approved.json`、Plan/设计评审 variants、`DESIGN.md` 和既有 `finalized.html`；`design-html/SKILL.md.tmpl:79-145`。
- 每次只做一个页面；写 `~/.gstack/projects/$SLUG/designs/<screen-date>/finalized.html`，也允许写同目录的 framework 文件；`:351-382`。
- 启动本地预览，使用浏览器截图复核和用户迭代；`:540-553`。
- 写 `finalized.json`；`:554-576`。

`finalized.json` 在当前 gstack 全库只有写入方，没有确定性读取方，也没有测试。这是现有上游的 producer-only metadata，ParaX 不能不加消费者就照抄。

vendored `design-html/vendor/pretext.js` 为 30,602 bytes 的压缩文件，无文件头、无版权或许可证声明。后续核准已确认其上游为 Cheng Lou 的 `@chenglou/pretext`、MIT 许可证，证据和版本判断见 `.notes/design-browser-pretext-audit.md`。ParaX 可以使用，但必须携带上游 MIT notice，不能照抄 gstack 那个无 notice 的 vendor 文件。

### 2.5 `design-review`

业务动作是实现后的真实页面视觉审查和修复。

- Standalone；要求干净工作树；使用 `$B` 浏览器和可选 `$D` 设计工具；`design-review/SKILL.md.tmpl:61-89`、`:304-312`。
- 读取 `DESIGN.md`，从真实页面提取实际设计系统，必要时经用户批准写回 `DESIGN.md`；`:830-832`、`:1276-1301`。
- 浏览真实页面、保存响应式截图、生成报告，修复源码，一项问题一个提交，重新截图复核并按需补回归测试；`:1099-1101`、`:1234-1312`、`:1814-1917`。
- 完整报告写在 `~/.gstack/projects/$SLUG/designs/design-audit-<date>/`，另写一行 pointer；`:1920-1930`。
- 更新已有 `TODOS.md`；`:1950-1955`。

`qa` 不会自动调用它；`review` 只把视觉问题路由给它；Ship 也只推荐，不自动运行完整 `/design-review`。

### 2.6 `design-review-lite`

不是 Skill。它是 `scripts/resolvers/design.ts:28-120` 生成并内联到 Ship review army 的静态前端检查。

- 前端 diff 才运行；
- 读取 `DESIGN.md` 和完整改动文件；
- 机械问题进入 Ship 的 Fix-First，视觉判断只提示 `/design-review`；
- 写 review log 的类型名 `design-review-lite`：`ship/sections/review-army.md:89-105`。

没有 `design-review-lite/SKILL.md`，用户不能单独调用。

## 3. gstack 设计引擎机制

### 3.1 CLI 命令

`design/src/commands.ts:12-85` 注册：

```text
generate     单张 mockup
variants     N 个变体
iterate      按反馈迭代
check        图片与 brief 质量检查
compare      生成比较板
diff         两张图视觉差异
evolve       从现有截图生成改进方向
verify       mockup 与真实页面截图比对
prompt       从图片生成实现提示
extract      从图片提取设计语言
gallery      设计历史画廊
serve        托管比较板并收反馈
daemon       daemon status/stop
setup        OpenAI key 设置与 smoke test
```

实际 dispatch 在 `design/src/cli.ts:124-343`。图片生成/视觉分析直接走 OpenAI API，auth 优先 `~/.gstack/openai.json`，再看 `OPENAI_API_KEY`；`design/src/auth.ts:1-136`。

ParaX 当前没有复制这套认证，Claude 侧通过本机 Codex `$imagegen`，Codex 宿主直接用自身 `$imagegen`；这是经过验证的宿主适配，不是缺口。

### 3.2 会话和持久化

设计 engine 有两套状态：

- 设计 session：`design/src/session.ts` 管 `.design-session.json`，供 generate/iterate 和 memory 使用；
- 比较板 daemon：`design/src/daemon-state.ts` 管 state/lock/log，`design/src/daemon.ts` 管 board 的 serving/regenerating/done 状态、feedback/reload/shutdown。

比较板写 `feedback.json` 或 `feedback-pending.json`；设计 Skill 读取后继续生成或批准。`approved.json` 是选定方向的跨 Skill 产物，`design-html`、gallery、后续 shotgun 和 taste migration 都会读取。

`taste-profile.json` 由 `bin/gstack-taste-update` 读写，保存 fonts/colors/layouts/aesthetics 四维偏好、最多 50 个 session，并执行衰减、迁移和冲突检测。

### 3.3 ParaX 当前已具备的同类机制

ParaX 已有：

- run identity、状态、图片媒体校验和原子复制：`lib/design-artifact.ts`；
- 多图比较板和结构化 feedback：`lib/design-board.ts`；
- localhost daemon、状态文件、锁、PID/命令行身份、版本健康检查、随机端口、token、body limit、stale revision 和 idle shutdown：`lib/design-daemon*.ts`；
- CLI create/import/render/publish/approve/status/stop：`bin/parax-design.ts:26-280`；
- Claude/Codex 双宿主 imagegen：`scripts/resolvers/gen-plan-design-review.ts:4-72`、`bin/parax-codex.ts:351-657`；
- Plan 内唯一 `Approved Mockups` section 和 run marker：`lib/plan-artifact.ts:5-8`、`:197-248`；
- Autoplan → plan-eng-review → plan-case → implement 的精确 design run 身份传递；`skills/autoplan/SKILL.md.tmpl:303-438`、`skills/implement/SKILL.md.tmpl:107-197`。

当前 CLI 在 `bin/parax-design.ts:126-133` 强制 `DESIGN_PLAN`，因此只支持 plan-bound 运行。这是当前边界，不应在方案前擅自改成 optional；是否扩展要由确认后的 standalone 业务合同决定。

## 4. 产物生产/消费审计

| 产物 | gstack 生产者 | gstack 消费者 | 当前判断 |
|---|---|---|---|
| 根目录 `DESIGN.md` | design-consultation 非 plan mode；design-review 经用户批准 | plan-design-review、design-shotgun、design-html、design-review、Ship lite、Autoplan design phase | 有真实消费链 |
| Plan `## Proposed DESIGN.md` | design-consultation plan mode | 只靠“实现时写出”的散文承诺 | 上游没有确定性消费者，不能照抄 |
| Plan `## Approved Design Direction` | design-consultation plan mode | 隐含给后续实现/设计使用 | 消费没有机器身份约束 |
| variant PNG | design engine / Skill | 比较板、批准、设计检查、design-html、用户 | 有消费链 |
| `feedback.json` | 比较板 HTTP | 调用 Skill | 有真实 round-trip |
| `feedback-pending.json` | 比较板 HTTP | regenerate/remix loop | 有真实 round-trip |
| `approved.json` | consultation/plan-design-review/shotgun | shotgun history、taste、gallery、design-html | 有消费链，但 schema 由 shell 手写，较松散 |
| `taste-profile.json` | gstack-taste-update | consultation/shotgun shared resolver | 有消费链 |
| `finalized.html` | design-html | 用户、浏览器、后续 design-html evolve | 有终端效果和后续读取 |
| `finalized.json` | design-html | 无 | producer-only，不应原样复制 |
| design audit report/screenshots | design-review | 用户、后续审计 pointer | 有终端效果 |
| design review log | plan-design-review、design-review-lite、Ship | review dashboard/Ship | 有消费链 |
| `TODOS.md` 设计事项 | plan/design/full review | 多个规划、评审、Ship、Retro Skill | 跨流程共享 backlog |
| ParaX `Approved Mockups` + run marker | plan-design-review | plan-eng-review、plan-case、implement；review/ship 信息展示 | 当前已有精确生产消费链 |

## 5. 动态构建和安装

### gstack

- `scripts/discover-skills.ts` 动态发现根和一级 Skill 模板，并发现 `<skill>/sections/*.md.tmpl`；
- `scripts/gen-skill-docs.ts:644-683` 解析 resolver/section，占位符注册在 `scripts/resolvers/index.ts:40-70`；
- 设计共享 resolver 集中在 `scripts/resolvers/design.ts`，包括 methodology、hard rules、outside voices、setup、shotgun loop、taste profile 和 Ship lite；
- `scripts/build.sh:27-34` 生成全部 Skill 后，把 `design/src/cli.ts` 编译成 `design/dist/design`，写 `.version` 并设可执行位；
- `setup:401-414` 在 Apple Silicon 为 design binary 做 ad-hoc codesign；
- `scripts/proactive-suggestions.json:61-68` 提供 design-html/design-review 路由，其他设计 Skill 也由 catalog trim 生成路由；
- section、resolver、generated output、routing、touchfiles 均有静态完整性守卫。

确认的上游构建缺陷：`setup:378-386` 的 `NEEDS_BUILD` 只检查 `browse/src`、browse binary、package.json 和 lockfile，不检查 `design/src` 或 `design/dist/design`。因此只改 design 源码时，已有 browse binary 可能让 setup 跳过整次 build，留下陈旧 design binary。`test/setup-codesign.test.ts` 只证明 codesign 列表包含 design binary，没有测试 design 源码触发重建。

### ParaX

- `scripts/gen-skill-docs.ts:227-231` 动态发现技能；`:332-355` 生成 Claude/Codex 产物；
- `scripts/resolvers/index.ts` 显式注册 resolver；
- `setup.ts:119-147` 自动发现安装技能；
- runtime 已包含 `bin/lib/scripts/skills`，现有 design runtime 不需要新增顶层 `design/`；
- 新 Skill 仍必须进入 behavior registry、resolver coverage、touchfiles、section manifest、consumer matrix 和生成产物检查；自动发现不能替代这些守卫。

## 6. gstack 如何验证，以及它没验证什么

### 已有的好方法

1. **真实 daemon/HTTP**：`design/test/daemon*.test.ts` 覆盖进程启动、attach、stale PID/state、版本冲突、并发锁、shutdown、idle 和真实 feedback round-trip。
2. **真实浏览器比较板**：`browse/test/compare-board.test.ts:81-315` 用 Playwright 点击 pick/rating/comment/submit/regenerate，检查结构化 JSON 和状态变化。
3. **真实子进程**：`test/taste-engine.test.ts` 在隔离 `GSTACK_STATE_DIR` 下执行 `gstack-taste-update`，验证 schema、衰减、session cap、迁移、冲突和坏输入恢复。
4. **动态构建守卫**：`test/gen-skill-docs.test.ts` 动态发现模板，检查 placeholder、dashboard、review chaining 和生成输出；section/loading/order、resolver entry、touchfiles 和 coverage matrix 另有守卫。
5. **付费 Skill E2E**：`test/skill-e2e-design.test.ts` 验 design-consultation 生成 `DESIGN.md`、已有系统更新、研究和 preview；plan-design-review 验 plan mode 和无 UI 分支。
6. **LLM judge**：`test/skill-e2e-design.test.ts:18-149` 对生成 `DESIGN.md` 做字体、颜色、spacing 和避免 AI slop 的语义判断。
7. **finding 数量/下限/plan-mode**：专门 E2E 防止模型静默少做设计检查。

### 确认的上游验证缺口

- `design-html` 没有 dedicated 行为 E2E；`finalized.html/finalized.json` 没有读写消费测试。
- `design-review-lite` 在 `test/` 中零字面命中，没有行为测试。
- `design-review` 的付费修复用例只断言 exit reason，`test/skill-e2e-design.test.ts:564-599` 没有断言真的发现问题、改代码、截图复测或提交。
- design engine 的 `iterate`、`evolve`、`diff`、`verify`、`prompt`、`extract` 没有对应函数级直接测试；部分词在 daemon/setup 测试中的命中不是该命令的行为证据。
- `finalized.json` 无消费者且无测试。
- Plan mode 的 `Proposed DESIGN.md` 没有确定性 implementation consumer 测试。
- design-consultation 的 judge 异常会 `defaulting to pass`：`test/skill-e2e-design.test.ts:136-149`，付费语义门在 judge 故障时会静默放行。
- gstack 的 generated/setup 守卫没有覆盖“只改 design/src 必须触发 rebuild”。

ParaX 迁移时应复用 gstack 的真实 daemon、浏览器 DOM 操作、真实子进程、动态完整性和 LLM judge 方法，但不能复制上面这些弱断言和空白。

## 7. 当前 ParaX 已验证的设计机制

当前测试包括：

- `test/design-artifact.test.ts`：run、媒体导入、approval、状态和路径；
- `test/design-board.test.ts`：自包含 board、submit/regenerate/remix、跨 run/stale revision/恶意 payload；
- `test/design-daemon*.test.ts`、`test/design-feedback-roundtrip.test.ts`：真实 daemon、并发启动、board 隔离、reload、版本冲突和 shutdown；
- `test/design-cli.test.ts`：CLI 参数和真实命令；
- `test/plan-design-review-prose-commands.test.ts`：从生成散文抽命令并送入真实子进程；
- `test/plan-design-review-consumption.test.ts:81-262`：Plan section/marker 唯一性、atomic staging、Autoplan/eng/CASE/implement/review/ship 身份传播；
- `test/plan-design-review-autoplan.test.ts`：固定 Phase 0-4、UI/no-UI、恢复和台账；
- `test/skill-e2e-plan-design-review.test.ts` 与 semantics E2E：standalone 行为和语义；
- behavior/resolver/touchfiles/section/consumer registries：新增机制自动进入覆盖清单；
- 真实 UI Autoplan E2E 已走生产 Codex imagegen 路径、比较板、反馈、批准和 identity 传播。

当前确定缺口是没有 `design-consultation`、standalone visual exploration、HTML prototype、实现后 full visual audit 和 Ship lite 这些业务动作。后续已确定增加四个用户 Skill，并把 Ship lite 保持为条件内联机制；入口、产物和实现边界见 `.notes/design-workflow-proposal.md`。

## 8. 进入方案阶段前的硬门

只有以下内容全部进入方案，才算对齐：

1. 每个保留业务动作的 standalone/inline/推荐入口与缺输入行为；
2. 去掉人物/角色/视角后保留同样的检查维度和决策门；
3. 每个产物唯一生产者、明确消费者、schema、身份、路径和重跑行为；
4. Autoplan、plan-case、implement、review、ship 的正确接线；
5. 生成器、resolver、sections、setup、npm、Claude/Codex 双宿主和安装产物；
6. 每个散文命令的真实执行测试；
7. daemon/反馈/图片/HTML/浏览器/代码修复的真实链路测试；
8. 静态守卫、守卫反向注入、完整性元守卫、付费 E2E 和 LLM judge；
9. 明确不迁移的 gbrain、iOS、完整 `$B` 等机制及其业务理由；
10. 不复制本审计点名的上游缺陷。

本审计的方案阶段已完成并记录；共享 `TODOS.md` 的只读审计和推荐合同也已完成，见 `.notes/todos-mechanism-alignment-audit.md`。下一步按两份合同拆成逐文件、逐测试的先红后绿正式实施计划并完成计划复核。
