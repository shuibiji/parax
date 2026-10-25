/**
 * @fileoverview 登记业务问题的固定编号、所属 Skill、类别、安全分类和稳定选项键
 */

// 提问所属的业务类别
export type QuestionCategory = "approval" | "clarification" | "routing" | "cherry-pick" | "feedback-loop";

// 必须由用户亲自回答的是 one-way，其余是 two-way
export type DoorType = "one-way" | "two-way";

/**
 * 一道登记过的问题
 */
export interface QuestionDef {
    id: string;
    skill: string;
    category: QuestionCategory;
    door_type: DoorType;
    options?: string[];
    signal_key?: string;
    description: string;
}

// 登记表：键与 id 相同
const REGISTRY: Record<string, QuestionDef> = {
    // Plan 发布确认
    "plan-publication-approve": {
        id: "plan-publication-approve",
        skill: "plan",
        category: "approval",
        door_type: "two-way",
        options: ["accept", "revise", "restart"],
        description: "Approve the complete Plan for publication, revise it, or restart planning?",
    },
    // Plan 外部搜索许可
    "plan-search-permission": {
        id: "plan-search-permission",
        skill: "plan",
        category: "approval",
        door_type: "one-way",
        options: ["accept", "skip"],
        description: "Allow an external web search with generalized terms before planning continues?",
    },
    // Plan 前提确认
    "plan-premise-confirm": {
        id: "plan-premise-confirm",
        skill: "plan",
        category: "approval",
        door_type: "two-way",
        options: ["accept", "reject"],
        description: "Confirm the Plan premises, or reject them so the understanding is revised and the affected research redone?",
    },
    // 方案比较前的独立复核
    "plan-independent-review": {
        id: "plan-independent-review",
        skill: "plan",
        category: "approval",
        door_type: "two-way",
        options: ["accept", "skip"],
        description: "Run one independent review before comparing approaches?",
    },
    // Plan 方案选择
    "plan-approach-choose": {
        id: "plan-approach-choose",
        skill: "plan",
        category: "routing",
        door_type: "two-way",
        options: ["minimal", "ideal", "creative"],
        signal_key: "scope-appetite",
        description: "Choose the Plan approach: the smallest change, the best long-term design, or a reframed problem?",
    },
    // 需求评审范围模式
    "plan-review-mode": {
        id: "plan-review-mode",
        skill: "plan-review",
        category: "routing",
        door_type: "two-way",
        options: ["expand", "selective", "hold", "reduce"],
        signal_key: "scope-appetite",
        description: "Choose the requirement review scope mode: SCOPE_EXPANSION, SELECTIVE_EXPANSION, HOLD_SCOPE, or SCOPE_REDUCTION?",
    },
    // 需求评审单项扩展
    "plan-review-expansion-proposal": {
        id: "plan-review-expansion-proposal",
        skill: "plan-review",
        category: "cherry-pick",
        door_type: "two-way",
        options: ["accept", "defer", "skip"],
        signal_key: "scope-appetite",
        description: "Bring this single expansion proposal into the Plan, defer it, or skip it?",
    },
    // 独立复核挑战已确认前提
    "plan-review-premise-revise": {
        id: "plan-review-premise-revise",
        skill: "plan-review",
        category: "approval",
        door_type: "one-way",
        options: ["revise", "hold"],
        description: "The independent review challenges a confirmed premise: revise the premise or keep it?",
    },
    // 工程评审复杂度触发后的范围
    "plan-eng-review-scope-reduce": {
        id: "plan-eng-review-scope-reduce",
        skill: "plan-eng-review",
        category: "routing",
        door_type: "two-way",
        options: ["reduce", "hold"],
        signal_key: "scope-appetite",
        description: "The complexity check triggered: reduce the scope or keep it?",
    },
    // 工程架构问题
    "plan-eng-review-arch-finding": {
        id: "plan-eng-review-arch-finding",
        skill: "plan-eng-review",
        category: "approval",
        door_type: "one-way",
        options: ["fix-now", "defer", "accept-risk"],
        signal_key: "architecture-care",
        description: "Architecture finding: change the Plan now, defer it, or explicitly accept the current risk?",
    },
    // 工程评审普通测试缺口
    "plan-eng-review-test-gap": {
        id: "plan-eng-review-test-gap",
        skill: "plan-eng-review",
        category: "approval",
        door_type: "two-way",
        options: ["add-test", "defer", "skip"],
        signal_key: "test-discipline",
        description: "Ordinary test gap: add the test to the Plan, defer it, or skip it?",
    },
    // 工程评审 TODO 提案
    "plan-eng-review-todo-add": {
        id: "plan-eng-review-todo-add",
        skill: "plan-eng-review",
        category: "cherry-pick",
        door_type: "two-way",
        options: ["accept", "skip", "build-now"],
        description: "Engineering review TODO proposal: add it to TODOS.md, skip it, or build it in the current Plan?",
    },
    // 设计评审发现的问题
    "plan-design-review-fix": {
        id: "plan-design-review-fix",
        skill: "plan-design-review",
        category: "approval",
        door_type: "two-way",
        options: ["fix-now", "defer", "skip"],
        signal_key: "design-care",
        description: "Design review finding: apply it to this Plan, defer it, or keep the current behavior?",
    },
    // Review 发现处置
    "review-finding-fix": {
        id: "review-finding-fix",
        skill: "review",
        category: "approval",
        door_type: "two-way",
        options: ["fix-now"],
        signal_key: "code-quality-care",
        description: "Review finding: fix it now, or record another disposition in the user's own words?",
    },
    // SQL 和数据安全类发现
    "review-sql-safety": {
        id: "review-sql-safety",
        skill: "review",
        category: "approval",
        door_type: "one-way",
        description: "How should this SQL or data-safety finding be handled?",
    },
    // AI 输出信任边界类发现
    "review-llm-trust-boundary": {
        id: "review-llm-trust-boundary",
        skill: "review",
        category: "approval",
        door_type: "one-way",
        description: "How should this AI output trust-boundary finding be handled?",
    },
    // 其他安全类发现
    "review-security-finding": {
        id: "review-security-finding",
        skill: "review",
        category: "approval",
        door_type: "one-way",
        description: "How should this security finding be handled (for example XSS, command injection, authentication or authorization, certificate checks, or leaked secrets)?",
    },
    // Review 的有效 PR 评论
    "review-pr-comment-valid": {
        id: "review-pr-comment-valid",
        skill: "review",
        category: "approval",
        door_type: "two-way",
        options: ["fix-now", "acknowledge", "false-positive"],
        signal_key: "code-quality-care",
        description: "Valid PR comment: fix it, acknowledge it, or mark it a false positive?",
    },
    // 误报的 PR 评论
    "review-pr-comment-false-positive": {
        id: "review-pr-comment-false-positive",
        skill: "review",
        category: "approval",
        door_type: "two-way",
        options: ["reply", "fix-anyway", "ignore"],
        description: "False-positive PR comment: reply with an explanation, fix it anyway, or ignore it?",
    },
    // 新可发布产物缺发布流水线
    "ship-release-pipeline-missing": {
        id: "ship-release-pipeline-missing",
        skill: "ship",
        category: "approval",
        door_type: "two-way",
        options: ["accept", "defer", "skip"],
        signal_key: "distribution-care",
        description: "A new releasable artifact has no release pipeline: add one now, defer it to TODOS.md, or skip it?",
    },
    // Ship 发布前评审的普通问题
    "ship-pre-landing-review-fix": {
        id: "ship-pre-landing-review-fix",
        skill: "ship",
        category: "approval",
        door_type: "two-way",
        options: ["fix-now", "skip"],
        signal_key: "code-quality-care",
        description: "Pre-landing review finding: fix it or skip it?",
    },
    // Ship 的有效 PR 评论
    "ship-pr-comment-valid": {
        id: "ship-pr-comment-valid",
        skill: "ship",
        category: "approval",
        door_type: "two-way",
        options: ["fix-now", "ack-and-ship", "false-positive"],
        signal_key: "code-quality-care",
        description: "Valid PR comment before shipping: fix it, ship knowing about it, or mark it a false positive?",
    },
    // 测试失败分流
    "ship-test-failure-triage": {
        id: "ship-test-failure-triage",
        skill: "ship",
        category: "approval",
        door_type: "one-way",
        options: ["fix-now", "add-p0-todo", "ack-and-ship"],
        signal_key: "test-discipline",
        description: "A test failure needs a decision: investigate and fix it now, add a P0 TODO, or ship knowing about it?",
    },
    // 没有 TODOS.md 时是否创建
    "ship-todos-create": {
        id: "ship-todos-create",
        skill: "ship",
        category: "approval",
        door_type: "two-way",
        options: ["create", "skip"],
        description: "No TODOS.md exists: create it or skip?",
    },
    // 已有 TODOS.md 格式错时整理还是保留
    "ship-todos-reorganize": {
        id: "ship-todos-reorganize",
        skill: "ship",
        category: "approval",
        door_type: "two-way",
        options: ["reorganize", "keep"],
        signal_key: "detail-preference",
        description: "TODOS.md exists but is malformed: reorganize it into the formal structure or keep it as is?",
    },
    // 需要明确决定的版本级别
    "ship-version-bump-tier": {
        id: "ship-version-bump-tier",
        skill: "ship",
        category: "routing",
        door_type: "two-way",
        options: ["major", "minor", "patch"],
        description: "Which version bump does this release need?",
    },
    // QA 修复处置
    "qa-bug-fix-scope": {
        id: "qa-bug-fix-scope",
        skill: "qa",
        category: "approval",
        door_type: "two-way",
        options: ["fix-now", "defer"],
        signal_key: "code-quality-care",
        description: "QA found a bug: fix it now or defer it?",
    },
    // QA 有真实副作用的操作许可
    "qa-side-effect-permission": {
        id: "qa-side-effect-permission",
        skill: "qa",
        category: "approval",
        door_type: "one-way",
        description: "Allow a QA action with real side effects on this target (form submission, write API call, message, payment, migration, deployment, deletion, or reset)?",
    },
    // Autoplan 最终关口的方向挑战
    "autoplan-user-challenge": {
        id: "autoplan-user-challenge",
        skill: "autoplan",
        category: "approval",
        door_type: "one-way",
        options: ["accept", "reject"],
        description: "Final gate: accept or reject this proposed change to the user's stated direction?",
    },
    // 升级内联提示
    "upgrade-inline": {
        id: "upgrade-inline",
        skill: "upgrade",
        category: "approval",
        door_type: "two-way",
        options: ["yes-upgrade", "always-auto", "not-now", "never-ask"],
        description: "A ParaX upgrade is available: upgrade now, always upgrade automatically, not now, or never ask again?",
    },
    // 启用提问调优
    "plan-tune-enable-setup": {
        id: "plan-tune-enable-setup",
        skill: "plan-tune",
        category: "approval",
        door_type: "two-way",
        options: ["enable-setup", "enable-only", "cancel"],
        description: "Enable question tuning and set it up now, enable it without setup, or cancel?",
    },
    // 自我声明的维度水平
    "plan-tune-declared-dimension": {
        id: "plan-tune-declared-dimension",
        skill: "plan-tune",
        category: "clarification",
        door_type: "two-way",
        options: ["low", "balanced", "high"],
        description: "Declare your own level for this dimension: low, balanced, or high?",
    },
    // 声明调整、清除或提案应用的确认
    "plan-tune-confirm-mutation": {
        id: "plan-tune-confirm-mutation",
        skill: "plan-tune",
        category: "approval",
        door_type: "two-way",
        options: ["accept", "reject"],
        description: "Confirm this declaration change, clearing, or proposal application?",
    },
    // 提炼外发授权
    "plan-tune-distill-authorize": {
        id: "plan-tune-distill-authorize",
        skill: "plan-tune",
        category: "approval",
        door_type: "one-way",
        description: "Authorize sending this batch of saved answers, summaries, and question ids to an external model for distillation?",
    },
    // 清理标记的经验
    "learn-prune-remove": {
        id: "learn-prune-remove",
        skill: "learn",
        category: "approval",
        door_type: "one-way",
        options: ["remove", "keep", "update"],
        description: "For this flagged learning: remove every history line for its type and key, keep it, or update it?",
    },
    // 导出到已存在的文件
    "learn-export-overwrite": {
        id: "learn-export-overwrite",
        skill: "learn",
        category: "approval",
        door_type: "one-way",
        options: ["append", "replace"],
        description: "The export file already exists: append to it or replace its contents?",
    },
    // 路由规则写入
    "preamble-routing-injection": {
        id: "preamble-routing-injection",
        skill: "preamble",
        category: "approval",
        door_type: "two-way",
        options: ["accept", "decline"],
        description: "Add the ParaX skill routing rules to the global host instruction file?",
    },
    // 历史经验的跨项目搜索
    "preamble-cross-project-learnings": {
        id: "preamble-cross-project-learnings",
        skill: "preamble",
        category: "approval",
        door_type: "two-way",
        options: ["accept", "reject"],
        description: "Also search learnings recorded in other projects?",
    },
};

/**
 * 按编号读取登记的问题，原型链上的属性名不算登记
 * @param id 问题编号
 * @returns 登记定义或 undefined
 */
export function getQuestion(id: string): QuestionDef | undefined {
    return Object.hasOwn(REGISTRY, id) ? REGISTRY[id] : undefined;
}

/**
 * 返回全部登记的问题
 * @returns 全部登记定义
 */
export function listQuestions(): readonly QuestionDef[] {
    return Object.values(REGISTRY);
}
