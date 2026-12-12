/**
 * @fileoverview 定义账号库与项目库的行类型和公共字段
 */

export interface AuditFields {
    id: string;
    created_by: string;
    created_at: string;
    updated_by: string;
    updated_at: string;
    deleted_by: string | null;
    deleted_at: string | null;
}

export interface AccountFields extends AuditFields {
    machine_id: string;
    sync_status: string;
    server_seq: number;
}

export interface ProjectFields extends AccountFields {
    project_id: string;
}

type Flag = 0 | 1;
type BranchNaming = "ask" | "smart";

export interface ProjectRow extends AccountFields {
    slug: string;
    name: string;
    description: string;
    git_remote: string | null;
    mirror_remotes_json: string;
}

export interface UserRow extends Omit<AccountFields, "machine_id"> {
    machine_id: string | null;
    username: string;
    email: string | null;
}

export interface MachineRow extends Omit<AccountFields, "machine_id"> {
    user_id: string;
    label: string;
    kind: string;
    hostname: string;
    os_type: string;
    arch: string;
    parax_version: string;
    agents_json: string;
}

export interface UserConfigRow extends AccountFields {
    user_id: string;
    routing_declined: Flag | null;
    branch_naming_default: BranchNaming | null;
    update_check: Flag | null;
    api_recovery_enabled: Flag | null;
    external_reviews: "enabled" | "disabled" | null;
    skip_eng_review: Flag | null;
    careful_patterns: string;
}

export interface SyncStateRow {
    state_key: string;
    updated_at: string;
    state_value: string;
}

export interface PlanRow extends ProjectFields {
    plan_key: string;
    branch: string;
    title: string;
    supersedes_id: string | null;
    restore_point_id: string | null;
    implementation_tasks_placeholder: string | null;
    problem_statement: string | null;
    motivation: string | null;
    constraints: string | null;
    narrowest_wedge: string | null;
    non_goals: string | null;
    premises: string | null;
    approaches_considered: string | null;
    recommended_approach: string | null;
    risks_and_drawbacks: string | null;
    dependencies: string | null;
    open_questions: string | null;
    success_criteria: string | null;
    distribution_plan: string | null;
    next_steps: string | null;
    independent_review_evidence: string | null;
    reviewer_concerns: string | null;
    proposed_design: string | null;
    approved_design_direction: string | null;
    approved_mockups_json: string | null;
    failure_modes_json: string | null;
    eng_failure_modes_json: string | null;
    implementation_tasks_json: string | null;
    review_report: string | null;
}

export interface PlanRestoreRow extends ProjectFields {
    plan_id: string;
    branch: string;
    commit_sha: string;
    captured_at: string;
    original_plan: string;
}

export interface PlanDirectionRow extends ProjectFields {
    feature_name: string;
    feature_slug: string;
    mode: "SCOPE_EXPANSION" | "SELECTIVE_EXPANSION";
    branch: string;
    direction_date: string;
    status: "active" | "archived";
    archived_at: string | null;
    content: string;
}

export interface CaseRow extends ProjectFields {
    plan_id: string;
    content: string;
}

export interface PhaseTaskRow extends ProjectFields {
    run_id: string;
    record_kind: "task" | "empty-run";
    task_order: number;
    phase: "plan-review" | "plan-design-review" | "plan-case-review" | "plan-eng-review";
    plan_id: string;
    branch: string;
    commit_sha: string;
    priority: "P1" | "P2" | "P3" | null;
    component: string;
    files_json: string;
    effort_human: string;
    effort_cc: string;
    title: string;
    source_finding: string;
    verify: string;
}

export interface LearningRow extends ProjectFields {
    category: "pattern" | "pitfall" | "preference" | "architecture" | "tool" | "operational" | "investigation";
    topic_key: string;
    insight: string;
    confidence: number;
    source: "observed" | "user-stated" | "inferred" | "cross-model" | null;
    skill_name: string | null;
    files_json: string | null;
    is_trusted: Flag;
}

export interface DecisionRow extends ProjectFields {
    action: "decide" | "supersede" | "redact";
    decision: string | null;
    rationale: string | null;
    alternatives: string | null;
    supersedes_id: string | null;
    scope: "repo" | "branch" | "issue";
    branch: string | null;
    issue_ref: string | null;
    decided_at: string;
    archived_at: string | null;
    session_ref: string | null;
    source: "user" | "skill" | "agent";
    confidence: number | null;
}

export interface ReviewRow extends ProjectFields {
    kind: "plan-review" | "plan-design-review" | "design-outside-voices" | "plan-eng-review"
        | "plan-case-review" | "autoplan-voices" | "outside-voice" | "adversarial-review"
        | "codex-review" | "design-review-lite" | "review" | "qa" | "ship" | "spec-review";
    status: "clean" | "issues_open" | "issues_found" | "issues" | "unverified" | "shipped" | null;
    mode: "SCOPE_EXPANSION" | "SELECTIVE_EXPANSION" | "HOLD_SCOPE" | "SCOPE_REDUCTION"
        | "FULL_REVIEW" | "SCOPE_REDUCED" | null;
    via: "ship" | "autoplan" | null;
    branch: string | null;
    commit_sha: string | null;
    plan_id: string | null;
    details_json: string;
}

export interface TestPlanRow extends ProjectFields {
    source: "eng-review" | "ship";
    branch: string;
    repo: string;
    generated_on: string;
    plan_id: string | null;
    content: string;
}

export interface TestEvidenceRow extends ProjectFields {
    branch: string;
    label: string;
    command: string;
    is_redacted: Flag;
    exit_code: number;
    duration_s: number;
    commit_sha: string | null;
    is_dirty: Flag | null;
    log_rel_path: string | null;
}

export interface DesignRow extends ProjectFields {
    kind: "taste" | "approval" | "feedback" | "feedback-pending" | "baseline" | "finalized" | "audit_index" | "audit";
    run_key: string | null;
    board_id: string | null;
    domain: string | null;
    screen: string | null;
    branch: string | null;
    plan_id: string | null;
    content: string;
    meta_json: string;
}

export interface QaRunRow extends ProjectFields {
    owner: "qa" | "qa-only" | "ship";
    state: "open" | "finalized";
    result: "PASS" | "FAIL" | "UNVERIFIED" | null;
    target_revision: string | null;
    commit_sha: string;
    source_dirty: Flag;
    baseline_run_id: string | null;
    plan_id: string | null;
    finalized_at: string | null;
    report: string | null;
    details_json: string;
    visual_comparison_json: string | null;
}

export interface ProjectConfigRow extends ProjectFields {
    base_branch: string | null;
    branch_naming_mode: BranchNaming | null;
    branch_naming_pattern: string | null;
    protected_branches_json: string;
    no_test_bootstrap: Flag;
    careful_patterns: string;
}

export interface CheckpointRow extends ProjectFields {
    checkpoint_key: string;
    branch: string;
    title: string;
    status: "in-progress" | "completed";
    files_modified_json: string;
    session_duration_s: number | null;
    content: string;
}

export interface AssetRow extends ProjectFields {
    rel_path: string;
    mime_type: string;
    size_bytes: number;
    owner_table: string;
    owner_id: string;
    remote_key: string | null;
    local_state: string;
}

export interface SearchFtsRow {
    source_table: string;
    source_id: string;
    title: string;
    content: string;
    tags: string;
}
