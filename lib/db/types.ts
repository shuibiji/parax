/**
 * @fileoverview 定义账号库与项目库的行类型和公共字段
 */

/**
 * 业务记录的主键及创建、修改和软删信息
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

/**
 * 账号库业务记录的设备和同步信息
 */
export interface AccountFields extends AuditFields {
    machine_id: string;
    sync_status: string; // 同步状态，初始为 pending
    server_seq: number; // 服务端序号，初始为 0
}

/**
 * 项目库业务记录通过项目标识关联账号库
 */
export interface ProjectFields extends AccountFields {
    project_id: string;
}

// SQLite 用 0 表示否，1 表示是
type Flag = 0 | 1;
// 创建分支时询问用户或按规则命名
type BranchNaming = "ask" | "smart";

/**
 * 账号库登记的项目及其远端地址
 */
export interface ProjectRow extends AccountFields {
    slug: string;
    name: string;
    description: string;
    git_remote: string | null;
    mirror_remotes_json: string; // 镜像仓库地址列表
}

/**
 * 本机用户身份，允许暂未关联设备
 */
export interface UserRow extends Omit<AccountFields, "machine_id"> {
    machine_id: string | null;
    username: string;
    email: string | null;
}

/**
 * 用户登记的设备及运行环境
 */
export interface MachineRow extends Omit<AccountFields, "machine_id"> {
    user_id: string;
    label: string;
    kind: string;
    hostname: string;
    os_type: string;
    arch: string;
    parax_version: string;
    agents_json: string; // 设备上登记的智能体列表
}

/**
 * 用户级偏好，开关留空时采用默认值
 */
export interface UserConfigRow extends AccountFields {
    user_id: string;
    routing_declined: Flag | null; // 用户是否拒绝配置路由
    branch_naming_default: BranchNaming | null;
    update_check: Flag | null; // 是否检查可用更新
    api_recovery_enabled: Flag | null; // 是否启用接口错误恢复
    external_reviews: "enabled" | "disabled" | null; // 外部评审开关
    skip_eng_review: Flag | null; // 是否跳过工程评审
    careful_patterns: string; // 需要操作确认的匹配规则
}

/**
 * 按键保存当前用户、设备等本机状态
 */
export interface SyncStateRow {
    state_key: string;
    updated_at: string;
    state_value: string;
}

/**
 * 正式方案的各个章节，缺席的章节为 null
 */
export interface PlanRow extends ProjectFields {
    plan_key: string; // 正式方案引用的末段，在同一项目的未删方案中唯一
    branch: string;
    title: string;
    supersedes_id: string | null; // 被当前方案取代的方案主键
    restore_point_id: string | null; // 关联的方案还原点
    implementation_tasks_placeholder: string | null; // 任务列表为空时展示的说明
    problem_statement: string | null;
    motivation: string | null;
    constraints: string | null;
    narrowest_wedge: string | null; // 最先验证的最小可行范围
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
    approved_mockups_json: string | null; // 已批准的效果图及其关联信息
    failure_modes_json: string | null; // 方案评审识别的失败模式
    eng_failure_modes_json: string | null; // 工程评审识别的失败模式
    implementation_tasks_json: string | null; // 按执行顺序保存的实施任务
    review_report: string | null;
}

/**
 * 捕获还原点时的方案原文与代码版本
 */
export interface PlanRestoreRow extends ProjectFields {
    plan_id: string;
    branch: string;
    commit_sha: string;
    captured_at: string;
    original_plan: string;
}

/**
 * 按功能保存的范围扩展方向
 */
export interface PlanDirectionRow extends ProjectFields {
    feature_name: string;
    feature_slug: string;
    mode: "SCOPE_EXPANSION" | "SELECTIVE_EXPANSION";
    branch: string;
    direction_date: string;
    status: "active" | "archived"; // 区分当前方向与归档方向
    archived_at: string | null;
    content: string;
}

/**
 * 关联正式方案的独立用例集
 */
export interface CaseRow extends ProjectFields {
    plan_id: string;
    content: string;
}

/**
 * 一次阶段评审产出的任务或空批次标记
 */
export interface PhaseTaskRow extends ProjectFields {
    run_id: string;
    record_kind: "task" | "empty-run"; // 区分实际任务与整批无任务的标记
    task_order: number; // 批内序号从 1 开始，0 留给空批次
    phase: "plan-review" | "plan-design-review" | "plan-case-review" | "plan-eng-review";
    plan_id: string;
    branch: string;
    commit_sha: string;
    priority: "P1" | "P2" | "P3" | null;
    component: string;
    files_json: string; // 关联文件路径列表
    effort_human: string;
    effort_cc: string;
    title: string;
    source_finding: string;
    verify: string;
}

/**
 * 项目经验及其来源和可信度
 */
export interface LearningRow extends ProjectFields {
    category: "pattern" | "pitfall" | "preference" | "architecture" | "tool" | "operational" | "investigation";
    topic_key: string; // 同一类别下可重复记录的主题标识
    insight: string;
    confidence: number;
    source: "observed" | "user-stated" | "inferred" | "cross-model" | null;
    skill_name: string | null;
    files_json: string | null; // 关联文件路径列表
    is_trusted: Flag; // 是否标记为可信经验
}

/**
 * 项目决定日志中的一条事件
 */
export interface DecisionRow extends ProjectFields {
    action: "decide" | "supersede" | "redact"; // 记录新决定、替代或撤回事件
    decision: string | null;
    rationale: string | null;
    alternatives: string | null;
    supersedes_id: string | null; // 被替代或撤回的决定主键
    scope: "repo" | "branch" | "issue";
    branch: string | null;
    issue_ref: string | null;
    decided_at: string;
    archived_at: string | null;
    session_ref: string | null;
    source: "user" | "skill" | "agent";
    confidence: number | null;
}

/**
 * 项目评审台账中的一条记录
 */
export interface ReviewRow extends ProjectFields {
    kind: "plan-review" | "plan-design-review" | "design-outside-voices" | "plan-eng-review"
        | "plan-case-review" | "autoplan-voices" | "outside-voice" | "adversarial-review"
        | "codex-review" | "design-review-lite" | "review" | "qa" | "ship" | "spec-review";
    status: "clean" | "issues_open" | "issues_found" | "issues" | "unverified" | "shipped" | null; // 评审结论，规格评审可留空
    mode: "SCOPE_EXPANSION" | "SELECTIVE_EXPANSION" | "HOLD_SCOPE" | "SCOPE_REDUCTION"
        | "FULL_REVIEW" | "SCOPE_REDUCED" | null;
    via: "ship" | "autoplan" | null; // 发起这次评审的上游流程
    branch: string | null;
    commit_sha: string | null;
    plan_id: string | null;
    details_json: string; // 各类评审特有的记录字段
}

/**
 * 工程评审或发布阶段生成的四节测试清单
 */
export interface TestPlanRow extends ProjectFields {
    source: "eng-review" | "ship";
    branch: string;
    repo: string;
    generated_on: string;
    plan_id: string | null;
    content: string;
}

/**
 * 按执行顺序追加的测试凭证
 */
export interface TestEvidenceRow extends ProjectFields {
    branch: string;
    label: string;
    command: string;
    is_redacted: Flag; // 命令是否已脱敏
    exit_code: number;
    duration_s: number;
    commit_sha: string | null;
    is_dirty: Flag | null; // 测试时工作树是否有改动，未知时为空
    log_rel_path: string | null; // 相对项目状态目录的测试日志路径
}

/**
 * 按类别保存的设计偏好、批准记录和审计产物
 */
export interface DesignRow extends ProjectFields {
    kind: "taste" | "approval" | "feedback" | "feedback-pending" | "baseline" | "finalized" | "audit_index" | "audit";
    run_key: string | null; // 设计运行标识，项目偏好无需填写
    board_id: string | null; // 关联的设计对比板标识
    domain: string | null;
    screen: string | null;
    branch: string | null;
    plan_id: string | null;
    content: string;
    meta_json: string; // 当前设计类别的结构化元数据
}

/**
 * 一次质量检查的执行状态、证据和报告
 */
export interface QaRunRow extends ProjectFields {
    owner: "qa" | "qa-only" | "ship";
    state: "open" | "finalized"; // 区分进行中与已定稿的运行
    result: "PASS" | "FAIL" | "UNVERIFIED" | null; // 最终检查结论，定稿前为空
    target_revision: string | null;
    commit_sha: string;
    source_dirty: Flag; // 检查期间工作树是否出现过改动
    baseline_run_id: string | null; // 用于对照的基准运行标识
    plan_id: string | null;
    finalized_at: string | null;
    report: string | null;
    details_json: string; // 检查范围、执行记录和问题明细
    visual_comparison_json: string | null; // 获批图片与实际截图的比对结果
}

/**
 * 当前项目的分支与测试设置
 */
export interface ProjectConfigRow extends ProjectFields {
    base_branch: string | null;
    branch_naming_mode: BranchNaming | null;
    branch_naming_pattern: string | null;
    protected_branches_json: string; // 受保护的分支列表
    no_test_bootstrap: Flag; // 是否跳过测试框架初始化
    careful_patterns: string; // 需要操作确认的匹配规则
}

/**
 * 当前用户保存的项目工作进度
 */
export interface CheckpointRow extends ProjectFields {
    checkpoint_key: string; // 同一项目、同一创建者的未删存档中唯一的键
    branch: string;
    title: string;
    status: "in-progress" | "completed"; // 保存进度时的任务状态
    files_modified_json: string; // 保存进度时的改动文件列表
    session_duration_s: number | null;
    content: string;
}

/**
 * 附件的归属与本机存储信息
 */
export interface AssetRow extends ProjectFields {
    rel_path: string;
    mime_type: string;
    size_bytes: number;
    owner_table: string; // 附件所属业务表
    owner_id: string; // 所属业务记录的主键
    remote_key: string | null; // 附件在远端存储中的对象键
    local_state: string; // 附件在本机的可用状态
}

/**
 * 全文索引中的来源标识与可检索正文
 */
export interface SearchFtsRow {
    source_table: string; // 索引对应的业务表名
    source_id: string; // 来源记录的主键
    title: string;
    content: string;
    tags: string;
}
