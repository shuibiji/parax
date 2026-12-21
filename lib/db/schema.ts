/**
 * @fileoverview 定义本机单库的版本、表和索引
 */

// 单库初始化后写入的结构版本
export const PARAX_SCHEMA_VERSION = 5;

// 业务记录的主键和创建、修改信息
const AUDIT_COLUMNS = `
    id TEXT PRIMARY KEY NOT NULL,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_by TEXT NOT NULL,
    updated_at TEXT NOT NULL`;

// 项目产物和成员关系都归属已登记的项目
const PROJECT_COLUMNS = `${AUDIT_COLUMNS},
    project_id TEXT NOT NULL REFERENCES parax_projects(id)`;

// 单库升级时只增加跨家复核路由、模型和档位
export const PARAX_V3_DDL = `
CREATE TABLE IF NOT EXISTS parax_agents (${AUDIT_COLUMNS},
    code TEXT NOT NULL UNIQUE CHECK(code IN ('claude','codex','agy')),
    display_name TEXT NOT NULL,
    review_model_id TEXT NOT NULL REFERENCES parax_agent_models(id),
    review_effort_id TEXT,
    review_model_manual INTEGER NOT NULL DEFAULT 0 CHECK(review_model_manual IN (0, 1)),
    review_effort_manual INTEGER NOT NULL DEFAULT 0 CHECK(review_effort_manual IN (0, 1)),
    CHECK(review_effort_id IS NOT NULL OR review_effort_manual = 0),
    FOREIGN KEY(review_model_id, review_effort_id) REFERENCES parax_agent_model_efforts(agent_model_id, id)
);

CREATE TABLE IF NOT EXISTS parax_agent_models (${AUDIT_COLUMNS},
    agent_id TEXT NOT NULL REFERENCES parax_agents(id) DEFERRABLE INITIALLY DEFERRED,
    code TEXT NOT NULL CHECK(length(trim(code)) > 0),
    display_name TEXT NOT NULL,
    is_default INTEGER NOT NULL DEFAULT 0 CHECK(is_default IN (0, 1))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_model_code ON parax_agent_models(agent_id, lower(trim(code)));
CREATE UNIQUE INDEX IF NOT EXISTS idx_default_model ON parax_agent_models(agent_id) WHERE is_default = 1;

CREATE TABLE IF NOT EXISTS parax_agent_model_efforts (${AUDIT_COLUMNS},
    agent_model_id TEXT NOT NULL REFERENCES parax_agent_models(id),
    effort TEXT NOT NULL CHECK(length(trim(effort)) > 0),
    is_default INTEGER NOT NULL DEFAULT 0 CHECK(is_default IN (0, 1)),
    UNIQUE(agent_model_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_effort_name ON parax_agent_model_efforts(agent_model_id, lower(trim(effort)));
CREATE UNIQUE INDEX IF NOT EXISTS idx_default_effort ON parax_agent_model_efforts(agent_model_id) WHERE is_default = 1;
`;

// 本机任务按批次编号，每次受管调用单独占槽
export const PARAX_V4_DDL = `
CREATE TABLE IF NOT EXISTS parax_jobs (${PROJECT_COLUMNS},
    batch_id TEXT NOT NULL,
    job_no INTEGER NOT NULL CHECK(typeof(job_no) = 'integer' AND job_no > 0),
    skill_name TEXT NOT NULL CHECK(skill_name IN ('plan','plan-review','plan-design-review','plan-case-review','plan-eng-review','implement','review','qa','ship')),
    workflow_mode TEXT NOT NULL CHECK(workflow_mode IN ('standard','guided','auto','autopilot')),
    assignment TEXT NOT NULL,
    execution_mode TEXT NOT NULL CHECK(execution_mode IN ('current','worker_readonly','worker_worktree')),
    agent_code TEXT NOT NULL CHECK(agent_code IN ('claude','codex','agy')),
    model_override TEXT,
    effort_override TEXT,
    allowed_paths_json TEXT,
    worktree_branch TEXT,
    worktree_path TEXT,
    status TEXT NOT NULL CHECK(status IN ('queued','running','reviewing','gate_pending','merge_pending','blocked','completed','failed','cancelled')),
    result_summary_json TEXT,
    CHECK((allowed_paths_json IS NULL OR (json_valid(allowed_paths_json) AND json_type(allowed_paths_json) = 'array'))
        AND (result_summary_json IS NULL OR (json_valid(result_summary_json) AND json_type(result_summary_json) = 'object')))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_jobs_batch_job_no ON parax_jobs (batch_id, job_no);
CREATE INDEX IF NOT EXISTS idx_jobs_project ON parax_jobs (project_id, status);

CREATE TABLE IF NOT EXISTS parax_job_runs (${AUDIT_COLUMNS},
    job_id TEXT NOT NULL REFERENCES parax_jobs(id),
    run_no INTEGER NOT NULL CHECK(typeof(run_no) = 'integer' AND run_no > 0),
    run_kind TEXT NOT NULL CHECK(run_kind IN ('step','review')),
    agent_code TEXT NOT NULL CHECK(agent_code IN ('claude','codex','agy')),
    reported_model TEXT,
    reported_effort TEXT,
    cli_session_id TEXT,
    status TEXT NOT NULL CHECK(status IN ('starting','running','ok','auth_failed','quota_exceeded','rate_limited','network_error','timeout','no_content','unavailable','failed','interrupted')),
    exit_code INTEGER,
    finished_at TEXT,
    CHECK((status IN ('starting','running') AND finished_at IS NULL) OR (status NOT IN ('starting','running') AND finished_at IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_job_runs_job_run_no ON parax_job_runs (job_id, run_no);
CREATE INDEX IF NOT EXISTS idx_job_runs_active ON parax_job_runs (status) WHERE status IN ('starting','running');
`;

// 新库和旧库共用同一列定义
const MONITOR_COLUMN = "monitor_enabled INTEGER NOT NULL DEFAULT 0 CHECK(monitor_enabled IN (0, 1))";
export const PARAX_V5_DDL = `ALTER TABLE parax_user_configs ADD COLUMN ${MONITOR_COLUMN}`;

// 初始化全局记录、项目产物和全文索引
export const PARAX_DDL = `
CREATE TABLE IF NOT EXISTS parax_projects (${AUDIT_COLUMNS},
    slug TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    git_remote TEXT,
    mirror_remotes_json TEXT NOT NULL DEFAULT '[]',
    local_path TEXT CHECK(local_path IS NULL OR length(trim(local_path)) > 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_projects_slug ON parax_projects(slug);
CREATE INDEX IF NOT EXISTS idx_projects_git_remote ON parax_projects(git_remote);
CREATE UNIQUE INDEX IF NOT EXISTS idx_projects_local_path ON parax_projects(local_path) WHERE local_path IS NOT NULL;

CREATE TABLE IF NOT EXISTS parax_project_members (${PROJECT_COLUMNS},
    user_id TEXT NOT NULL REFERENCES parax_users(id)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_project_members_project_user ON parax_project_members (project_id, user_id);
CREATE INDEX IF NOT EXISTS idx_project_members_user_project ON parax_project_members (user_id, project_id);

CREATE TABLE IF NOT EXISTS parax_users (${AUDIT_COLUMNS},
    username TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS parax_machines (${AUDIT_COLUMNS},
    user_id TEXT NOT NULL REFERENCES parax_users(id),
    label TEXT NOT NULL,
    kind TEXT NOT NULL,
    hostname TEXT NOT NULL,
    os_type TEXT NOT NULL,
    arch TEXT NOT NULL,
    parax_version TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_machines_user ON parax_machines(user_id);

CREATE TABLE IF NOT EXISTS parax_user_configs (${AUDIT_COLUMNS},
    user_id TEXT NOT NULL REFERENCES parax_users(id),
    routing_declined INTEGER NOT NULL DEFAULT 0 CHECK(routing_declined IN (0, 1)),
    branch_naming_default TEXT NOT NULL DEFAULT 'ask' CHECK(branch_naming_default IN ('ask','smart')),
    update_check INTEGER NOT NULL DEFAULT 1 CHECK(update_check IN (0, 1)),
    api_recovery_enabled INTEGER NOT NULL DEFAULT 1 CHECK(api_recovery_enabled IN (0, 1)),
    external_reviews TEXT NOT NULL DEFAULT 'enabled' CHECK(external_reviews IN ('enabled','disabled')),
    skip_eng_review INTEGER NOT NULL DEFAULT 0 CHECK(skip_eng_review IN (0, 1)),
    careful_patterns TEXT NOT NULL DEFAULT '',
    explicit_keys_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(explicit_keys_json) AND json_type(explicit_keys_json) = 'array'),
    max_concurrency INTEGER NOT NULL DEFAULT 4 CHECK(typeof(max_concurrency) = 'integer' AND max_concurrency > 0),
    ${MONITOR_COLUMN}
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_user_configs_user ON parax_user_configs(user_id);

CREATE TABLE IF NOT EXISTS parax_local_state (
    state_key TEXT PRIMARY KEY NOT NULL,
    state_value TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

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
CREATE UNIQUE INDEX IF NOT EXISTS idx_plans_key_active ON parax_plans (project_id, plan_key);
CREATE INDEX IF NOT EXISTS idx_plans_project_branch ON parax_plans (project_id, branch);

CREATE TABLE IF NOT EXISTS parax_plan_restores (${PROJECT_COLUMNS},
    plan_id TEXT NOT NULL,
    branch TEXT NOT NULL,
    commit_sha TEXT NOT NULL,
    captured_at TEXT NOT NULL,
    original_plan TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_plan_restores_plan ON parax_plan_restores (plan_id);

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
CREATE UNIQUE INDEX IF NOT EXISTS idx_plan_directions_active ON parax_plan_directions (project_id, direction_date, feature_slug) WHERE status = 'active';

CREATE TABLE IF NOT EXISTS parax_cases (${PROJECT_COLUMNS},
    plan_id TEXT NOT NULL,
    content TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_cases_project_plan ON parax_cases (project_id, plan_id);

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
CREATE INDEX IF NOT EXISTS idx_phase_tasks_plan_phase ON parax_phase_tasks (plan_id, phase, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_phase_tasks_run_order ON parax_phase_tasks (run_id, task_order);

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
CREATE INDEX IF NOT EXISTS idx_learnings_cat_key ON parax_learnings (project_id, category, topic_key);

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
CREATE INDEX IF NOT EXISTS idx_decisions_scope ON parax_decisions (project_id, scope, decided_at);
CREATE INDEX IF NOT EXISTS idx_decisions_supersedes ON parax_decisions (project_id, supersedes_id) WHERE supersedes_id IS NOT NULL;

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
CREATE INDEX IF NOT EXISTS idx_reviews_branch_kind ON parax_reviews (project_id, branch, kind);
CREATE INDEX IF NOT EXISTS idx_reviews_plan ON parax_reviews (plan_id) WHERE plan_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS parax_test_plans (${PROJECT_COLUMNS},
    source TEXT NOT NULL,
    branch TEXT NOT NULL,
    repo TEXT NOT NULL,
    generated_on TEXT NOT NULL,
    content TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_test_plans_branch ON parax_test_plans (project_id, branch);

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
CREATE INDEX IF NOT EXISTS idx_evidence_branch_label ON parax_test_evidence (project_id, branch, label, created_at);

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
CREATE UNIQUE INDEX IF NOT EXISTS idx_designs_taste_uq ON parax_designs (project_id) WHERE kind = 'taste';
CREATE UNIQUE INDEX IF NOT EXISTS idx_designs_run_uq ON parax_designs (project_id, kind, run_key) WHERE kind IN ('approval', 'feedback', 'feedback-pending', 'baseline', 'finalized', 'audit_index');
CREATE UNIQUE INDEX IF NOT EXISTS idx_designs_audit_uq ON parax_designs (project_id, run_key, domain) WHERE kind = 'audit';
CREATE INDEX IF NOT EXISTS idx_designs_locator ON parax_designs (project_id, kind, run_key, board_id, domain);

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
CREATE INDEX IF NOT EXISTS idx_qa_runs_state_owner ON parax_qa_runs (project_id, owner, state);
CREATE INDEX IF NOT EXISTS idx_qa_runs_plan ON parax_qa_runs (plan_id) WHERE plan_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS parax_project_configs (${PROJECT_COLUMNS},
    base_branch TEXT,
    branch_naming_mode TEXT,
    branch_naming_pattern TEXT,
    protected_branches_json TEXT NOT NULL DEFAULT '[]',
    no_test_bootstrap INTEGER NOT NULL DEFAULT 0,
    careful_patterns TEXT NOT NULL DEFAULT ''
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_project_configs_active ON parax_project_configs (project_id);

CREATE TABLE IF NOT EXISTS parax_context_checkpoints (${PROJECT_COLUMNS},
    user_id TEXT NOT NULL REFERENCES parax_users(id),
    checkpoint_key TEXT NOT NULL,
    branch TEXT NOT NULL,
    title TEXT NOT NULL,
    status TEXT NOT NULL,
    files_modified_json TEXT NOT NULL DEFAULT '[]',
    session_duration_s INTEGER,
    content TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_context_checkpoints_key ON parax_context_checkpoints (project_id, user_id, checkpoint_key);
CREATE INDEX IF NOT EXISTS idx_context_checkpoints_branch ON parax_context_checkpoints (project_id, user_id, branch);

CREATE TABLE IF NOT EXISTS parax_assets (${PROJECT_COLUMNS},
    rel_path TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    owner_table TEXT NOT NULL,
    owner_id TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_assets_owner ON parax_assets (owner_table, owner_id);
CREATE INDEX IF NOT EXISTS idx_assets_rel_path ON parax_assets (project_id, rel_path);

CREATE VIRTUAL TABLE IF NOT EXISTS parax_search_fts USING fts5(
    project_id UNINDEXED,
    source_table UNINDEXED,
    source_id UNINDEXED,
    title,
    content,
    tags
);
${PARAX_V3_DDL}${PARAX_V4_DDL}`;
