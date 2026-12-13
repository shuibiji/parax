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
    // 同步状态，初始值为 pending
    sync_status: string;
    // 服务端序号，初始值为 0
    server_seq: number;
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
    // 镜像仓库地址列表
    mirror_remotes_json: string;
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
    // 设备上登记的智能体列表
    agents_json: string;
}

/**
 * 用户级偏好，开关留空时采用默认值
 */
export interface UserConfigRow extends AccountFields {
    user_id: string;
    // 用户是否拒绝配置路由
    routing_declined: Flag | null;
    branch_naming_default: BranchNaming | null;
    // 是否检查可用更新
    update_check: Flag | null;
    // 接口出错后是否尝试恢复
    api_recovery_enabled: Flag | null;
    // 外部评审开关
    external_reviews: "enabled" | "disabled" | null;
    // 是否跳过工程评审
    skip_eng_review: Flag | null;
    // 命中这些规则的操作需先确认
    careful_patterns: string;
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
    // 正式方案引用的最后一段，在同一项目未删除的方案中唯一
    plan_key: string;
    branch: string;
    title: string;
    // 当前方案所替代的旧方案主键
    supersedes_id: string | null;
    // 关联的方案还原点
    restore_point_id: string | null;
    // 任务列表为空时展示的说明
    implementation_tasks_placeholder: string | null;
    problem_statement: string | null;
    motivation: string | null;
    constraints: string | null;
    // 优先验证的最小可行范围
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
    // 已批准的效果图及其关联信息
    approved_mockups_json: string | null;
    // 方案评审中发现的失败模式
    failure_modes_json: string | null;
    // 工程评审中发现的失败模式
    eng_failure_modes_json: string | null;
    // 按执行顺序保存的实施任务
    implementation_tasks_json: string | null;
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
    // 方向状态：生效中或已归档
    status: "active" | "archived";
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
    // 区分任务记录和空批次标记
    record_kind: "task" | "empty-run";
    // 批内序号从 1 开始，0 留给空批次
    task_order: number;
    phase: "plan-review" | "plan-design-review" | "plan-case-review" | "plan-eng-review";
    plan_id: string;
    branch: string;
    commit_sha: string;
    priority: "P1" | "P2" | "P3" | null;
    component: string;
    // 关联文件路径列表
    files_json: string;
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
    // 同一类别下的多条经验可共用一个主题标识
    topic_key: string;
    insight: string;
    confidence: number;
    source: "observed" | "user-stated" | "inferred" | "cross-model" | null;
    skill_name: string | null;
    // 关联文件路径列表
    files_json: string | null;
    // 是否标记为可信经验
    is_trusted: Flag;
}

/**
 * 项目决定日志中的一条事件
 */
export interface DecisionRow extends ProjectFields {
    // 新增、替换或撤回决定
    action: "decide" | "supersede" | "redact";
    decision: string | null;
    rationale: string | null;
    alternatives: string | null;
    // 被替代或撤回的决定主键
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

/**
 * 项目评审台账中的一条记录
 */
export interface ReviewRow extends ProjectFields {
    kind: "plan-review" | "plan-design-review" | "design-outside-voices" | "plan-eng-review"
        | "plan-case-review" | "autoplan-voices" | "outside-voice" | "adversarial-review"
        | "codex-review" | "design-review-lite" | "review" | "qa" | "ship" | "spec-review";
    // 评审结论，规格评审可留空
    status: "clean" | "issues_open" | "issues_found" | "issues" | "unverified" | "shipped" | null;
    mode: "SCOPE_EXPANSION" | "SELECTIVE_EXPANSION" | "HOLD_SCOPE" | "SCOPE_REDUCTION"
        | "FULL_REVIEW" | "SCOPE_REDUCED" | null;
    // 发起评审的流程
    via: "ship" | "autoplan" | null;
    branch: string | null;
    commit_sha: string | null;
    plan_id: string | null;
    // 各类评审特有的记录字段
    details_json: string;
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
    // 命令是否已脱敏
    is_redacted: Flag;
    exit_code: number;
    duration_s: number;
    commit_sha: string | null;
    // 测试时工作树是否有改动，未知时为空
    is_dirty: Flag | null;
    // 测试日志相对于项目状态目录的路径
    log_rel_path: string | null;
}

/**
 * 按类别保存的设计偏好、批准记录和审计产物
 */
export interface DesignRow extends ProjectFields {
    kind: "taste" | "approval" | "feedback" | "feedback-pending" | "baseline" | "finalized" | "audit_index" | "audit";
    // 设计运行标识，项目偏好无需填写
    run_key: string | null;
    // 关联的设计对比板标识
    board_id: string | null;
    domain: string | null;
    screen: string | null;
    branch: string | null;
    plan_id: string | null;
    content: string;
    // 当前设计类别的结构化元数据
    meta_json: string;
}

/**
 * 一次质量检查的执行状态、证据和报告
 */
export interface QaRunRow extends ProjectFields {
    owner: "qa" | "qa-only" | "ship";
    // 检查状态：进行中或已定稿
    state: "open" | "finalized";
    // 最终检查结论，定稿前为空
    result: "PASS" | "FAIL" | "UNVERIFIED" | null;
    target_revision: string | null;
    commit_sha: string;
    // 检查期间工作树是否出现过改动
    source_dirty: Flag;
    // 基准检查的运行标识
    baseline_run_id: string | null;
    plan_id: string | null;
    finalized_at: string | null;
    report: string | null;
    // 检查范围、执行记录和问题明细
    details_json: string;
    // 获批图片与实际截图的比对结果
    visual_comparison_json: string | null;
}

/**
 * 当前项目的分支与测试设置
 */
export interface ProjectConfigRow extends ProjectFields {
    base_branch: string | null;
    branch_naming_mode: BranchNaming | null;
    branch_naming_pattern: string | null;
    // 受保护的分支列表
    protected_branches_json: string;
    // 是否跳过测试框架初始化
    no_test_bootstrap: Flag;
    // 命中这些规则的操作需先确认
    careful_patterns: string;
}

/**
 * 当前用户保存的项目工作进度
 */
export interface CheckpointRow extends ProjectFields {
    // 同一用户在同一项目下的未删除存档须使用不同的键
    checkpoint_key: string;
    branch: string;
    title: string;
    // 保存进度时的任务状态
    status: "in-progress" | "completed";
    // 保存进度时的改动文件列表
    files_modified_json: string;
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
    // 附件所属业务表
    owner_table: string;
    // 所属业务记录的主键
    owner_id: string;
    // 附件在远端存储中的对象键
    remote_key: string | null;
    // 附件在本机的可用状态
    local_state: string;
}

/**
 * 全文索引中的来源标识与可检索正文
 */
export interface SearchFtsRow {
    // 索引对应的业务表名
    source_table: string;
    // 来源记录的主键
    source_id: string;
    title: string;
    content: string;
    tags: string;
}
