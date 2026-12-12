/**
 * @fileoverview 定义账号库与项目库的版本、表和索引
 */

// 账号库初始化后写入的结构版本
export const ACCOUNT_SCHEMA_VERSION = 1;
// 项目库初始化后写入的结构版本
export const PROJECT_SCHEMA_VERSION = 1;

// 业务记录的主键和创建、修改、软删信息
const AUDIT_COLUMNS = `
    id TEXT PRIMARY KEY NOT NULL,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_by TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_by TEXT,
    deleted_at TEXT`;

// 记录的同步状态和服务端序号
const SYNC_COLUMNS = `
    sync_status TEXT NOT NULL DEFAULT 'pending',
    server_seq INTEGER NOT NULL DEFAULT 0`;

// 带来源设备的账号业务表共用列
const ACCOUNT_COLUMNS = `${AUDIT_COLUMNS},
    machine_id TEXT NOT NULL,${SYNC_COLUMNS}`;

// 项目归属由调用方在账号库中确定
const PROJECT_COLUMNS = `${ACCOUNT_COLUMNS},
    project_id TEXT NOT NULL`;

// 初始化本机身份、用户配置和项目登记表及索引
export const ACCOUNT_DDL = `
CREATE TABLE IF NOT EXISTS parax_projects (${ACCOUNT_COLUMNS},
    slug TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    git_remote TEXT,
    mirror_remotes_json TEXT NOT NULL DEFAULT '[]'
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_projects_slug_active ON parax_projects (slug) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_projects_git_remote ON parax_projects (git_remote) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS parax_users (${AUDIT_COLUMNS},
    machine_id TEXT,${SYNC_COLUMNS},
    username TEXT NOT NULL,
    email TEXT
);

CREATE TABLE IF NOT EXISTS parax_machines (${AUDIT_COLUMNS},${SYNC_COLUMNS},
    user_id TEXT NOT NULL,
    label TEXT NOT NULL,
    kind TEXT NOT NULL,
    hostname TEXT NOT NULL,
    os_type TEXT NOT NULL,
    arch TEXT NOT NULL,
    parax_version TEXT NOT NULL,
    agents_json TEXT NOT NULL DEFAULT '[]'
);
CREATE INDEX IF NOT EXISTS idx_machines_user ON parax_machines (user_id) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS parax_user_configs (${ACCOUNT_COLUMNS},
    user_id TEXT NOT NULL,
    routing_declined INTEGER,
    branch_naming_default TEXT,
    update_check INTEGER,
    api_recovery_enabled INTEGER,
    external_reviews TEXT,
    skip_eng_review INTEGER,
    careful_patterns TEXT NOT NULL DEFAULT ''
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_user_configs_active ON parax_user_configs (user_id) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS parax_sync_state (
    state_key TEXT PRIMARY KEY NOT NULL,
    updated_at TEXT NOT NULL,
    state_value TEXT NOT NULL
);
`;

// 初始化项目业务表、约束和全文索引
export const PROJECT_DDL = `
CREATE TABLE IF NOT EXISTS parax_plans (${PROJECT_COLUMNS},
    plan_key TEXT NOT NULL,
    branch TEXT NOT NULL,
    title TEXT NOT NULL,
    supersedes_id TEXT,
    restore_point_id TEXT,
    implementation_tasks_placeholder TEXT,
    problem_statement TEXT,
    motivation TEXT,
    constraints TEXT,
    narrowest_wedge TEXT,
    non_goals TEXT,
    premises TEXT,
    approaches_considered TEXT,
    recommended_approach TEXT,
    risks_and_drawbacks TEXT,
    dependencies TEXT,
    open_questions TEXT,
    success_criteria TEXT,
    distribution_plan TEXT,
    next_steps TEXT,
    independent_review_evidence TEXT,
    reviewer_concerns TEXT,
    proposed_design TEXT,
    approved_design_direction TEXT,
    approved_mockups_json TEXT,
    failure_modes_json TEXT,
    eng_failure_modes_json TEXT,
    implementation_tasks_json TEXT,
    review_report TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_plans_key_active ON parax_plans (project_id, plan_key) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_plans_project_branch ON parax_plans (project_id, branch) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS parax_plan_restores (${PROJECT_COLUMNS},
    plan_id TEXT NOT NULL,
    branch TEXT NOT NULL,
    commit_sha TEXT NOT NULL,
    captured_at TEXT NOT NULL,
    original_plan TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_plan_restores_plan ON parax_plan_restores (plan_id) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS parax_plan_directions (${PROJECT_COLUMNS},
    feature_name TEXT NOT NULL,
    feature_slug TEXT NOT NULL,
    mode TEXT NOT NULL,
    branch TEXT NOT NULL,
    direction_date TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active',
    archived_at TEXT,
    content TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_plan_directions_key ON parax_plan_directions (project_id, status, direction_date, feature_slug) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS parax_cases (${PROJECT_COLUMNS},
    plan_id TEXT NOT NULL,
    content TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_cases_plan_active ON parax_cases (plan_id) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS parax_phase_tasks (${PROJECT_COLUMNS},
    run_id TEXT NOT NULL,
    record_kind TEXT NOT NULL DEFAULT 'task',
    task_order INTEGER NOT NULL,
    phase TEXT NOT NULL,
    plan_id TEXT NOT NULL,
    branch TEXT NOT NULL,
    commit_sha TEXT NOT NULL,
    priority TEXT,
    component TEXT NOT NULL DEFAULT '',
    files_json TEXT NOT NULL DEFAULT '[]',
    effort_human TEXT NOT NULL DEFAULT '',
    effort_cc TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL DEFAULT '',
    source_finding TEXT NOT NULL DEFAULT '',
    verify TEXT NOT NULL DEFAULT '',
    CHECK ((record_kind = 'empty-run' AND task_order = 0) OR (record_kind = 'task' AND task_order > 0))
);
CREATE INDEX IF NOT EXISTS idx_phase_tasks_plan_phase ON parax_phase_tasks (plan_id, phase, created_at) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_phase_tasks_run_order ON parax_phase_tasks (run_id, task_order) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS parax_learnings (${PROJECT_COLUMNS},
    category TEXT NOT NULL,
    topic_key TEXT NOT NULL,
    insight TEXT NOT NULL,
    confidence INTEGER NOT NULL,
    source TEXT,
    skill_name TEXT,
    files_json TEXT,
    is_trusted INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_learnings_cat_key ON parax_learnings (project_id, category, topic_key) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS parax_decisions (${PROJECT_COLUMNS},
    action TEXT NOT NULL,
    decision TEXT,
    rationale TEXT,
    alternatives TEXT,
    supersedes_id TEXT,
    scope TEXT NOT NULL,
    branch TEXT,
    issue_ref TEXT,
    decided_at TEXT NOT NULL,
    archived_at TEXT,
    session_ref TEXT,
    source TEXT NOT NULL,
    confidence INTEGER
);
CREATE INDEX IF NOT EXISTS idx_decisions_scope ON parax_decisions (project_id, scope, decided_at) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS parax_reviews (${PROJECT_COLUMNS},
    kind TEXT NOT NULL,
    status TEXT,
    mode TEXT,
    via TEXT,
    branch TEXT,
    commit_sha TEXT,
    plan_id TEXT,
    details_json TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_reviews_branch_kind ON parax_reviews (project_id, branch, kind) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_reviews_plan ON parax_reviews (plan_id) WHERE plan_id IS NOT NULL AND deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS parax_test_plans (${PROJECT_COLUMNS},
    source TEXT NOT NULL,
    branch TEXT NOT NULL,
    repo TEXT NOT NULL,
    generated_on TEXT NOT NULL,
    plan_id TEXT,
    content TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_test_plans_branch ON parax_test_plans (project_id, branch) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS parax_test_evidence (${PROJECT_COLUMNS},
    branch TEXT NOT NULL,
    label TEXT NOT NULL,
    command TEXT NOT NULL,
    is_redacted INTEGER NOT NULL,
    exit_code INTEGER NOT NULL,
    duration_s REAL NOT NULL,
    commit_sha TEXT,
    is_dirty INTEGER,
    log_rel_path TEXT
);
CREATE INDEX IF NOT EXISTS idx_evidence_branch_label ON parax_test_evidence (project_id, branch, label, created_at) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS parax_designs (${PROJECT_COLUMNS},
    kind TEXT NOT NULL,
    run_key TEXT,
    board_id TEXT,
    domain TEXT,
    screen TEXT,
    branch TEXT,
    plan_id TEXT,
    content TEXT NOT NULL DEFAULT '',
    meta_json TEXT NOT NULL DEFAULT '{}',
    CHECK (kind = 'taste' OR run_key IS NOT NULL),
    CHECK (kind <> 'audit' OR domain IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_designs_taste_uq ON parax_designs (project_id) WHERE kind = 'taste' AND deleted_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_designs_run_uq ON parax_designs (project_id, kind, run_key) WHERE kind IN ('approval', 'feedback', 'feedback-pending', 'baseline', 'finalized', 'audit_index') AND deleted_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_designs_audit_uq ON parax_designs (project_id, run_key, domain) WHERE kind = 'audit' AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_designs_locator ON parax_designs (project_id, kind, run_key, board_id, domain) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS parax_qa_runs (${PROJECT_COLUMNS},
    owner TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'open',
    result TEXT,
    target_revision TEXT,
    commit_sha TEXT NOT NULL,
    source_dirty INTEGER NOT NULL,
    baseline_run_id TEXT,
    plan_id TEXT,
    finalized_at TEXT,
    report TEXT,
    details_json TEXT NOT NULL DEFAULT '{}',
    visual_comparison_json TEXT,
    CHECK (source_dirty IN (0, 1))
);
CREATE INDEX IF NOT EXISTS idx_qa_runs_state_owner ON parax_qa_runs (project_id, owner, state) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_qa_runs_plan ON parax_qa_runs (plan_id) WHERE plan_id IS NOT NULL AND deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS parax_project_configs (${PROJECT_COLUMNS},
    base_branch TEXT,
    branch_naming_mode TEXT,
    branch_naming_pattern TEXT,
    protected_branches_json TEXT NOT NULL DEFAULT '[]',
    no_test_bootstrap INTEGER NOT NULL DEFAULT 0,
    careful_patterns TEXT NOT NULL DEFAULT ''
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_project_configs_active ON parax_project_configs (project_id) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS parax_checkpoints (${PROJECT_COLUMNS},
    checkpoint_key TEXT NOT NULL,
    branch TEXT NOT NULL,
    title TEXT NOT NULL,
    status TEXT NOT NULL,
    files_modified_json TEXT NOT NULL DEFAULT '[]',
    session_duration_s INTEGER,
    content TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_checkpoints_key ON parax_checkpoints (project_id, created_by, checkpoint_key) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_checkpoints_user_branch ON parax_checkpoints (project_id, created_by, branch) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS parax_assets (${PROJECT_COLUMNS},
    rel_path TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    owner_table TEXT NOT NULL,
    owner_id TEXT NOT NULL,
    remote_key TEXT,
    local_state TEXT NOT NULL DEFAULT 'present'
);
CREATE INDEX IF NOT EXISTS idx_assets_owner ON parax_assets (owner_table, owner_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_assets_rel_path ON parax_assets (project_id, rel_path) WHERE deleted_at IS NULL;

CREATE VIRTUAL TABLE IF NOT EXISTS parax_search_fts USING fts5(
    source_table UNINDEXED,
    source_id UNINDEXED,
    title,
    content,
    tags
);
`;
