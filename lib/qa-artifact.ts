/**
 * @fileoverview 创建、校验并维护质量验证运行产物
 */
import {spawnSync} from "node:child_process";
import {randomUUID} from "node:crypto";
import {fileURLToPath} from "node:url";
import {
    chmodSync,
    existsSync,
    lstatSync,
    mkdirSync,
    readFileSync,
    readdirSync,
    realpathSync,
    rmSync,
    statSync,
    writeFileSync,
} from "node:fs";
import {basename, dirname, isAbsolute, join, relative, resolve, sep} from "node:path";

import {readVisualComparisonArtifact} from "./design-visual-comparison.ts";
import {
    withFileLock,
    writeFileAtomic,
} from "./file-transaction.ts";

// 质量验证运行的所有者
export type QaOwner = "qa" | "qa-only" | "ship";
// 质量验证运行的终态
export type QaRunStatus = "PASS" | "FAIL" | "UNVERIFIED";
// 单条执行记录的状态
export type QaRecordStatus = QaRunStatus | "NOT_APPLICABLE";
// 支持的执行类型
export type QaExecutionKind = "browser" | "http" | "command" | "visual";
// 用例证据状态
export type QaCaseStatus = "VALID" | "NOT_PROVIDED";

// 计划文件的身份信息
export interface QaPlanIdentity {
    path: string;
    basename: string;
}

// 执行或视觉证据的文件引用
export interface QaEvidenceReference {
    kind: "execution" | "visual";
    path: string;
    bytes: number;
}

// 单条断言的实际结果
export interface QaAssertionResult {
    name: string;
    passed: boolean;
    expected: string;
    actual: string;
}

// 一条可持久化的执行记录
export interface QaExecutionRecord {
    id: string;
    kind: QaExecutionKind;
    scope: string;
    required: boolean;
    terminal: boolean;
    status: QaRecordStatus;
    startedAt: string;
    finishedAt: string;
    exitCode: number | null;
    assertions: QaAssertionResult[];
    evidence: QaEvidenceReference[];
    unverifiedReason: string | null;
}

// 执行发现的问题记录
export interface QaIssueRecord {
    id: string;
    executionId: string;
    summary: string;
    disposition: "open" | "fixed" | "deferred";
}

// 问题对应的处理记录
export interface QaFixRecord {
    issueId: string;
    summary: string;
    files: string[];
}

// 问题的回归验证记录
export interface QaRegressionRecord {
    issueId: string;
    command: string;
    status: "RED" | "GREEN";
    executionId: string;
}

// 延后问题对应的待办记录
export interface QaTodoRecord {
    issueId: string;
    id: string;
    status: "deferred" | "pending-ship";
}

// 问题处理对应的提交记录
export interface QaCommitRecord {
    issueId: string;
    commit: string;
}

// 单次质量验证运行的完整状态
export interface QaRun {
    version: 1;
    runId: string;
    owner: QaOwner;
    state: "open" | "finalized";
    createdAt: string;
    finalizedAt: string | null;
    plan: QaPlanIdentity | null;
    caseEvidence: {status: QaCaseStatus; path: string | null};
    designEvidence: {paths: string[]};
    source: {commit: string; dirty: boolean; targetRevision: string | null};
    target: {requested: string; redacted: string};
    scopeLabels: string[];
    executions: QaExecutionRecord[];
    issues: QaIssueRecord[];
    fixes: QaFixRecord[];
    regressions: QaRegressionRecord[];
    todos: QaTodoRecord[];
    commits: QaCommitRecord[];
    baselineRunId: string | null;
    report: {path: string; bytes: number} | null;
    overall: QaRunStatus | null;
}

// 列表结果中的运行目录与状态
export interface ListedQaRun {
    runDir: string;
    run: QaRun;
}

// 判断运行是否仍与当前仓库状态一致的预期值
export interface QaCurrentExpectation {
    repoRoot: string;
    casePath: string | null;
    designPaths: string[];
    commit: string;
    dirty: boolean;
    targetRevision: string | null;
}

// 第四版通用唯一标识格式
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
// 运行内部标识格式
const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
// Git 提交散列格式
const COMMIT_ID = /^[a-f0-9]{40}$/;
// 证据文件名格式
const EVIDENCE_FILE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
// 通用敏感字段名格式
const SENSITIVE_KEY = /(?:^|[-_])(?:authorization|cookie|credentials?|password|secret|session|signature|token|api[-_]?key|private[-_]?key)(?:$|[-_])/i;
// 授权码类敏感字段名格式
const SENSITIVE_CODE_KEY = /^(?:code|auth[-_]?code|authorization[-_]?code|oauth[-_]?code)$/i;
// 单个证据文件的大小上限
const MAX_EVIDENCE_BYTES = 5 * 1024 * 1024;
// 报告文件的大小上限
const MAX_REPORT_BYTES = 5 * 1024 * 1024;
// 报告必须依次包含的标题
const QA_REPORT_HEADINGS = [
    "# QA Report",
    "## Run Identity",
    "## Requested Behavior and Scope",
    "## Scenario Coverage",
    "## Executions",
    "## Findings",
    "## Fixes and Regression",
    "## Deferred Work",
    "## Final Status",
] as const;
// QA 运行清单允许的顶层字段
const QA_RUN_FIELDS = [
    "version", "runId", "owner", "state", "createdAt", "finalizedAt", "plan",
    "caseEvidence", "designEvidence", "source", "target", "scopeLabels",
    "executions", "issues", "fixes", "regressions", "todos", "commits",
    "baselineRunId", "report", "overall",
] as const;
// QA 清单各嵌套对象允许的字段
const QA_PLAN_FIELDS = ["path", "basename"] as const;
const QA_CASE_FIELDS = ["status", "path"] as const;
const QA_DESIGN_FIELDS = ["paths"] as const;
const QA_SOURCE_FIELDS = ["commit", "dirty", "targetRevision"] as const;
const QA_TARGET_FIELDS = ["requested", "redacted"] as const;
const QA_EXECUTION_FIELDS = [
    "id", "kind", "scope", "required", "terminal", "status", "startedAt",
    "finishedAt", "exitCode", "assertions", "evidence", "unverifiedReason",
] as const;
const QA_ASSERTION_FIELDS = ["name", "passed", "expected", "actual"] as const;
const QA_EVIDENCE_FIELDS = ["kind", "path", "bytes"] as const;
const QA_ISSUE_FIELDS = ["id", "executionId", "summary", "disposition"] as const;
const QA_FIX_FIELDS = ["issueId", "summary", "files"] as const;
const QA_REGRESSION_FIELDS = ["issueId", "command", "status", "executionId"] as const;
const QA_TODO_FIELDS = ["issueId", "id", "status"] as const;
const QA_COMMIT_FIELDS = ["issueId", "commit"] as const;
const QA_REPORT_FIELDS = ["path", "bytes"] as const;
// 计划文件名的固定格式
const PLAN_BASENAME = /^.+-plan-\d{8}-\d{6}\.md$/;
// QA 状态和报告原子替换使用的临时文件格式
const QA_TEMP_FILE = /^(?:run\.json|report\.md)\.\d+\.[0-9a-f-]{36}\.tmp$/i;

/**
 * 校验并规范化 QA 运行目录
 * @param runDir QA 运行目录
 * @returns 规范绝对路径
 */
function canonicalQaRunDirectory(runDir: string): string {
    const target = resolve(runDir);
    const runsDir = dirname(target);
    const slugDir = dirname(runsDir);
    if (
        !UUID.test(basename(target))
        || basename(runsDir) !== "qa-runs"
        || !ID.test(basename(slugDir))
        || basename(dirname(slugDir)) !== "projects"
    ) {
        throw new Error(`invalid QA run directory: ${runDir}`);
    }
    return target;
}

/**
 * 返回 QA 运行事务锁目标
 * @param runDir QA 运行目录
 * @returns 运行目录同级的锁目标
 */
function qaRunLockTarget(runDir: string): string {
    const canonical = canonicalQaRunDirectory(runDir);
    return join(dirname(canonical), `.parax-qa-run-${basename(canonical)}`);
}

/**
 * 在跨进程锁内执行 QA 运行事务
 * @param runDir QA 运行目录
 * @param label 事务错误标签
 * @param action 锁内操作
 * @returns 操作结果
 */
function withQaRunTransaction<T>(
    runDir: string,
    label: string,
    action: () => T,
): T {
    const canonical = canonicalQaRunDirectory(runDir);
    return withFileLock(qaRunLockTarget(canonical), label, action);
}

/**
 * 删除 QA 状态和报告的原子替换临时文件
 * @param runDir QA 运行目录
 */
function cleanupQaRunTemps(runDir: string): void {
    if (!existsSync(runDir)) {
        return;
    }
    for (const name of readdirSync(runDir)) {
        if (QA_TEMP_FILE.test(name)) {
            rmSync(join(runDir, name), {force: true});
        }
    }
}

/**
 * 序列化规范 QA 运行状态
 * @param run QA 运行状态
 * @returns 带一个结尾换行的 JSON
 */
function serializeQaRun(run: QaRun): string {
    return `${JSON.stringify(run, null, 2)}\n`;
}

/**
 * 判断值是否为普通键值记录
 * @param value 待检查的值
 * @returns 值是否为普通对象
 */
function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * 判断记录是否只含指定字段
 * @param value 待检查的记录
 * @param fields 允许出现的全部字段
 * @returns 字段是否完全匹配
 */
function exactFields(
    value: Record<string, unknown>,
    fields: readonly string[],
): boolean {
    const actual = Object.keys(value).sort();
    const expected = [...fields].sort();
    return actual.length === expected.length
        && actual.every((field, index) => field === expected[index]);
}

/**
 * 判断值是否为规范时间文本
 * @param value 待检查的值
 * @returns 值是否为规范时间文本
 */
function validDate(value: unknown): value is string {
    if (typeof value !== "string") {
        return false;
    }
    try {
        return new Date(value).toISOString() === value;
    } catch {
        return false;
    }
}

/**
 * 判断子路径是否位于父目录内
 * @param parent 父目录
 * @param child 子路径
 * @returns 子路径是否位于父目录内
 */
function inside(parent: string, child: string): boolean {
    const relativePath = relative(parent, child);
    return relativePath === ""
        || (
            relativePath !== ".."
            && !relativePath.startsWith(`..${sep}`)
            && !isAbsolute(relativePath)
        );
}

/**
 * 判断字段名是否表示敏感信息
 * @param value 字段名
 * @returns 字段是否敏感
 */
function sensitiveKey(value: string): boolean {
    const normalized = value.replace(/([a-z0-9])([A-Z])/g, "$1_$2");
    return SENSITIVE_KEY.test(normalized) || SENSITIVE_CODE_KEY.test(normalized);
}

/**
 * 隐去文本中的敏感字段值
 * @param value 原始文本
 * @returns 脱敏后的文本
 */
function redactText(value: string): string {
    let result = value.replace(
        /\b(authorization|cookie|password|secret|session|token)\b\s*[:=]\s*([^\s,;&]+)/gi,
        "$1=[REDACTED]",
    );
    try {
        const url = new URL(result);
        for (const key of [...url.searchParams.keys()]) {
            if (sensitiveKey(key)) {
                url.searchParams.set(key, "[REDACTED]");
            }
        }
        const fragment = new URLSearchParams(url.hash.replace(/^#/, ""));
        let changed = false;
        for (const key of [...fragment.keys()]) {
            if (!sensitiveKey(key)) {
                continue;
            }
            fragment.set(key, "[REDACTED]");
            changed = true;
        }
        if (changed) {
            url.hash = fragment.toString();
        }
        result = url.href;
    } catch {
        // 非网址文本已通过普通字段匹配完成脱敏
    }
    return result;
}

/**
 * 递归隐去任意值中的敏感内容
 * @param value 原始值
 * @param key 当前字段名
 * @returns 脱敏后的值
 */
function redactValue(value: unknown, key = ""): unknown {
    if (sensitiveKey(key)) {
        return "[REDACTED]";
    }
    if (typeof value === "string") {
        return redactText(value);
    }
    if (Array.isArray(value)) {
        return value.map((item) => redactValue(item));
    }
    if (isRecord(value)) {
        return Object.fromEntries(
            Object.entries(value).map(
                ([itemKey, item]) => [itemKey, redactValue(item, itemKey)],
            ),
        );
    }
    return value;
}

/**
 * 读取当前仓库的提交号
 * @param repoRoot 仓库根目录
 */
export function qaSourceCommit(repoRoot: string): string {
    const result = spawnSync("git", ["-C", repoRoot, "rev-parse", "HEAD"], {encoding: "utf8"});
    if (result.status !== 0) {
        throw new Error(result.stderr.trim() || "cannot read source commit");
    }
    return result.stdout.trim();
}

/**
 * 检查工作树中是否有未提交的改动
 * @param repoRoot 仓库根目录
 */
export function qaSourceDirty(repoRoot: string): boolean {
    const result = spawnSync("git", ["-C", repoRoot, "status", "--porcelain", "--untracked-files=normal"], {encoding: "utf8"});
    if (result.status !== 0) {
        throw new Error(result.stderr.trim() || "cannot read worktree status");
    }
    return result.stdout !== "";
}

/**
 * 判断值是否为有效计划身份或空值
 * @param value 待检查的值
 * @returns 值是否符合计划身份结构
 */
function validPlan(value: unknown): value is QaPlanIdentity | null {
    if (value === null) {
        return true;
    }
    return isRecord(value)
        && exactFields(value, QA_PLAN_FIELDS)
        && typeof value.path === "string" && isAbsolute(value.path)
        && typeof value.basename === "string" && value.basename === basename(value.path)
        && PLAN_BASENAME.test(value.basename);
}

/**
 * 判断证据引用是否有效且位于运行目录内
 * @param value 待检查的值
 * @param runDir 运行目录
 * @param recordId 所属执行记录标识
 * @returns 值是否为有效证据引用
 */
function validEvidence(
    value: unknown,
    runDir: string,
    recordId: string,
): value is QaEvidenceReference {
    if (
        !isRecord(value)
        || !exactFields(value, QA_EVIDENCE_FIELDS)
        || !["execution", "visual"].includes(value.kind as string)
        || typeof value.path !== "string"
        || !isAbsolute(value.path)
        || !Number.isInteger(value.bytes)
        || (value.bytes as number) < 0
        || (value.bytes as number) > MAX_EVIDENCE_BYTES
    ) {
        return false;
    }
    const expected = value.kind === "visual"
        ? join(runDir, "evidence", "visual", "visual-comparisons.json")
        : join(
            runDir,
            "evidence",
            "executions",
            recordId,
            basename(value.path),
        );
    if (
        resolve(value.path) !== resolve(expected)
        || (value.kind === "execution" && !EVIDENCE_FILE.test(basename(value.path)))
    ) {
        return false;
    }
    try {
        const evidenceStat = lstatSync(value.path);
        return !evidenceStat.isSymbolicLink()
            && evidenceStat.isFile()
            && evidenceStat.size === value.bytes
            && inside(realpathSync(runDir), realpathSync(value.path));
    } catch {
        return false;
    }
}

/**
 * 判断值是否为有效断言结果
 * @param value 待检查的值
 * @returns 值是否为有效断言
 */
function validAssertion(value: unknown): value is QaAssertionResult {
    return isRecord(value)
        && exactFields(value, QA_ASSERTION_FIELDS)
        && typeof value.name === "string" && value.name.trim() !== ""
        && typeof value.passed === "boolean"
        && typeof value.expected === "string"
        && typeof value.actual === "string";
}

/**
 * 判断值是否为有效执行记录
 * @param value 待检查的值
 * @param runDir 运行目录
 * @param scopes 允许的范围标签
 * @returns 值是否为有效执行记录
 */
function validExecution(
    value: unknown,
    runDir: string,
    scopes: readonly string[],
): value is QaExecutionRecord {
    if (
        !isRecord(value)
        || !exactFields(value, QA_EXECUTION_FIELDS)
        || typeof value.id !== "string"
        || !ID.test(value.id)
        || !["browser", "http", "command", "visual"].includes(value.kind as string)
        || typeof value.scope !== "string"
        || !scopes.includes(value.scope)
        || typeof value.required !== "boolean"
        || typeof value.terminal !== "boolean"
        || !["PASS", "FAIL", "UNVERIFIED", "NOT_APPLICABLE"].includes(
            value.status as string,
        )
        || !validDate(value.startedAt)
        || !validDate(value.finishedAt)
        || value.finishedAt < value.startedAt
        || !(value.exitCode === null || Number.isInteger(value.exitCode))
        || !Array.isArray(value.assertions)
        || !value.assertions.every(validAssertion)
        || !Array.isArray(value.evidence)
        || !value.evidence.every((item) => validEvidence(item, runDir, value.id as string))
        || !(value.unverifiedReason === null || typeof value.unverifiedReason === "string")
    ) {
        return false;
    }
    const status = value.status as QaRecordStatus;
    if (
        status === "PASS"
        && (
            value.assertions.length === 0
            || value.assertions.some((item) => !item.passed)
            || value.unverifiedReason !== null
        )
    ) {
        return false;
    }
    if (
        status === "FAIL"
        && (
            !value.assertions.some((item) => !item.passed)
            || value.unverifiedReason !== null
        )
    ) {
        return false;
    }
    if (
        status === "UNVERIFIED"
        && (
            value.assertions.length !== 0
            || !(value.unverifiedReason as string | null)?.trim()
        )
    ) {
        return false;
    }
    if (
        status === "NOT_APPLICABLE"
        && (
            value.required
            || !value.terminal
            || value.exitCode !== null
            || value.assertions.length !== 0
            || value.evidence.length !== 0
            || value.unverifiedReason !== null
        )
    ) {
        return false;
    }
    if (!value.terminal && !(value.required && status === "FAIL")) {
        return false;
    }
    return true;
}

/**
 * 判断值是否为有效问题记录
 * @param value 待检查的值
 * @returns 值是否为有效问题记录
 */
function validIssue(value: unknown): value is QaIssueRecord {
    return isRecord(value)
        && exactFields(value, QA_ISSUE_FIELDS)
        && typeof value.id === "string" && ID.test(value.id)
        && typeof value.executionId === "string" && ID.test(value.executionId)
        && typeof value.summary === "string" && value.summary.trim() !== ""
        && ["open", "fixed", "deferred"].includes(value.disposition as string);
}

/**
 * 判断值是否为有效处理记录
 * @param value 待检查的值
 * @returns 值是否为有效处理记录
 */
function validFix(value: unknown): value is QaFixRecord {
    return isRecord(value)
        && exactFields(value, QA_FIX_FIELDS)
        && typeof value.issueId === "string" && ID.test(value.issueId)
        && typeof value.summary === "string" && value.summary.trim() !== ""
        && Array.isArray(value.files) && value.files.length > 0
        && value.files.every((item) => typeof item === "string" && item.trim() !== "");
}

/**
 * 判断值是否为有效回归记录
 * @param value 待检查的值
 * @returns 值是否为有效回归记录
 */
function validRegression(value: unknown): value is QaRegressionRecord {
    return isRecord(value)
        && exactFields(value, QA_REGRESSION_FIELDS)
        && typeof value.issueId === "string" && ID.test(value.issueId)
        && typeof value.command === "string" && value.command.trim() !== ""
        && ["RED", "GREEN"].includes(value.status as string)
        && typeof value.executionId === "string" && ID.test(value.executionId);
}

/**
 * 判断值是否为有效待办记录
 * @param value 待检查的值
 * @returns 值是否为有效待办记录
 */
function validTodo(value: unknown): value is QaTodoRecord {
    return isRecord(value)
        && exactFields(value, QA_TODO_FIELDS)
        && typeof value.issueId === "string" && ID.test(value.issueId)
        && typeof value.id === "string" && ID.test(value.id)
        && ["deferred", "pending-ship"].includes(value.status as string);
}

/**
 * 判断值是否为有效提交记录
 * @param value 待检查的值
 * @returns 值是否为有效提交记录
 */
function validCommit(value: unknown): value is QaCommitRecord {
    return isRecord(value)
        && exactFields(value, QA_COMMIT_FIELDS)
        && typeof value.issueId === "string" && ID.test(value.issueId)
        && typeof value.commit === "string" && COMMIT_ID.test(value.commit);
}

/**
 * 规范化 QA 执行记录及其嵌套字段顺序
 * @param value 已校验的执行记录
 * @returns 固定字段顺序的执行记录
 */
function canonicalExecution(value: QaExecutionRecord): QaExecutionRecord {
    return {
        id: value.id,
        kind: value.kind,
        scope: value.scope,
        required: value.required,
        terminal: value.terminal,
        status: value.status,
        startedAt: value.startedAt,
        finishedAt: value.finishedAt,
        exitCode: value.exitCode,
        assertions: value.assertions.map((item) => ({
            name: item.name,
            passed: item.passed,
            expected: item.expected,
            actual: item.actual,
        })),
        evidence: value.evidence.map((item) => ({
            kind: item.kind,
            path: item.path,
            bytes: item.bytes,
        })),
        unverifiedReason: value.unverifiedReason,
    };
}

/**
 * 规范化完整 QA 运行及其所有嵌套字段顺序
 * @param value 已通过业务校验的运行状态
 * @returns 固定字段顺序的运行状态
 */
function canonicalQaRun(value: QaRun): QaRun {
    return {
        version: 1,
        runId: value.runId,
        owner: value.owner,
        state: value.state,
        createdAt: value.createdAt,
        finalizedAt: value.finalizedAt,
        plan: value.plan === null ? null : {
            path: value.plan.path,
            basename: value.plan.basename,
        },
        caseEvidence: {
            status: value.caseEvidence.status,
            path: value.caseEvidence.path,
        },
        designEvidence: {
            paths: [...value.designEvidence.paths],
        },
        source: {
            commit: value.source.commit,
            dirty: value.source.dirty,
            targetRevision: value.source.targetRevision,
        },
        target: {
            requested: value.target.requested,
            redacted: value.target.redacted,
        },
        scopeLabels: [...value.scopeLabels],
        executions: value.executions.map(canonicalExecution),
        issues: value.issues.map((item) => ({
            id: item.id,
            executionId: item.executionId,
            summary: item.summary,
            disposition: item.disposition,
        })),
        fixes: value.fixes.map((item) => ({
            issueId: item.issueId,
            summary: item.summary,
            files: [...item.files],
        })),
        regressions: value.regressions.map((item) => ({
            issueId: item.issueId,
            command: item.command,
            status: item.status,
            executionId: item.executionId,
        })),
        todos: value.todos.map((item) => ({
            issueId: item.issueId,
            id: item.id,
            status: item.status,
        })),
        commits: value.commits.map((item) => ({
            issueId: item.issueId,
            commit: item.commit,
        })),
        baselineRunId: value.baselineRunId,
        report: value.report === null ? null : {
            path: value.report.path,
            bytes: value.report.bytes,
        },
        overall: value.overall,
    };
}

/**
 * 解析并完整校验运行产物
 * @param value 原始运行数据
 * @param runDir 运行目录
 * @returns 有效运行；校验失败时返回 null
 */
function parseQaRun(value: unknown, runDir: string): QaRun | null {
    if (
        !isRecord(value)
        || !exactFields(value, QA_RUN_FIELDS)
        || value.version !== 1
        || typeof value.runId !== "string"
        || !UUID.test(value.runId)
        || value.runId !== basename(runDir)
        || !["qa", "qa-only", "ship"].includes(value.owner as string)
        || !["open", "finalized"].includes(value.state as string)
        || !validDate(value.createdAt)
        || !(value.finalizedAt === null || validDate(value.finalizedAt))
        || !validPlan(value.plan)
    ) {
        return null;
    }
    if (
        !isRecord(value.caseEvidence)
        || !exactFields(value.caseEvidence, QA_CASE_FIELDS)
        || !["VALID", "NOT_PROVIDED"].includes(value.caseEvidence.status as string)
        || (value.caseEvidence.status === "VALID"
            ? typeof value.caseEvidence.path !== "string" || !isAbsolute(value.caseEvidence.path)
            : value.caseEvidence.path !== null)
    ) {
        return null;
    }
    if (
        !isRecord(value.designEvidence)
        || !exactFields(value.designEvidence, QA_DESIGN_FIELDS)
        || !Array.isArray(value.designEvidence.paths)
        || !value.designEvidence.paths.every(
            (item) => typeof item === "string" && isAbsolute(item),
        )
        || new Set(value.designEvidence.paths).size !== value.designEvidence.paths.length
    ) {
        return null;
    }
    if (
        !isRecord(value.source)
        || !exactFields(value.source, QA_SOURCE_FIELDS)
        || typeof value.source.commit !== "string"
        || !COMMIT_ID.test(value.source.commit)
        || typeof value.source.dirty !== "boolean"
        || !(
            value.source.targetRevision === null
            || typeof value.source.targetRevision === "string"
        )
        || !isRecord(value.target)
        || !exactFields(value.target, QA_TARGET_FIELDS)
        || typeof value.target.requested !== "string"
        || typeof value.target.redacted !== "string"
        || value.target.requested !== value.target.redacted
    ) {
        return null;
    }
    if (
        !Array.isArray(value.scopeLabels)
        || value.scopeLabels.length === 0
        || !value.scopeLabels.every((item) => typeof item === "string" && ID.test(item))
        || new Set(value.scopeLabels).size !== value.scopeLabels.length
        || !Array.isArray(value.executions)
        || !value.executions.every(
            (item) => validExecution(item, runDir, value.scopeLabels as string[]),
        )
        || new Set(
            value.executions.map((item) => (item as QaExecutionRecord).id),
        ).size !== value.executions.length
    ) {
        return null;
    }
    if (
        !Array.isArray(value.issues)
        || !value.issues.every(validIssue)
        || !Array.isArray(value.fixes)
        || !value.fixes.every(validFix)
        || !Array.isArray(value.regressions)
        || !value.regressions.every(validRegression)
        || !Array.isArray(value.todos)
        || !value.todos.every(validTodo)
        || !Array.isArray(value.commits)
        || !value.commits.every(validCommit)
        || !(
            value.baselineRunId === null
            || (typeof value.baselineRunId === "string" && UUID.test(value.baselineRunId))
        )
        || !(
            value.overall === null
            || ["PASS", "FAIL", "UNVERIFIED"].includes(value.overall as string)
        )
    ) {
        return null;
    }
    const executions = value.executions as QaExecutionRecord[];
    const issues = value.issues as QaIssueRecord[];
    const fixes = value.fixes as QaFixRecord[];
    const regressions = value.regressions as QaRegressionRecord[];
    const todos = value.todos as QaTodoRecord[];
    const commits = value.commits as QaCommitRecord[];
    const executionIds = new Set(executions.map((item) => item.id));
    const issueIds = new Set(issues.map((item) => item.id));
    if (
        issueIds.size !== issues.length
        || new Set(todos.map((item) => item.id)).size !== todos.length
        || issues.some((item) => !executionIds.has(item.executionId))
        || [...fixes, ...regressions, ...todos, ...commits]
            .some((item) => !issueIds.has(item.issueId))
        || regressions.some((item) => !executionIds.has(item.executionId))
    ) {
        return null;
    }
    const state = value.state as QaRun["state"];
    if (state === "open") {
        if (
            value.finalizedAt !== null
            || value.report !== null
            || value.overall !== null
        ) {
            return null;
        }
    } else {
        const reportPath = join(runDir, "report.md");
        if (
            !validDate(value.finalizedAt)
            || value.finalizedAt < value.createdAt
            || !isRecord(value.report)
            || !exactFields(value.report, QA_REPORT_FIELDS)
            || value.report.path !== reportPath
            || !Number.isInteger(value.report.bytes)
            || (value.report.bytes as number) < 1
            || (value.report.bytes as number) > MAX_REPORT_BYTES
            || !["PASS", "FAIL", "UNVERIFIED"].includes(value.overall as string)
            || value.overall !== overallStatus(executions)
            || !value.scopeLabels.every(
                (scope) => executions.some(
                    (item) => item.scope === scope && item.terminal,
                ),
            )
            || !executions.some((item) => item.required && item.terminal)
        ) {
            return null;
        }
        try {
            const reportContent = readCanonicalQaReport(
                reportPath,
                value.overall as QaRunStatus,
            );
            if (Buffer.byteLength(reportContent) !== value.report.bytes) {
                return null;
            }
        } catch {
            return null;
        }
    }
    return canonicalQaRun(value as unknown as QaRun);
}

/**
 * 以受限权限原子写入运行状态
 * @param runDir 运行目录
 * @param run 运行状态
 * @returns 无返回值
 */
function writeRun(runDir: string, run: QaRun): void {
    const canonicalRunDir = canonicalQaRunDirectory(runDir);
    const canonical = canonicalQaRun(run);
    mkdirSync(canonicalRunDir, {recursive: true, mode: 0o700});
    chmodSync(canonicalRunDir, 0o700);
    const target = join(canonicalRunDir, "run.json");
    writeFileAtomic(target, serializeQaRun(canonical), 0o600);
    chmodSync(target, 0o600);
    readQaRunUnlocked(canonicalRunDir);
}

/**
 * 比较两个字符串集合是否相同
 * @param left 左侧集合
 * @param right 右侧集合
 * @returns 两个集合是否包含相同字符串
 */
function sameStrings(left: readonly string[], right: readonly string[]): boolean {
    const sortedLeft = [...left].sort();
    const sortedRight = [...right].sort();
    return sortedLeft.length === sortedRight.length
        && sortedLeft.every((item, index) => item === sortedRight[index]);
}

/**
 * 创建并持久化新的开放质量验证运行
 * @param options 运行身份、证据、来源和范围
 * @returns 新运行目录及状态
 */
export function createQaRun(options: {
    stateRoot: string;
    slug: string;
    owner: QaOwner;
    plan: QaPlanIdentity | null;
    caseEvidence: QaRun["caseEvidence"];
    designEvidence: QaRun["designEvidence"];
    source: QaRun["source"];
    requestedTarget: string;
    scopeLabels: string[];
    baselineRunId: string | null;
    runId?: string;
    now?: Date;
}): {runDir: string; run: QaRun} {
    if (!ID.test(options.slug)) {
        throw new Error("invalid QA project slug");
    }
    const runId = options.runId ?? randomUUID();
    if (!UUID.test(runId)) {
        throw new Error("invalid QA run ID");
    }
    if (!validPlan(options.plan)) {
        throw new Error("invalid QA Plan identity");
    }
    if (
        !COMMIT_ID.test(options.source.commit)
        || typeof options.source.dirty !== "boolean"
        || !(
            options.source.targetRevision === null
            || typeof options.source.targetRevision === "string"
        )
    ) {
        throw new Error("invalid QA source or checkout identity");
    }
    if (options.caseEvidence.status === "VALID"
        ? !options.caseEvidence.path || !isAbsolute(options.caseEvidence.path)
        : options.caseEvidence.path !== null) {
        throw new Error("invalid QA CASE path");
    }
    if (options.designEvidence.paths.some((item) => !isAbsolute(item))) {
        throw new Error("invalid QA Design path");
    }
    if (
        options.scopeLabels.length === 0
        || options.scopeLabels.some((item) => !ID.test(item))
        || new Set(options.scopeLabels).size !== options.scopeLabels.length
    ) {
        throw new Error("invalid QA scope labels");
    }
    if (options.baselineRunId !== null && !UUID.test(options.baselineRunId)) {
        throw new Error("invalid QA baseline run ID");
    }
    const runDir = join(options.stateRoot, "projects", options.slug, "qa-runs", runId);
    return withQaRunTransaction(runDir, "QA run creation", () => {
        const target = redactText(options.requestedTarget);
        if (existsSync(runDir)) {
            const runDirStat = lstatSync(runDir);
            if (runDirStat.isSymbolicLink() || !runDirStat.isDirectory()) {
                throw new Error(`invalid QA run candidate: ${runDir}`);
            }
        }
        cleanupQaRunTemps(runDir);
        if (existsSync(join(runDir, "run.json"))) {
            const existing = readQaRun(runDir);
            const same = existing.owner === options.owner
                && existing.plan?.path === options.plan?.path
                && existing.caseEvidence.status === options.caseEvidence.status
                && existing.caseEvidence.path === options.caseEvidence.path
                && sameStrings(existing.designEvidence.paths, options.designEvidence.paths)
                && existing.source.commit === options.source.commit
                && existing.source.dirty === options.source.dirty
                && existing.source.targetRevision === options.source.targetRevision
                && existing.target.redacted === target
                && sameStrings(existing.scopeLabels, options.scopeLabels)
                && existing.baselineRunId === options.baselineRunId;
            if (same) {
                return {runDir, run: existing};
            }
            throw new Error(`QA run identity conflict: ${runId}`);
        }
        if (existsSync(runDir) && readdirSync(runDir).length > 0) {
            throw new Error(`incomplete QA run candidate: missing run.json in ${runDir}`);
        }
        const timestamp = (options.now ?? new Date()).toISOString();
        const run: QaRun = {
            version: 1,
            runId,
            owner: options.owner,
            state: "open",
            createdAt: timestamp,
            finalizedAt: null,
            plan: options.plan,
            caseEvidence: options.caseEvidence,
            designEvidence: options.designEvidence,
            source: options.source,
            target: {requested: target, redacted: target},
            scopeLabels: [...options.scopeLabels],
            executions: [],
            issues: [],
            fixes: [],
            regressions: [],
            todos: [],
            commits: [],
            baselineRunId: options.baselineRunId,
            report: null,
            overall: null,
        };
        writeRun(runDir, run);
        return {runDir, run};
    });
}

/**
 * 在锁内严格读取并校验质量验证运行
 * @param runDir 运行目录
 * @returns 通过完整校验的运行状态
 */
function readQaRunUnlocked(runDir: string): QaRun {
    const canonicalRunDir = canonicalQaRunDirectory(runDir);
    let directoryStat;
    try {
        directoryStat = lstatSync(canonicalRunDir);
    } catch (error) {
        throw new Error(`cannot read QA run in ${canonicalRunDir}: ${(error as Error).message}`);
    }
    if (directoryStat.isSymbolicLink() || !directoryStat.isDirectory()) {
        throw new Error(`invalid QA run directory: ${canonicalRunDir}`);
    }
    const path = join(canonicalRunDir, "run.json");
    let stats;
    try {
        stats = lstatSync(path);
    } catch (error) {
        throw new Error(`cannot read QA run in ${canonicalRunDir}: ${(error as Error).message}`);
    }
    if (stats.isSymbolicLink() || !stats.isFile()) {
        throw new Error(`invalid QA run file in ${canonicalRunDir}`);
    }
    const bytes = readFileSync(path);
    if (bytes.byteLength === 0) {
        throw new Error(`invalid QA run canonical bytes in ${canonicalRunDir}`);
    }
    let content: string;
    try {
        content = new TextDecoder("utf-8", {fatal: true}).decode(bytes);
    } catch {
        throw new Error(`invalid QA run UTF-8 in ${canonicalRunDir}`);
    }
    if (
        content.includes("\0")
        || content.includes("\r")
        || !content.endsWith("\n")
        || content.endsWith("\n\n")
    ) {
        throw new Error(`invalid QA run canonical bytes in ${canonicalRunDir}`);
    }
    let value: unknown;
    try {
        value = JSON.parse(content) as unknown;
    } catch (error) {
        throw new Error(`cannot parse QA run in ${canonicalRunDir}: ${(error as Error).message}`);
    }
    const run = parseQaRun(value, canonicalRunDir);
    if (!run) {
        throw new Error(`invalid QA run in ${canonicalRunDir}`);
    }
    if (content !== serializeQaRun(run)) {
        throw new Error(`invalid QA run canonical structure in ${canonicalRunDir}`);
    }
    return run;
}

/**
 * 严格读取并校验质量验证运行
 * @param runDir 运行目录
 * @returns 通过完整校验的运行状态
 */
export function readQaRun(runDir: string): QaRun {
    const canonicalRunDir = canonicalQaRunDirectory(runDir);
    return withQaRunTransaction(
        canonicalRunDir,
        "QA run read",
        () => readQaRunUnlocked(canonicalRunDir),
    );
}

/**
 * 写入脱敏的质量验证证据
 * @param runDir 运行目录
 * @param recordId 执行记录标识
 * @param fileName 证据文件名
 * @param value 待保存的值
 * @param kind 证据类型
 * @returns 新建或复用的证据引用
 */
function writeQaEvidenceUnlocked(
    runDir: string,
    recordId: string,
    fileName: string,
    value: unknown,
    kind: QaEvidenceReference["kind"] = "execution",
): QaEvidenceReference {
    const run = readQaRun(runDir);
    if (!ID.test(recordId) || !EVIDENCE_FILE.test(fileName)) {
        throw new Error("invalid QA evidence identity");
    }
    let root: string;
    if (kind === "visual") {
        root = join(runDir, "evidence", "visual");
    } else {
        root = join(runDir, "evidence", "executions", recordId);
    }
    const path = join(root, fileName);
    const content = `${JSON.stringify(redactValue(value), null, 2)}\n`;
    const bytes = Buffer.byteLength(content);
    if (bytes > MAX_EVIDENCE_BYTES) {
        throw new Error("QA evidence exceeds size limit");
    }
    if (existsSync(path)) {
        const evidenceStat = lstatSync(path);
        if (evidenceStat.isSymbolicLink() || !evidenceStat.isFile()) {
            throw new Error(`QA evidence must be a regular file: ${fileName}`);
        }
        const existing = readFileSync(path, "utf8");
        if (existing !== content) {
            throw new Error(`QA evidence already exists with different content: ${fileName}`);
        }
        return {
            kind,
            path,
            bytes: Buffer.byteLength(existing),
        };
    }
    if (run.state !== "open") {
        throw new Error("finalized QA run cannot accept evidence");
    }
    mkdirSync(root, {recursive: true, mode: 0o700});
    writeFileAtomic(path, content, 0o600);
    chmodSync(path, 0o600);
    if (readFileSync(path, "utf8") !== content) {
        throw new Error(`QA evidence readback failed: ${fileName}`);
    }
    return {kind, path, bytes};
}

/**
 * 在事务中写入脱敏的质量验证证据
 * @param runDir 运行目录
 * @param recordId 执行记录标识
 * @param fileName 证据文件名
 * @param value 待保存的值
 * @param kind 证据类型
 * @returns 新建或复用的证据引用
 */
export function writeQaEvidence(
    runDir: string,
    recordId: string,
    fileName: string,
    value: unknown,
    kind: QaEvidenceReference["kind"] = "execution",
): QaEvidenceReference {
    const canonicalRunDir = canonicalQaRunDirectory(runDir);
    return withQaRunTransaction(
        canonicalRunDir,
        "QA evidence write",
        () => writeQaEvidenceUnlocked(
            canonicalRunDir,
            recordId,
            fileName,
            value,
            kind,
        ),
    );
}

/**
 * 引用运行目录内已完成的视觉比较证据
 * @param runDir 运行目录
 * @param path 视觉证据路径
 * @returns 校验后的视觉证据引用
 */
export function referenceQaVisualEvidence(runDir: string, path: string): QaEvidenceReference {
    readQaRun(runDir);
    const resolvedPath = realpathSync(path);
    const visualRoot = realpathSync(join(runDir, "evidence", "visual"));
    const size = statSync(resolvedPath);
    if (!size.isFile() || !inside(visualRoot, resolvedPath)) {
        throw new Error("QA visual evidence must be a file inside the run visual directory");
    }
    if (size.size > MAX_EVIDENCE_BYTES) {
        throw new Error("QA evidence exceeds size limit");
    }
    const artifact = readVisualComparisonArtifact(dirname(resolvedPath));
    if (artifact.status !== "finalized") {
        throw new Error("QA visual evidence must be finalized");
    }
    return {
        kind: "visual",
        path: resolvedPath,
        bytes: size.size,
    };
}

/**
 * 向开放运行追加一条执行记录
 * @param runDir 运行目录
 * @param record 执行记录
 * @param dirty 执行时工作树是否有改动
 * @returns 更新后的运行状态
 */
function recordQaExecutionUnlocked(runDir: string, record: QaExecutionRecord, dirty: boolean): QaRun {
    const run = readQaRun(runDir);
    const recordId = record.id;
    if (!validExecution(record, runDir, run.scopeLabels)) {
        throw new Error(`invalid QA execution record: ${recordId}`);
    }
    const existing = run.executions.find((item) => item.id === record.id);
    if (existing) {
        if (JSON.stringify(existing) === JSON.stringify(record)) {
            return run;
        }
        throw new Error(`QA execution identity conflict: ${record.id}`);
    }
    if (run.state !== "open") {
        throw new Error("finalized QA run cannot accept execution records");
    }
    run.source.dirty ||= dirty;
    run.executions.push(record);
    writeRun(runDir, run);
    return run;
}

/**
 * 在事务中向开放运行追加一条执行记录
 * @param runDir 运行目录
 * @param record 执行记录
 * @param dirty 执行时工作树是否有改动
 * @returns 更新后的运行状态
 */
export function recordQaExecution(runDir: string, record: QaExecutionRecord, dirty = false): QaRun {
    const canonicalRunDir = canonicalQaRunDirectory(runDir);
    return withQaRunTransaction(
        canonicalRunDir,
        "QA execution record write",
        () => recordQaExecutionUnlocked(canonicalRunDir, record, dirty),
    );
}

// QA 运行支持的注记输入
export type QaAnnotationInput =
    | {kind: "supersede"; value: {executionId: string}}
    | {kind: "issue"; value: QaIssueRecord}
    | {kind: "fix"; value: QaFixRecord}
    | {kind: "regression"; value: QaRegressionRecord}
    | {kind: "todo"; value: QaTodoRecord}
    | {kind: "commit"; value: QaCommitRecord};

/**
 * 向开放运行追加问题、处理或交付注记
 * @param runDir 运行目录
 * @param input 注记类型和值
 * @returns 更新后的运行状态
 */
function annotateQaRunUnlocked(
    runDir: string,
    input: QaAnnotationInput,
): QaRun {
    const run = readQaRun(runDir);
    const value = redactValue(input.value) as typeof input.value;
    switch (input.kind) {
        case "supersede": {
            if (run.owner !== "qa" || !isRecord(value)
                || typeof value.executionId !== "string" || !ID.test(value.executionId)) {
                throw new Error("invalid QA supersede annotation");
            }
            const execution = run.executions.find((item) => item.id === value.executionId);
            if (!execution || !execution.required || execution.status !== "FAIL") {
                throw new Error("QA supersede must reference a required FAIL execution");
            }
            if (!execution.terminal) {
                return run;
            }
            execution.terminal = false;
            break;
        }
        case "issue":
            if (!validIssue(value)) {
                throw new Error("invalid QA issue annotation");
            }
            if (!run.executions.some((item) => item.id === value.executionId)) {
                throw new Error("QA issue must reference an execution record");
            }
            const existingIssue = run.issues.find((item) => item.id === value.id);
            if (existingIssue) {
                if (JSON.stringify(existingIssue) === JSON.stringify(value)) {
                    return run;
                }
                throw new Error(`QA issue identity conflict: ${value.id}`);
            }
            run.issues.push(value);
            break;
        case "fix":
            if (!validFix(value)) {
                throw new Error("invalid QA fix annotation");
            }
            if (!run.issues.some((item) => item.id === value.issueId)) {
                throw new Error("QA fix must reference an issue");
            }
            if (run.fixes.some((item) => JSON.stringify(item) === JSON.stringify(value))) {
                return run;
            }
            run.fixes.push(value);
            break;
        case "regression":
            if (!validRegression(value)) {
                throw new Error("invalid QA regression annotation");
            }
            if (!run.issues.some((item) => item.id === value.issueId)) {
                throw new Error("QA regression must reference an issue");
            }
            if (!run.executions.some((item) => item.id === value.executionId)) {
                throw new Error("QA regression must reference an execution record");
            }
            if (run.regressions.some((item) => JSON.stringify(item) === JSON.stringify(value))) {
                return run;
            }
            run.regressions.push(value);
            break;
        case "todo":
            if (!validTodo(value)) {
                throw new Error("invalid QA TODO annotation");
            }
            if (!run.issues.some((item) => item.id === value.issueId)) {
                throw new Error("QA TODO must reference an issue");
            }
            const existingTodo = run.todos.find((item) => item.id === value.id);
            if (existingTodo) {
                if (JSON.stringify(existingTodo) === JSON.stringify(value)) {
                    return run;
                }
                throw new Error(`QA TODO identity conflict: ${value.id}`);
            }
            run.todos.push(value);
            break;
        case "commit":
            if (!validCommit(value)) {
                throw new Error("invalid QA commit annotation");
            }
            if (!run.issues.some((item) => item.id === value.issueId)) {
                throw new Error("QA commit must reference an issue");
            }
            if (run.commits.some((item) => JSON.stringify(item) === JSON.stringify(value))) {
                return run;
            }
            run.commits.push(value);
            break;
        default:
            throw new Error("unknown QA annotation kind");
    }
    if (run.state !== "open") {
        throw new Error("finalized QA run cannot accept annotations");
    }
    writeRun(runDir, run);
    return run;
}

/**
 * 在事务中向开放运行追加问题、处理或交付注记
 * @param runDir 运行目录
 * @param input 注记类型和值
 * @returns 更新后的运行状态
 */
export function annotateQaRun(runDir: string, input: QaAnnotationInput): QaRun {
    const canonicalRunDir = canonicalQaRunDirectory(runDir);
    return withQaRunTransaction(
        canonicalRunDir,
        "QA annotation write",
        () => annotateQaRunUnlocked(canonicalRunDir, input),
    );
}

/**
 * 汇总必需终态记录得到运行状态
 * @param records 执行记录
 * @returns 运行整体状态
 */
function overallStatus(records: readonly QaExecutionRecord[]): QaRunStatus {
    const required = records.filter((item) => item.required && item.terminal);
    if (required.some((item) => item.status === "FAIL")) {
        return "FAIL";
    }
    if (required.some((item) => item.status === "UNVERIFIED")) {
        return "UNVERIFIED";
    }
    return "PASS";
}

/**
 * 校验报告标题顺序和最终状态
 * @param content 报告内容
 * @param expectedStatus 预期最终状态
 * @returns 报告结构是否有效
 */
function validReportStructure(content: string, expectedStatus: QaRunStatus): boolean {
    const lines = content.split("\n").map((line) => line.replace(/\r$/, ""));
    const headings: Array<{line: string; index: number}> = [];
    let fence: {marker: "`" | "~"; length: number} | null = null;
    for (const [index, line] of lines.entries()) {
        const trimmed = line.trim();
        if (fence !== null) {
            const currentFence = fence;
            if (
                trimmed.length >= currentFence.length
                && [...trimmed].every(
                    (character) => character === currentFence.marker,
                )
            ) {
                fence = null;
            }
            continue;
        }
        const fenceMatch = line.trimStart().match(/^(`{3,}|~{3,})/);
        if (fenceMatch) {
            fence = {
                marker: fenceMatch[1]![0] as "`" | "~",
                length: fenceMatch[1]!.length,
            };
            continue;
        }
        if (/^#{1,2}\s/.test(line)) {
            headings.push({line, index});
        }
    }
    if (
        headings.length !== QA_REPORT_HEADINGS.length
        || !QA_REPORT_HEADINGS.every(
            (heading, index) => headings[index]?.line === heading,
        )
    ) {
        return false;
    }
    for (let index = 1; index < headings.length; index += 1) {
        const start = headings[index]!.index + 1;
        const end = headings[index + 1]?.index ?? lines.length;
        if (!lines.slice(start, end).some((line) => line.trim() !== "")) {
            return false;
        }
    }
    const finalStart = headings.at(-1)!.index + 1;
    const reportedStatus = lines
        .slice(finalStart)
        .find((line) => line.trim() !== "")
        ?.trim()
        .replace(/^`([^`]*)`$/, "$1") ?? null;
    return reportedStatus === expectedStatus;
}

/**
 * 严格读取规范 QA 报告正文
 * @param path 报告路径
 * @param expectedStatus 预期最终状态
 * @returns 规范报告正文
 */
function readCanonicalQaReport(
    path: string,
    expectedStatus: QaRunStatus,
): string {
    let reportStat;
    try {
        reportStat = lstatSync(path);
    } catch {
        throw new Error("QA report is missing");
    }
    if (reportStat.isSymbolicLink() || !reportStat.isFile()) {
        throw new Error("QA report must be a regular file, not a symlink");
    }
    const bytes = readFileSync(path);
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_REPORT_BYTES) {
        throw new Error("QA report is empty or exceeds the size limit");
    }
    let content: string;
    try {
        content = new TextDecoder("utf-8", {fatal: true}).decode(bytes);
    } catch {
        throw new Error("QA report is not valid UTF-8");
    }
    if (
        content.includes("\0")
        || content.includes("\r")
        || !content.endsWith("\n")
        || content.endsWith("\n\n")
    ) {
        throw new Error("QA report does not use canonical text bytes");
    }
    if (!validReportStructure(content, expectedStatus)) {
        throw new Error("QA report is invalid or does not match the fixed structure");
    }
    return content;
}

/**
 * 校验并安装最终报告
 * @param staged 暂存报告路径
 * @param target 最终报告路径
 * @param expectedStatus 预期最终状态
 * @returns 报告路径和字节数
 */
function installReport(
    staged: string,
    target: string,
    expectedStatus: QaRunStatus,
): {path: string; bytes: number} {
    const content = readCanonicalQaReport(staged, expectedStatus);
    const bytes = Buffer.byteLength(content);
    if (existsSync(target)) {
        const existing = readCanonicalQaReport(target, expectedStatus);
        if (existing !== content) {
            throw new Error("QA report already exists with different content");
        }
        return {
            path: target,
            bytes: Buffer.byteLength(existing),
        };
    }
    writeFileAtomic(target, content, 0o600);
    chmodSync(target, 0o600);
    if (readCanonicalQaReport(target, expectedStatus) !== content) {
        throw new Error("QA report readback failed");
    }
    return {
        path: target,
        bytes,
    };
}

/**
 * QA 运行完成输入
 */
export interface QaFinalizeOptions {
    stagedReportPath: string;
    endCommit: string;
    endDirty: boolean;
    finalizedAt?: string;
}

/**
 * 校验全部终态证据并完成质量验证运行
 * @param runDir 运行目录
 * @param options 暂存报告、结束提交和完成时间
 * @returns 完成后的运行状态
 */
function finalizeQaRunUnlocked(
    runDir: string,
    options: QaFinalizeOptions,
): QaRun {
    cleanupQaRunTemps(runDir);
    const run = readQaRun(runDir);
    if (run.state === "finalized") {
        const staged = readCanonicalQaReport(
            options.stagedReportPath,
            run.overall!,
        );
        if (
            options.endCommit !== run.source.commit
            || staged !== readCanonicalQaReport(run.report!.path, run.overall!)
            || (
                options.finalizedAt !== undefined
                && options.finalizedAt !== run.finalizedAt
            )
        ) {
            throw new Error("QA finalized run identity conflict");
        }
        return run;
    }
    if (run.owner !== "qa" && (run.source.commit !== options.endCommit || run.source.dirty !== options.endDirty)) {
        throw new Error(`${run.owner} checkout mutation detected`);
    }
    const missing = run.scopeLabels.filter(
        (scope) => !run.executions.some(
            (item) => item.scope === scope && item.terminal,
        ),
    );
    if (missing.length > 0) {
        throw new Error(`QA run is missing selected scope records: ${missing.join(", ")}`);
    }
    if (!run.executions.some((item) => item.required && item.terminal)) {
        throw new Error("QA run has no required executable boundary");
    }
    for (const record of run.executions) {
        for (const evidence of record.evidence) {
            if (evidence.kind === "visual") {
                const artifact = readVisualComparisonArtifact(dirname(evidence.path));
                if (artifact.status !== "finalized") {
                    throw new Error(`QA visual evidence is open: ${record.id}`);
                }
            }
        }
    }
    for (const initial of run.executions.filter((item) => !item.terminal)) {
        if (!initial.required || initial.status !== "FAIL") {
            throw new Error(`QA non-terminal record must be a required reproduced failure: ${initial.id}`);
        }
        const terminal = run.executions.filter(
            (item) => (
                item.terminal
                && item.required
                && item.kind === initial.kind
                && item.scope === initial.scope
            ),
        );
        if (terminal.length === 0) {
            throw new Error(`QA non-terminal failure has no terminal retest: ${initial.id}`);
        }
        // 同一范围里有计入结果却没通过的记录时，整轮不会是 PASS，不用核对修复证明
        if (terminal.some((item) => item.status !== "PASS")) {
            continue;
        }
        const issue = run.issues.find((item) => item.disposition === "fixed"
            && run.regressions.some((red) => red.issueId === item.id
                && red.status === "RED" && red.executionId === initial.id));
        if (!issue
            || !run.fixes.some((item) => item.issueId === issue.id)
            || !run.regressions.some((item) =>
                item.issueId === issue.id && item.status === "GREEN"
                && terminal.some((retest) => retest.id === item.executionId)
            )
            || !run.commits.some((item) => item.issueId === issue.id)) {
            throw new Error(`QA repaired failure is missing issue, fix, RED/GREEN, or commit proof: ${initial.id}`);
        }
    }
    const issueIds = new Set(run.issues.map((item) => item.id));
    for (const item of [...run.fixes, ...run.regressions, ...run.todos, ...run.commits]) {
        if (!issueIds.has(item.issueId)) {
            throw new Error(`QA annotation references unknown issue: ${item.issueId}`);
        }
    }
    for (const item of run.regressions) {
        if (!run.executions.some((record) => record.id === item.executionId)) {
            throw new Error(`QA regression references unknown execution: ${item.executionId}`);
        }
    }
    const finalizedAt = options.finalizedAt ?? new Date().toISOString();
    if (!validDate(finalizedAt)) {
        throw new Error("invalid QA finalization timestamp");
    }
    const overall = overallStatus(run.executions);
    const report = installReport(options.stagedReportPath, join(runDir, "report.md"), overall);
    run.source.commit = options.endCommit;
    run.source.dirty ||= options.endDirty;
    run.report = report;
    run.overall = overall;
    run.state = "finalized";
    run.finalizedAt = finalizedAt;
    writeRun(runDir, run);
    return run;
}

/**
 * 在事务中完成质量验证运行
 * @param runDir 运行目录
 * @param options 暂存报告、结束提交和完成时间
 * @returns 完成后的运行状态
 */
export function finalizeQaRun(runDir: string, options: QaFinalizeOptions): QaRun {
    const canonicalRunDir = canonicalQaRunDirectory(runDir);
    return withQaRunTransaction(
        canonicalRunDir,
        "QA run finalization",
        () => finalizeQaRunUnlocked(canonicalRunDir, options),
    );
}

/**
 * 检查已完成运行是否仍匹配当前身份和证据
 * @param runDir 运行目录
 * @param expected 当前预期身份
 * @returns 运行标识、当前性、状态和失效原因
 */
export function checkQaRunCurrent(runDir: string, expected: QaCurrentExpectation): {
    runId: string;
    current: boolean;
    overall: QaRunStatus | null;
    reasons: string[];
} {
    const run = readQaRun(runDir);
    const reasons: string[] = [];
    if (run.state !== "finalized") {
        reasons.push("QA run is open");
    }
    if (run.caseEvidence.path !== expected.casePath || !sameStrings(run.designEvidence.paths, expected.designPaths)) {
        reasons.push("CASE or design selection changed");
    }
    if (run.plan) {
        reasons.push("Plan-bound input contents at execution are unavailable for comparison");
    }
    if (run.source.commit !== expected.commit) {
        reasons.push("source commit changed");
    }
    if (run.source.dirty || expected.dirty) {
        reasons.push("Worktree changes at execution or in the current checkout are outside the recorded commit");
    }
    const target = run.target.requested;
    const url = /^[a-z][a-z0-9+.-]*:\/\//i.test(target) ? URL.parse(target) : null;
    const path = url?.protocol === "file:" && !url.host ? fileURLToPath(url) : target;
    const externalTarget = isAbsolute(path)
        ? spawnSync("git", ["-C", expected.repoRoot, "--literal-pathspecs", "ls-files", "--error-unmatch", "--", path], {stdio: "ignore"}).status !== 0
        : url !== null;
    if ((externalTarget || run.executions.some((item) => item.kind !== "command" && item.required)) && !expected.targetRevision) {
        reasons.push("Current target revision is unknown");
    }
    if (run.source.targetRevision !== expected.targetRevision) {
        reasons.push("target revision changed");
    }
    return {
        runId: run.runId,
        current: reasons.length === 0,
        overall: run.overall,
        reasons,
    };
}

/**
 * 列出项目下所有可读取的质量验证运行
 * @param stateRoot 状态根目录
 * @param slug 项目标识
 * @returns 按创建时间排序的运行列表
 */
export function listQaRuns(stateRoot: string, slug: string): ListedQaRun[] {
    if (!ID.test(slug)) {
        throw new Error("invalid QA project slug");
    }
    const root = join(stateRoot, "projects", slug, "qa-runs");
    if (!existsSync(root)) {
        return [];
    }
    const rootStat = lstatSync(root);
    if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
        throw new Error(`invalid QA runs directory: ${root}`);
    }
    const runs: ListedQaRun[] = [];
    for (const entry of readdirSync(root, {withFileTypes: true})) {
        if (!UUID.test(entry.name)) {
            continue;
        }
        const runDir = join(root, entry.name);
        if (!entry.isDirectory()) {
            throw new Error(`invalid QA run candidate: ${runDir}`);
        }
        const listed = withQaRunTransaction(
            runDir,
            "QA run candidate read",
            () => {
                if (!existsSync(join(runDir, "run.json"))) {
                    throw new Error(`incomplete QA run candidate: missing run.json in ${runDir}`);
                }
                return readQaRunUnlocked(runDir);
            },
        );
        runs.push({runDir, run: listed});
    }
    return runs.sort((left, right) => (
        left.run.createdAt.localeCompare(right.run.createdAt)
        || left.run.runId.localeCompare(right.run.runId)
    ));
}

/**
 * 删除尚未完成的质量验证运行
 * @param runDir 运行目录
 * @returns 无返回值
 */
export function discardQaRun(runDir: string): void {
    const target = canonicalQaRunDirectory(runDir);
    withQaRunTransaction(target, "QA run discard", () => {
        if (!existsSync(target)) {
            return;
        }
        const run = readQaRun(target);
        if (run.state !== "open") {
            throw new Error("finalized QA run cannot be discarded");
        }
        rmSync(target, {recursive: true, force: true});
    });
}
