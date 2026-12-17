/**
 * @fileoverview 锁定用户目标，按关口版次记录审批来源并拦截越权改向
 */
type GoalAnchor = Readonly<{
    rawPrompt: string;
    goals: readonly string[];
    exclusions: readonly string[];
    acceptanceCriteria: readonly string[];
    gateVersion: number;
}>;

type Approval = {gate: "plan_accept" | "autoplan_final_approve"; gateVersion: number}
    & ({source: "human_signed"} | {source: "auto_policy"; reason: string});
type HardStop = {type: "hard_stop"; reason: "infeasible" | "missing_permission" | "unknown_dirty_tree" | "goal_conflict"
    | "accept_risk" | "weaken_assertions"};

export type GoalGate = {anchor: GoalAnchor; approvals: Approval[]; stop?: HardStop | {type: "drift_blocked"}};
export type GateEvent = HardStop | {type: "outside_review"; proposal: Partial<GoalAnchor>}
    | {type: "plan_revision"; gateVersion: number} | {type: "approve"; decision: Approval};

/**
 * 首次锁定和读回时都冻结锚点及其各项清单
 * @param anchor 当前版次的原始约定
 */
export function freezeAnchor(anchor: GoalAnchor): GoalAnchor {
    return Object.freeze({
        rawPrompt: anchor.rawPrompt, gateVersion: anchor.gateVersion, goals: Object.freeze([...anchor.goals]),
        exclusions: Object.freeze([...anchor.exclusions]), acceptanceCriteria: Object.freeze([...anchor.acceptanceCriteria]),
    });
}

/**
 * 外审可以补充意见，原话与目标须保持原意，排除项和验收项须全部保留
 * @param anchor 已锁定的约定
 * @param proposal 外审提议替换的字段
 */
function conflicts(anchor: GoalAnchor, proposal: Partial<GoalAnchor>) {
    const {rawPrompt, goals, exclusions, acceptanceCriteria} = proposal;
    return (rawPrompt !== undefined && rawPrompt !== anchor.rawPrompt)
        || (goals && (goals.some(goal => !anchor.goals.includes(goal)) || anchor.goals.some(goal => !goals.includes(goal))))
        || (exclusions && anchor.exclusions.some(item => !exclusions.includes(item)))
        || (acceptanceCriteria && anchor.acceptanceCriteria.some(item => !acceptanceCriteria.includes(item)));
}

/**
 * 处理当前版关口，旧版审批只留作审计
 * @param gate 作业回执中的关口
 * @param event 改稿、复核、审批或停手请求
 */
export function applyGate(gate: GoalGate, event: GateEvent) {
    const {anchor} = gate;
    if (event.type === "hard_stop") {
        gate.stop = event;
        return "hard_stop";
    }
    if (event.type === "outside_review") {
        if (conflicts(anchor, event.proposal)) {
            gate.stop = {type: "drift_blocked"};
            return "drift_blocked";
        }
        return "reviewed";
    }
    if (event.type === "plan_revision") {
        gate.anchor = freezeAnchor({...anchor, gateVersion: anchor.gateVersion + 1});
        return "gate_pending";
    }
    const decision = event.decision;
    if (decision.source === "auto_policy" && !decision.reason.trim()) {
        throw new Error("Automatic approval requires an audit reason");
    }
    gate.approvals.push(decision);
    return "approved";
}
