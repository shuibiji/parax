/**
 * @fileoverview 校验并执行质量验证记录，保存可追溯证据
 */
import {spawnSync} from "node:child_process";
import {existsSync, realpathSync} from "node:fs";
import {basename, dirname, isAbsolute, join, relative, sep} from "node:path";

import {validateBrowserNavigationUrl} from "./browser-commands.ts";
import {
    readQaRun,
    referenceQaVisualEvidence,
    writeQaEvidence,
    type QaAssertionResult,
    type QaExecutionKind,
    type QaRun,
    type QaExecutionRecord,
} from "./qa-artifact.ts";
import {
    readOptionalVisualComparisonArtifact,
    readVisualComparisonArtifact,
    visualComparisonArtifactPath,
} from "./design-visual-comparison.ts";

// 单次执行可声明的预期结果
export interface QaExpectedResult {
    exitCode?: number;
    stdoutIncludes?: string[];
    stderrIncludes?: string[];
    httpStatus?: number;
    bodyIncludes?: string[];
    headers?: Record<string, string>;
}

// 每种执行规格共享的身份与终态字段
interface QaRecordBase {
    id: string;
    scope: string;
    required: boolean;
    terminal?: boolean;
}

// 可执行的质量验证记录规格
export type QaExecutionSpec =
    | (QaRecordBase & {
        kind: "command";
        argv: string[];
        cwd: string;
        timeoutMs?: number;
        effect: "read" | "write";
        mutationApproved?: boolean;
        env?: string[];
        expected: QaExpectedResult;
    })
    | (QaRecordBase & {
        kind: "browser";
        argv: string[];
        effect: "read" | "write";
        mutationApproved?: boolean;
        expected: QaExpectedResult;
    })
    | (QaRecordBase & {
        kind: "http";
        url: string;
        method?: string;
        headers?: Record<string, string>;
        body?: string;
        mutationApproved?: boolean;
        timeoutMs?: number;
        expected: QaExpectedResult;
    })
    | (QaRecordBase & {
        kind: "visual";
        comparisons: Array<{
            scenarioId: string;
            sourcePath: string;
            screenshotPath: string;
        }>;
        timeoutMs?: number;
    });

// 执行记录所需的仓库与运行目录
export interface QaExecutionContext {
    repoRoot: string;
    runtimeRoot: string;
    runDir: string;
}

// 外部进程的标准化执行结果
export interface QaProcessResult {
    started: boolean;
    exitCode: number | null;
    stdout: string;
    stderr: string;
    timedOut: boolean;
    error: string | null;
}

// 外部进程的工作目录、超时和环境变量
interface ProcessOptions {
    cwd: string;
    timeoutMs: number;
    env: Record<string, string>;
}
// 可替换的外部进程执行函数
type ProcessRunner = (
    argv: string[],
    options: ProcessOptions,
) => Promise<QaProcessResult>;

// 执行器可替换的外部依赖
export interface QaExecutionDependencies {
    runProcess?: ProcessRunner;
    fetch?: typeof fetch;
    now?: () => Date;
}

// 单条执行输出的最大保留字符数
const MAX_OUTPUT_CHARS = 512 * 1024;
// 默认执行超时时间
const DEFAULT_TIMEOUT_MS = 30_000;
// 允许的最大执行超时时间
const MAX_TIMEOUT_MS = 300_000;
// 环境变量名格式
const ENV_NAME = /^[A-Z_][A-Z0-9_]*$/;
// 浏览器执行允许继承的环境变量
const BROWSER_ENV = [
    "PARAX_STATE_ROOT", "PARAX_PROJECT_SLUG", "PARAX_CHROMIUM_PROFILE",
    "PARAX_BROWSER_EXECUTABLE_PATH", "PARAX_BROWSER_CDP_ENDPOINT", "SLUG", "DISPLAY", "WAYLAND_DISPLAY",
] as const;
// 视为写操作的请求方法
const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
// 执行记录标识格式
const EXECUTION_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

/**
 * 将普通对象值收窄为键值记录
 * @param value 待检查的值
 * @returns 普通对象；其他值返回 null
 */
function object(value: unknown): Record<string, unknown> | null {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
        return null;
    }
    return value as Record<string, unknown>;
}

/**
 * 判断值是否为字符串数组
 * @param value 待检查的值
 * @returns 值是否为字符串数组
 */
function stringList(value: unknown): value is string[] {
    return Array.isArray(value) && value.every((item) => typeof item === "string");
}

/**
 * 校验执行规格中的预期断言
 * @param value 原始预期值
 * @param kind 进程或请求断言类型
 * @returns 无返回值
 */
function assertExpected(value: unknown, kind: "process" | "http"): void {
    const expected = object(value);
    if (!expected) {
        throw new Error("QA execution expected assertions must be an object");
    }
    if (expected.exitCode !== undefined && !Number.isInteger(expected.exitCode)) {
        throw new Error("QA expected exitCode must be an integer");
    }
    for (const key of ["stdoutIncludes", "stderrIncludes", "bodyIncludes"] as const) {
        if (expected[key] !== undefined && !stringList(expected[key])) {
            throw new Error(`QA expected ${key} must be a string array`);
        }
    }
    if (expected.httpStatus !== undefined && !Number.isInteger(expected.httpStatus)) {
        throw new Error("QA expected httpStatus must be an integer");
    }
    const expectedHeaders = expected.headers === undefined
        ? null
        : object(expected.headers);
    if (
        expected.headers !== undefined
        && (
            !expectedHeaders
            || Object.values(expectedHeaders).some(
                (item) => typeof item !== "string",
            )
        )
    ) {
        throw new Error("QA expected headers must contain string values");
    }
    let count: number;
    if (kind === "process") {
        count = Number(expected.exitCode !== undefined)
            + (expected.stdoutIncludes as unknown[] | undefined ?? []).length
            + (expected.stderrIncludes as unknown[] | undefined ?? []).length;
    } else {
        count = Number(expected.httpStatus !== undefined)
            + (expected.bodyIncludes as unknown[] | undefined ?? []).length
            + Object.keys(expectedHeaders ?? {}).length;
    }
    if (count === 0) {
        throw new Error("QA execution requires at least one explicit assertion");
    }
}

/**
 * 校验执行规格及其运行范围
 * @param spec 原始执行规格
 * @param run 已选运行及其范围
 * @returns 无返回值
 */
function assertExecutionSpec(spec: unknown, run: QaRun): asserts spec is QaExecutionSpec {
    const value = object(spec);
    if (
        !value
        || typeof value.id !== "string"
        || !EXECUTION_ID.test(value.id)
        || typeof value.scope !== "string"
        || !EXECUTION_ID.test(value.scope)
        || typeof value.required !== "boolean"
        || !(
            value.terminal === undefined
            || typeof value.terminal === "boolean"
        )
    ) {
        throw new Error("invalid QA execution spec identity");
    }
    if (!run.scopeLabels.includes(value.scope)) {
        throw new Error("QA execution scope is not selected by the run");
    }
    if (value.mutationApproved !== undefined && typeof value.mutationApproved !== "boolean") {
        throw new Error("QA mutation approval must be boolean");
    }
    switch (value.kind) {
        case "command":
            if (
                !stringList(value.argv)
                || value.argv.length === 0
                || typeof value.cwd !== "string"
                || !(value.effect === "read" || value.effect === "write")
                || !(value.env === undefined || stringList(value.env))
            ) {
                throw new Error("invalid QA command spec");
            }
            assertExpected(value.expected, "process");
            break;
        case "browser":
            if (!stringList(value.argv) || value.argv.length === 0
                || !(value.effect === "read" || value.effect === "write")) {
                throw new Error("invalid QA Browser spec");
            }
            assertExpected(value.expected, "process");
            break;
        case "http": {
            const requestHeaders = value.headers === undefined
                ? null
                : object(value.headers);
            if (
                typeof value.url !== "string"
                || !(
                    value.method === undefined
                    || typeof value.method === "string"
                )
                || !(
                    value.body === undefined
                    || typeof value.body === "string"
                )
                || !(
                    value.headers === undefined
                    || (
                        requestHeaders
                        && Object.values(requestHeaders).every(
                            (item) => typeof item === "string",
                        )
                    )
                )
            ) {
                throw new Error("invalid QA HTTP spec");
            }
            assertExpected(value.expected, "http");
            break;
        }
        case "visual":
            if (!Array.isArray(value.comparisons) || value.comparisons.length === 0
                || !value.comparisons.every((item) => {
                    const comparison = object(item);
                    return comparison !== null
                        && typeof comparison.scenarioId === "string"
                        && typeof comparison.sourcePath === "string"
                        && typeof comparison.screenshotPath === "string";
                })) {
                throw new Error("invalid QA visual spec");
            }
            break;
        default:
            throw new Error("QA execution kind must be browser, http, command, or visual");
    }
}

/**
 * 将输出限制在证据允许的最大长度
 * @param value 原始输出
 * @returns 原文或带截断标记的文本
 */
function bounded(value: string): string {
    if (value.length <= MAX_OUTPUT_CHARS) {
        return value;
    }
    return `${value.slice(0, MAX_OUTPUT_CHARS)}\n[TRUNCATED]`;
}

/**
 * 选择并校验执行超时时间
 * @param value 可选的超时时间
 * @returns 有效的毫秒数
 */
function timeout(value: number | undefined): number {
    const selected = value ?? DEFAULT_TIMEOUT_MS;
    if (!Number.isInteger(selected) || selected < 1 || selected > MAX_TIMEOUT_MS) {
        throw new Error(`QA timeout must be between 1 and ${MAX_TIMEOUT_MS}ms`);
    }
    return selected;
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
        );
}

/**
 * 解析并限制进程工作目录位于仓库内
 * @param repoRoot 仓库最上层目录
 * @param cwd 请求的工作目录
 * @returns 校验后的真实路径
 */
function safeCwd(repoRoot: string, cwd: string): string {
    const root = realpathSync(repoRoot);
    const selected = realpathSync(cwd);
    if (!inside(root, selected)) {
        throw new Error("QA command cwd is outside the repository");
    }
    return selected;
}

/**
 * 构建受限的继承环境变量集合
 * @param names 额外允许继承的变量名
 * @returns 可传给子进程的环境变量
 */
function inheritedEnv(names: readonly string[] = []): Record<string, string> {
    const selected = new Set(["PATH", "HOME", "TMPDIR", "TEMP", "TMP", ...names]);
    const env: Record<string, string> = {};
    for (const name of selected) {
        if (!ENV_NAME.test(name)) {
            throw new Error(`QA command environment name is not allowed: ${name}`);
        }
        const value = process.env[name];
        if (value !== undefined) {
            env[name] = value;
        }
    }
    return env;
}

/**
 * 合并经过名称校验的显式环境变量
 * @param values 需要设置的环境变量
 * @returns 可传给子进程的环境变量
 */
function explicitEnv(values: Readonly<Record<string, string>>): Record<string, string> {
    const env = inheritedEnv();
    for (const [name, value] of Object.entries(values)) {
        if (!ENV_NAME.test(name)) {
            throw new Error(`QA process environment name is not allowed: ${name}`);
        }
        env[name] = value;
    }
    return env;
}

/**
 * 使用同步子进程执行命令并标准化结果
 * @param argv 完整命令参数
 * @param options 工作目录、超时和环境变量
 * @returns 标准化的进程结果
 */
async function defaultRunProcess(argv: string[], options: ProcessOptions): Promise<QaProcessResult> {
    const result = spawnSync(argv[0]!, argv.slice(1), {
        cwd: options.cwd,
        env: options.env,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        timeout: options.timeoutMs,
        maxBuffer: MAX_OUTPUT_CHARS * 2,
    });
    const error = result.error as NodeJS.ErrnoException | undefined;
    return {
        started: error?.code !== "ENOENT",
        exitCode: result.status,
        stdout: result.stdout ?? "",
        stderr: result.stderr ?? "",
        timedOut: error?.code === "ETIMEDOUT",
        error: error?.message ?? null,
    };
}

/**
 * 在完整输出中查找预期文字，超长时只保留命中的片段
 * @param name 断言名称
 * @param actual 实际输出
 * @param expected 预期文字
 */
function textAssertion(name: string, actual: string, expected: string): QaAssertionResult {
    const index = actual.indexOf(expected);
    const excerpt = index >= 0 && actual.length > MAX_OUTPUT_CHARS
        ? actual.slice(index, index + expected.length) : actual;
    return {name, passed: index >= 0, expected, actual: bounded(excerpt)};
}

/**
 * 根据进程结果计算声明的断言
 * @param expected 预期结果
 * @param result 实际进程结果
 * @returns 每条断言的结果
 */
function assertProcess(expected: QaExpectedResult, result: QaProcessResult): QaAssertionResult[] {
    const assertions: QaAssertionResult[] = [];
    if (expected.exitCode !== undefined) {
        assertions.push({
            name: "exit code",
            passed: result.exitCode === expected.exitCode,
            expected: String(expected.exitCode),
            actual: String(result.exitCode),
        });
    }
    for (const value of expected.stdoutIncludes ?? []) {
        assertions.push(textAssertion("stdout includes", result.stdout, value));
    }
    for (const value of expected.stderrIncludes ?? []) {
        assertions.push(textAssertion("stderr includes", result.stderr, value));
    }
    if (assertions.length === 0) {
        throw new Error("QA process execution requires at least one explicit assertion");
    }
    return assertions;
}

/**
 * 汇总断言得到执行状态
 * @param assertions 断言结果
 * @returns 通过或失败状态
 */
function statusFromAssertions(assertions: readonly QaAssertionResult[]): "PASS" | "FAIL" {
    return assertions.every((item) => item.passed) ? "PASS" : "FAIL";
}

/**
 * 判断进程结果为何无法验证
 * @param result 进程结果
 * @returns 无法验证的原因；可验证时返回 null
 */
function processUnverifiedReason(result: QaProcessResult): string | null {
    if (result.timedOut) {
        return "QA process timeout";
    }
    if (!result.started) {
        return `QA process did not start${result.error ? `: ${result.error}` : ""}`;
    }
    if (result.exitCode === null) {
        return `QA process ended without an exit code${result.error ? `: ${result.error}` : ""}`;
    }
    return null;
}

/**
 * 生成当前时间戳
 * @param now 时间来源
 * @returns 标准时间文本
 */
function timestamp(now: () => Date): string {
    return now().toISOString();
}

/**
 * 执行命令或浏览器规格并生成证据记录
 * @param spec 命令或浏览器执行规格
 * @param context 执行上下文
 * @param deps 可替换依赖
 * @returns 完整的执行记录
 */
async function processRecord(
    spec: Extract<QaExecutionSpec, {kind: "command" | "browser"}>,
    context: QaExecutionContext,
    deps: QaExecutionDependencies,
): Promise<QaExecutionRecord> {
    if (!spec.argv[0] || (spec.kind === "browser" && spec.argv.includes(""))) {
        throw new Error("QA process argv is required");
    }
    const startedAt = timestamp(deps.now ?? (() => new Date()));
    let argv: string[];
    let options: ProcessOptions;
    if (spec.kind === "command") {
        argv = [...spec.argv];
        options = {
            cwd: safeCwd(context.repoRoot, spec.cwd),
            timeoutMs: timeout(spec.timeoutMs),
            env: inheritedEnv(spec.env),
        };
    } else {
        argv = [process.execPath, join(context.runtimeRoot, "bin", "parax-browser.ts"), ...spec.argv];
        options = {
            cwd: safeCwd(context.repoRoot, context.repoRoot),
            timeoutMs: timeout(undefined),
            env: inheritedEnv(BROWSER_ENV),
        };
    }
    const result = await (deps.runProcess ?? defaultRunProcess)(argv, options);
    const finishedAt = timestamp(deps.now ?? (() => new Date()));
    const evidence = writeQaEvidence(context.runDir, spec.id, "result.json", {
        argv,
        cwd: options.cwd,
        started: result.started,
        exitCode: result.exitCode,
        stdout: bounded(result.stdout),
        stderr: bounded(result.stderr),
        timedOut: result.timedOut,
        error: result.error,
    });
    const unavailable = processUnverifiedReason(result);
    if (unavailable) {
        return {
            id: spec.id,
            kind: spec.kind,
            scope: spec.scope,
            required: spec.required,
            terminal: spec.terminal ?? true,
            status: "UNVERIFIED",
            startedAt,
            finishedAt,
            exitCode: result.exitCode,
            assertions: [],
            evidence: [evidence],
            unverifiedReason: unavailable,
        };
    }
    const assertions = assertProcess(spec.expected, result);
    return {
        id: spec.id,
        kind: spec.kind,
        scope: spec.scope,
        required: spec.required,
        terminal: spec.terminal ?? true,
        status: statusFromAssertions(assertions),
        startedAt,
        finishedAt,
        exitCode: result.exitCode,
        assertions,
        evidence: [evidence],
        unverifiedReason: null,
    };
}

/**
 * 执行视觉比较规格并关联视觉证据
 * @param spec 视觉比较规格
 * @param context 执行上下文
 * @param deps 可替换依赖
 * @returns 完整的视觉执行记录
 */
async function visualRecord(
    spec: Extract<QaExecutionSpec, {kind: "visual"}>,
    context: QaExecutionContext,
    deps: QaExecutionDependencies,
): Promise<QaExecutionRecord> {
    const run = readQaRun(context.runDir);
    if (!run.plan || run.caseEvidence.status !== "VALID" || run.designEvidence.paths.length === 0) {
        throw new Error("QA visual execution requires exact Plan, CASE, and Design evidence");
    }
    if (!Array.isArray(spec.comparisons) || spec.comparisons.length === 0) {
        throw new Error("QA visual execution requires at least one comparison");
    }
    const identity = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
    const pairs = new Set<string>();
    const visualDir = join(context.runDir, "evidence", "visual");
    const screenshotRoot = join(visualDir, "screenshots");
    for (const comparison of spec.comparisons) {
        const pair = `${comparison.scenarioId.toUpperCase()}:${comparison.sourcePath}`;
        if (!identity.test(comparison.scenarioId) || !isAbsolute(comparison.sourcePath)
            || pairs.has(pair) || !existsSync(comparison.screenshotPath)) {
            throw new Error(`invalid QA visual comparison: ${pair}`);
        }
        const screenshot = realpathSync(comparison.screenshotPath);
        if (!inside(screenshotRoot, screenshot)) {
            throw new Error("QA visual screenshot must stay inside the run visual screenshots directory");
        }
        comparison.screenshotPath = screenshot;
        pairs.add(pair);
    }

    const resolvedRunDir = realpathSync(context.runDir);
    const qaRunsDir = dirname(resolvedRunDir);
    const projectDir = dirname(qaRunsDir);
    const projectsDir = dirname(projectDir);
    if (basename(qaRunsDir) !== "qa-runs" || basename(projectsDir) !== "projects") {
        throw new Error("QA run directory has an invalid project layout");
    }
    const baseEnv = explicitEnv({
        PARAX_STATE_ROOT: dirname(projectsDir),
        SLUG: basename(projectDir),
        VISUAL_COMPARISON_RUN_DIR: visualDir,
        VISUAL_COMPARISON_PLAN_FILE: run.plan.path,
        VISUAL_COMPARISON_OWNER_TYPE: "qa",
        VISUAL_COMPARISON_OWNER_ID: run.runId,
    });
    const options = {
        cwd: safeCwd(context.repoRoot, context.repoRoot),
        timeoutMs: timeout(spec.timeoutMs),
        env: baseEnv,
    };
    const binary = join(context.runtimeRoot, "bin", "parax-visual-compare.ts");
    const runner = deps.runProcess ?? defaultRunProcess;
    const steps: Array<{command: string; result: QaProcessResult}> = [];
    /**
     * 调用视觉比较子命令并记录结果
     * @param command 视觉比较子命令
     * @param extraEnv 本次调用附加的环境变量
     * @returns 标准化的进程结果
     */
    const invoke = async (
        command: string,
        extraEnv: Record<string, string> = {},
    ): Promise<QaProcessResult> => {
        const rawResult = await runner([process.execPath, binary, command], {
            ...options,
            env: {...baseEnv, ...extraEnv},
        });
        const result = {
        ...rawResult,
        stdout: bounded(rawResult.stdout),
        stderr: bounded(rawResult.stderr),
    };
        steps.push({command, result});
        return result;
    };
    const startedAt = timestamp(deps.now ?? (() => new Date()));
    const artifactPath = visualComparisonArtifactPath(visualDir);
    let artifact = readOptionalVisualComparisonArtifact(visualDir);
    if (artifact?.status === "finalized" && !existsSync(join(context.runDir, "evidence", "executions", spec.id, "result.json"))) {
        return {...qaUnverifiedRecord(spec.id, "visual", spec.scope, "The fixed visual evidence is already sealed; this execution has no independent comparison"), required: spec.required};
    }
    if (artifact === null) {
        const initialized = await invoke("init");
        const unavailable = processUnverifiedReason(initialized);
        if (unavailable || initialized.exitCode !== 0) {
            const finishedAt = timestamp(deps.now ?? (() => new Date()));
            const evidence = writeQaEvidence(context.runDir, spec.id, "result.json", {steps});
            return {
                id: spec.id,
                kind: "visual",
                scope: spec.scope,
                required: spec.required,
                terminal: spec.terminal ?? true,
                status: "UNVERIFIED",
                startedAt,
                finishedAt,
                exitCode: initialized.exitCode,
                assertions: [],
                evidence: [evidence],
                unverifiedReason: unavailable
                    ?? (
                        initialized.stderr.trim()
                        || "visual comparison initialization failed"
                    ),
            };
        }
        artifact = readVisualComparisonArtifact(visualDir);
    }
    if (artifact.owner.type !== "qa" || artifact.owner.id !== run.runId
        || artifact.context.plan !== run.plan.path
        || artifact.context.casePath !== run.caseEvidence.path) {
        throw new Error("QA visual artifact identity does not match the run");
    }
    const requiredPairs = new Set(artifact.requirements.map((item) => `${item.scenarioId}:${item.sourcePath}`));
    if (requiredPairs.size !== pairs.size || [...requiredPairs].some((pair) => !pairs.has(pair))) {
        throw new Error("QA visual comparisons do not cover the exact CASE visual targets");
    }
    if (artifact.requirements.some((item) => item.width > 2000 || item.height > 2000)) {
        const finishedAt = timestamp(deps.now ?? (() => new Date()));
        const evidence = writeQaEvidence(context.runDir, spec.id, "result.json", {steps});
        const visual = referenceQaVisualEvidence(context.runDir, artifactPath);
        return {
            id: spec.id,
            kind: "visual",
            scope: spec.scope,
            required: spec.required,
            terminal: spec.terminal ?? true,
            status: "UNVERIFIED",
            startedAt,
            finishedAt,
            exitCode: null,
            assertions: [],
            evidence: [evidence, visual],
            unverifiedReason: "approved visual target exceeds the 2000px executable boundary",
        };
    }

    if (artifact.status === "open") {
        const completed = new Map(artifact.results.map((item) => [`${item.scenarioId}:${item.sourcePath}`, item]));
        for (const comparison of spec.comparisons) {
            const pair = `${comparison.scenarioId.toUpperCase()}:${comparison.sourcePath}`;
            const existing = completed.get(pair);
            if (existing) {
                if (realpathSync(existing.screenshotPath) !== comparison.screenshotPath) {
                    throw new Error(`QA visual recovery screenshot does not match ${pair}`);
                }
                continue;
            }
            const compared = await invoke("compare", {
                VISUAL_COMPARISON_SCENARIO_ID: comparison.scenarioId.toUpperCase(),
                VISUAL_COMPARISON_TARGET_PATH: comparison.sourcePath,
                VISUAL_COMPARISON_SCREENSHOT: comparison.screenshotPath,
            });
            const unavailable = processUnverifiedReason(compared);
            if (unavailable || ![0, 2, 3].includes(compared.exitCode ?? -1) || (compared.exitCode === 3 && !compared.stdout.trim())) {
                const finishedAt = timestamp(deps.now ?? (() => new Date()));
                const evidence = writeQaEvidence(context.runDir, spec.id, "result.json", {steps});
                return {
                    id: spec.id,
                    kind: "visual",
                    scope: spec.scope,
                    required: spec.required,
                    terminal: spec.terminal ?? true,
                    status: "UNVERIFIED",
                    startedAt,
                    finishedAt,
                    exitCode: compared.exitCode,
                    assertions: [],
                    evidence: [evidence],
                    unverifiedReason: unavailable
                        ?? (
                            compared.stderr.trim()
                            || `visual comparison failed for ${pair}`
                        ),
                };
            }
        }
        const finalized = await invoke("finalize");
        const unavailable = processUnverifiedReason(finalized);
        if (unavailable || ![0, 2, 3].includes(finalized.exitCode ?? -1) || (finalized.exitCode === 3 && !finalized.stdout.trim())) {
            const finishedAt = timestamp(deps.now ?? (() => new Date()));
            const evidence = writeQaEvidence(context.runDir, spec.id, "result.json", {steps});
            return {
                id: spec.id,
                kind: "visual",
                scope: spec.scope,
                required: spec.required,
                terminal: spec.terminal ?? true,
                status: "UNVERIFIED",
                startedAt,
                finishedAt,
                exitCode: finalized.exitCode,
                assertions: [],
                evidence: [evidence],
                unverifiedReason: unavailable
                    ?? (
                        finalized.stderr.trim()
                        || "visual comparison finalization failed"
                    ),
            };
        }
        artifact = readVisualComparisonArtifact(visualDir);
    }
    if (artifact.status !== "finalized" || artifact.overall === null) {
        throw new Error("QA visual artifact did not finalize");
    }
    const finishedAt = timestamp(deps.now ?? (() => new Date()));
    const evidence = writeQaEvidence(context.runDir, spec.id, "result.json", {
        overall: artifact.overall,
        visualArtifact: artifactPath,
    });
    const visual = referenceQaVisualEvidence(context.runDir, artifactPath);
    if (artifact.overall === "UNVERIFIED") {
        return {
            id: spec.id,
            kind: "visual",
            scope: spec.scope,
            required: spec.required,
            terminal: spec.terminal ?? true,
            status: "UNVERIFIED",
            startedAt,
            finishedAt,
            exitCode: 3,
            assertions: [],
            evidence: [evidence, visual],
            unverifiedReason: artifact.results.find(
                (item) => item.status === "UNVERIFIED",
            )?.unverifiedReason ?? "visual comparison could not be verified",
        };
    }
    const assertion = {
        name: "visual comparison overall",
        passed: artifact.overall === "PASS",
        expected: "PASS",
        actual: artifact.overall,
    };
    return {
        id: spec.id,
        kind: "visual",
        scope: spec.scope,
        required: spec.required,
        terminal: spec.terminal ?? true,
        status: artifact.overall,
        startedAt,
        finishedAt,
        exitCode: artifact.overall === "PASS" ? 0 : 2,
        assertions: [assertion],
        evidence: [evidence, visual],
        unverifiedReason: null,
    };
}

/**
 * 执行网络请求规格并生成证据记录
 * @param spec 网络请求规格
 * @param context 执行上下文
 * @param deps 可替换依赖
 * @returns 完整的请求执行记录
 */
async function httpRecord(
    spec: Extract<QaExecutionSpec, {kind: "http"}>,
    context: QaExecutionContext,
    deps: QaExecutionDependencies,
): Promise<QaExecutionRecord> {
    const method = (spec.method ?? "GET").toUpperCase();
    const url = await validateBrowserNavigationUrl(spec.url);
    const startedAt = timestamp(deps.now ?? (() => new Date()));
    let response: Response;
    let body: string;
    try {
        response = await (deps.fetch ?? fetch)(url, {
            method,
            headers: spec.headers,
            body: spec.body,
            signal: AbortSignal.timeout(timeout(spec.timeoutMs)),
            redirect: "manual",
        });
        body = await response.text();
    } catch (error) {
        const finishedAt = timestamp(deps.now ?? (() => new Date()));
        const evidence = writeQaEvidence(context.runDir, spec.id, "result.json", {
            url, method, error: (error as Error).message,
        });
        return {
            id: spec.id,
            kind: "http",
            scope: spec.scope,
            required: spec.required,
            terminal: spec.terminal ?? true,
            status: "UNVERIFIED",
            startedAt,
            finishedAt,
            exitCode: null,
            assertions: [],
            evidence: [evidence],
            unverifiedReason: `QA HTTP request failed: ${(error as Error).message}`,
        };
    }
    const finishedAt = timestamp(deps.now ?? (() => new Date()));
    const headers = Object.fromEntries(response.headers.entries());
    const evidence = writeQaEvidence(context.runDir, spec.id, "result.json", {
        url, method, status: response.status, headers, body: bounded(body),
    });
    const assertions: QaAssertionResult[] = [];
    if (spec.expected.httpStatus !== undefined) {
        assertions.push({
            name: "HTTP status", passed: response.status === spec.expected.httpStatus,
            expected: String(spec.expected.httpStatus), actual: String(response.status),
        });
    }
    for (const value of spec.expected.bodyIncludes ?? []) {
        assertions.push(textAssertion("HTTP body includes", body, value));
    }
    for (const [name, value] of Object.entries(spec.expected.headers ?? {})) {
        assertions.push({
            name: `HTTP header ${name.toLowerCase()}`,
            passed: response.headers.get(name) === value,
            expected: value,
            actual: response.headers.get(name) ?? "<missing>",
        });
    }
    if (assertions.length === 0) {
        throw new Error("QA HTTP execution requires at least one explicit assertion");
    }
    return {
        id: spec.id,
        kind: "http",
        scope: spec.scope,
        required: spec.required,
        terminal: spec.terminal ?? true,
        status: statusFromAssertions(assertions),
        startedAt,
        finishedAt,
        exitCode: 0,
        assertions,
        evidence: [evidence],
        unverifiedReason: null,
    };
}

/**
 * 校验并执行一条质量验证规格
 * @param spec 执行规格
 * @param context 执行上下文
 * @param deps 可替换依赖
 * @returns 完整的执行记录
 */
export async function executeQaRecord(
    spec: QaExecutionSpec,
    context: QaExecutionContext,
    deps: QaExecutionDependencies = {},
): Promise<QaExecutionRecord> {
    const run = readQaRun(context.runDir);
    assertExecutionSpec(spec, run);
    if (run.state !== "open") {
        throw new Error("finalized QA run cannot execute a check");
    }
    if (spec.kind !== "visual") {
        const writes = spec.kind === "http" ? WRITE_METHODS.has((spec.method ?? "GET").toUpperCase()) : spec.effect === "write";
        if (writes && (run.owner !== "qa" || !spec.mutationApproved)) {
            const reason = run.owner === "qa" ? "Target-specific write approval is missing" : `${run.owner} is read-only`;
            return {...qaUnverifiedRecord(spec.id, spec.kind, spec.scope, reason), required: spec.required};
        }
    }
    if (spec.kind === "http") {
        return httpRecord(spec, context, deps);
    }
    if (spec.kind === "visual") {
        return visualRecord(spec, context, deps);
    }
    return processRecord(spec, context, deps);
}

/**
 * 创建不适用的终态执行记录
 * @param id 执行标识
 * @param kind 执行类型
 * @param scope 范围标签
 * @param now 记录时间
 * @returns 不适用的执行记录
 */
export function qaNotApplicableRecord(
    id: string,
    kind: QaExecutionKind,
    scope: string,
    now = new Date(),
): QaExecutionRecord {
    const at = now.toISOString();
    return {
        id,
        kind,
        scope,
        required: false,
        terminal: true,
        status: "NOT_APPLICABLE",
        startedAt: at,
        finishedAt: at,
        exitCode: null,
        assertions: [],
        evidence: [],
        unverifiedReason: null,
    };
}

/**
 * 创建无法验证的终态执行记录
 * @param id 执行标识
 * @param kind 执行类型
 * @param scope 范围标签
 * @param reason 无法验证的原因
 * @param now 记录时间
 * @returns 无法验证的执行记录
 */
export function qaUnverifiedRecord(
    id: string,
    kind: QaExecutionKind,
    scope: string,
    reason: string,
    now = new Date(),
): QaExecutionRecord {
    if (!reason.trim()) {
        throw new Error("QA unverified record requires a reason");
    }
    const at = now.toISOString();
    return {
        id,
        kind,
        scope,
        required: true,
        terminal: true,
        status: "UNVERIFIED",
        startedAt: at,
        finishedAt: at,
        exitCode: null,
        assertions: [],
        evidence: [],
        unverifiedReason: reason,
    };
}
