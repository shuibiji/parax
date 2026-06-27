# implement skill adversarial audit r2 — 补充

**Date**: 2026-06-28
**Scope**: 第二轮深度对抗审计,聚焦第一轮(r2 journal gate)未覆盖的问题维度:
- PREAMBLE tier 3 完整注入内容的逻辑矛盾
- 跨 skill 合同不一致 (case.md → implement, autoplan → implement)
- 错误路径遗漏 & 静默失败
- 过度设计 (为不存在的东西设计的复杂流程)

---

## 新增逻辑/合同错误

### N18. LOCATE_PLAN glob 与真实文件结构不匹配 (critical)

- **File**: `scripts/generators/gen-locate-plan.ts:14` vs `scripts/e2e-walk.ts:45-60`
- **Producer**: `gen-locate-plan.ts` 生成 `ls ~/.parax/projects/<slug>/*-plan-*.md`
- **Reality**: e2e-walk.ts (唯一真实文件结构) 建立的是 `~/.parax/projects/<slug>/<plan-id>/plan.md` —— 子目录含 plan.md，非平铺 `.md` 文件
- **Evidence**: glob `*-plan-*.md` 匹配的是文件名，而实际 plan-id 格式为 `<user>-<branch>-<datetime>`(不含 `-plan-`)，且 plan.md 在子目录内
- **Effect**: implement 第一步的 locate 命令在真实文件系统上将返回 0 行，LLM 会误判 "No plan on branch" 而停止。即使 glob 意外匹配到了目录名，`ls` 不带 `-d` 列目录内容而非目录名，LLM 看到的会是 `plan.md case.md` 而非 plan id
- **Suggestion**: 改用 `ls -d ~/.parax/projects/<slug>/*/` 列目录名，或改用 `find` 按 `plan.md` 文件定位

### N19. implement allowed-tools 缺少 codegraph MCP 工具 (high)

- **File**: `SKILL.md.tmpl:10-15`
- **Evidence**: allowed-tools = `[Bash, Read, Write, Edit, Agent]`。Step 1.4 (`{{CODEGRAPH_PROBE}}`) 指令 LLM 使用 `codegraph_callers`/`codegraph_callees`/`codegraph_impact`/`codegraph_explore` MCP 工具
- **Effect**: 这些工具不在 allowed-tools 列表中，即使 MCP 服务已注册，Claude Code 的沙箱机制也会拒绝对它们的调用。LLM 尝试调用时会收到工具不存在的错误，然后 fallback 到 Glob+Read+grep。但这个 fallback 是静默的 —— skill 没有告警 "codegraph unavailable because your skill config blocks it"
- **Suggestion**: allowed-tools 加入 `mcp__codegraph__codegraph_explore`/`mcp__codegraph__codegraph_callers`/`mcp__codegraph__codegraph_callees`/`mcp__codegraph__codegraph_impact`，或者在 `{{CODEGRAPH_PROBE}}` 中注明 "这些工具需要 allowed-tools 声明后才能使用"

### N20. 无 arch-review 可跳过路径 —— 纯文档 plan 被死锁 (medium)

- **File**: `SKILL.md.tmpl:63-70`
- **Evidence**: gate 硬编码要求 `hasCleanArchReview: true`。不存在"此 plan 无代码不需要 arch-review"的分支。arch-review readiness check (`gen-arch-review-readiness-check.ts`) 也没有"非代码 plan 跳过"逻辑
- **Effect**: 一个不涉及代码的 plan（如纯设计文档、RFP 回复、调研报告）会永远卡在 implement 门口 —— plan-review clean 但 arch-review 从未跑（也不需要跑）
- **Suggestion**: plan.md 添加 `## Code Involved` 标记(或从 Premises/Constraints 推导)。若 plan 不含代码组件，`hasCleanArchReview` 门应被旁路

---

## PREAMBLE/skill body 矛盾 + 注入问题

### N21. TEST_FAILURE_TRIAGE 引用 `origin/<base>` 但 base 从未定义 (high)

- **File**: `scripts/generators/preamble/gen-triage.ts:11`
- **Line**: `git diff origin/<base>...HEAD --name-only`
- **Evidence**: implement skill 全程未提及 base branch 的概念，也无可信机制发现它是 `main`/`master`/`develop`。LLM 只能猜
- **Effect**: 若项目默认分支是 `develop` 而 LLM 猜 `main`，`git diff origin/main...HEAD` 将静默返回全量 diff(参照 ref 不存在时等价于 `git diff HEAD`)，所有测试失败被错误归类为 "in-branch"，触发不必要的 STOP
- **Suggestion**: 从 PREAMBLE bootstrap 增加一步 `base=$(git remote show origin | grep 'HEAD branch' | cut -d: -f2 | xargs)` 或在 triage 模板中写明 "若不确定 base，用 `git merge-base origin/HEAD HEAD` 取 fork point"

### N22. ANTI_SHORTCUT resolver 文件头声称注入 implement 但模板无占位符 (low)

- **File**: `scripts/generators/gen-anti-shortcut.ts:3` vs `SKILL.md.tmpl`
- **Evidence**: gen-anti-shortcut.ts 的 `@fileoverview` 写 "注入到 plan-review/arch-review/review/implement"。但 implement 模板不含 `{{ANTI_SHORTCUT}}` 占位符(只有自己的内联 anti-shortcut clause 在 :192-196)
- **Effect**: 无害(注入引擎不会调用无占位符的 resolver)。但注释说谎 —— 下次有人加了占位符，implement 会收到两份 anti-shortcut 文本
- **Suggestion**: 修正注释为 "注入到 plan-review/arch-review/review"，或 implement 模板删掉内联版本改用 `{{ANTI_SHORTCUT}}`

### N23. PRIOR_LEARNINGS 命令使用裸 `<query>` 参数但 implement 从未指定实际搜索词 (low)

- **File**: `SKILL.md.tmpl:46`
- **Line**: `bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-learning.ts search <slug> implement`
- **Evidence**: `implement` 作为 query 过于宽泛 —— 会召回所有 skill 字段为 `implement` 的经验(包括 "implement 阶段容易犯的错")，但也会漏掉与具体技术栈或问题域相关的经验(如 "react useEffect dependency" 的 pattern 型经验，skill 字段可能不是 "implement")
- **Effect**: 召回不全 —— LLM 被暗示只用 `implement` 搜索，但经验库的 skill 字段可能与 query token-matching 逻辑不强绑定
- **Suggestion**: 改为 "search `<slug>` with queries derived from the plan's approach, tech stack, and risk areas"

---

## 错误路径遗漏

### N24. journal gate 无"没有任何评审记录"的快路径 (re-confirm + detail)

- **File**: `SKILL.md.tmpl:56`
- **Evidence**: `cat ...-reviews.jsonl` 在空白分支上返回 "No such file or directory"。skill 对此无处理
- **Detail 补充**: 即使 cat 失败，LLM 也应认出"零记录 = 从未评审"。但 skill 不指导 LLM 如何区分 "cat 失败因为没文件" 和 "cat 失败因为权限/bug"。LLM 可能误判为系统问题而阻塞
- **Suggestion**: 显式处理: `if [ ! -f reviews.jsonl ]; then → BLOCKED: "没有评审记录"`

### N25. Step 2.1 dirty-tree STOP 不说 stash (low)

- **File**: `SKILL.md.tmpl:110-111`
- **Evidence**: "Commit it, or `git restore` to discard" —— 不提 stash。用户可能只想临时藏起改动而非提交或丢弃
- **Suggestion**: 加: "or `git stash` to shelve them temporarily"

### N26. Step 2.1 branch mismatch 只 warn 不 block——但后续 git log --grep 会静默失败 (medium)

- **File**: `SKILL.md.tmpl:118-119`
- **Evidence**: Mismatch → "soft warn ... then proceed only on the user's nod"。但若用户确认了错误的 branch/plan 配对，Step 2.2 的 `git log --grep "[<plan-id>]"` 可能找不到任何提交(因为 plan 是为另一 branch 写的，该 branch 的历史不含此 tag)，进度检测返回 "None covered → fresh implementation"，导致重复构建已完成的工作
- **Suggestion**: 确认后执行 `git log --grep "[<plan-id>]"` 做 sanity: 若 plan-id 中的 branch 段与当前分支不同且无匹配提交，应二次确认而非静默重新构建

---

## 过度设计 / 不必要复杂度

### N27. 双份 12 节验证 —— 同一 LLM 判据跑两次，但第二次在 design-hole 路径上有用 (design choice, not bug)

- **File**: `SKILL.md.tmpl:42-43` + `182-183`
- **Assessment**: 两次验证的触发条件不同(Step 0 = 入口，Step 2.3 = plan 被编辑后)。如果 Step 0 通过了，Step 2.3 只在 plan 被修改时触发(re-validate)。逻辑上独立，不算冗余 —— 但两者都无脚本支撑，同等不可靠
- **Suggestion**: (已在 r2 提出) 写 `parax-plan-validate.ts`

### N28. coverage table 的 `Confidence` 列无消费方 (over-design signal)

- **File**: `SKILL.md.tmpl:129-135`
- **Evidence**: Coverage table 含 `Confidence` 列(high/medium/low)，但 Step 2.2.4 只看 `covered/uncovered` 二值。Confidence 列从未被任何下游逻辑引用
- **Effect**: LLM 花费 token 填充了无人读取的列
- **Suggestion**: 若 Confidence 为 low 应阻止 claiming "covered"(已在 :136-138 的 prose 中暗示)，但未在表中/决策逻辑中结构化为规则

---

## 补充统计

| Category | Count (本轮新增) |
|----------|-----------------|
| Critical | 1 (N18) |
| High | 2 (N19, N21) |
| Medium | 2 (N20, N26) |
| Low | 4 (N22, N23, N25, N28) |
| Design note (not bug) | 1 (N27) |

**合计 r2 + supplement**: 17 (r2) + 10 (supplement) = **27 findings**

其中 unique critical: 5 (K1, K2, N5, N10, N18)
其中 unique high: 7 (K3, K4, N6, N9, N11, N19, N21)
