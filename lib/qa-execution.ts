import {spawnSync} from "node:child_process";
import {existsSync, realpathSync} from "node:fs";
import {basename, dirname, join, relative, sep} from "node:path";

import {validateBrowserNavigationUrl} from "./browser-commands.ts";
import {
    readQaRun,
    referenceQaVisualEvidence,
    writeQaEvidence,
    type QaAssertionResult,
    type QaExecutionKind,
    type QaExecutionRecord,
} from "./qa-artifact.ts";
import {readVisualComparisonArtifact} from "./design-visual-comparison.ts";

export interface QaExpectedResult {
    exitCode?: number;
    stdoutIncludes?: string[];
    stderrIncludes?: string[];
    httpStatus?: number;
    bodyIncludes?: string[];
    headers?: Record<string, string>;
}

type QaRecordBase = {
    id: string;
    scope: string;
    required: true;
    terminal?: boolean;
};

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
            targetRunId: string;
            screenshotPath: string;
        }>;
        timeoutMs?: number;
    });

export interface QaExecutionContext {
    repoRoot: string;
    runtimeRoot: string;
    runDir: string;
}

export interface QaProcessResult {
    started: boolean;
    exitCode: number | null;
    stdout: string;
    stderr: string;
    timedOut: boolean;
    error: string | null;
}

type ProcessOptions = {cwd: string; timeoutMs: number; env: Record<string, string>};
type ProcessRunner = (argv: string[], options: ProcessOptions) => Promise<QaProcessResult>;

export interface QaExecutionDependencies {
    runProcess?: ProcessRunner;
    fetch?: typeof fetch;
    now?: () => Date;
}

const MAX_OUTPUT_CHARS = 512 * 1024;
const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_TIMEOUT_MS = 300_000;
const ENV_NAME = /^[A-Z_][A-Z0-9_]*$/;
const BROWSER_ENV = [
    "PARAX_STATE_ROOT", "PARAX_PROJECT_SLUG", "PARAX_CHROMIUM_PROFILE",
    "PARAX_BROWSER_EXECUTABLE_PATH", "SLUG", "DISPLAY", "WAYLAND_DISPLAY",
] as const;
const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const EXECUTION_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

function object(value: unknown): Record<string, unknown> | null {
    return typeof value === "object" && value !== null && !Array.isArray(value)
        ? value as Record<string, unknown>
        : null;
}

function stringList(value: unknown): value is string[] {
    return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function assertExpected(value: unknown, kind: "process" | "http"): void {
    const expected = object(value);
    if (!expected) {throw new Error("QA execution expected assertions must be an object");}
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
    const expectedHeaders = expected.headers === undefined ? null : object(expected.headers);
    if (expected.headers !== undefined && (!expectedHeaders
        || Object.values(expectedHeaders).some((item) => typeof item !== "string"))) {
        throw new Error("QA expected headers must contain string values");
    }
    const count = kind === "process"
        ? Number(expected.exitCode !== undefined)
            + (expected.stdoutIncludes as unknown[] | undefined ?? []).length
            + (expected.stderrIncludes as unknown[] | undefined ?? []).length
        : Number(expected.httpStatus !== undefined)
            + (expected.bodyIncludes as unknown[] | undefined ?? []).length
            + Object.keys(expectedHeaders ?? {}).length;
    if (count === 0) {throw new Error("QA execution requires at least one explicit assertion");}
}

function assertExecutionSpec(spec: unknown, context: QaExecutionContext): asserts spec is QaExecutionSpec {
    const value = object(spec);
    if (!value || typeof value.id !== "string" || !EXECUTION_ID.test(value.id)
        || typeof value.scope !== "string" || !EXECUTION_ID.test(value.scope)
        || value.required !== true
        || !(value.terminal === undefined || typeof value.terminal === "boolean")) {
        throw new Error("invalid QA execution spec identity");
    }
    const run = readQaRun(context.runDir);
    if (!run.scopeLabels.includes(value.scope)) {throw new Error("QA execution scope is not selected by the run");}
    if (value.mutationApproved !== undefined && typeof value.mutationApproved !== "boolean") {
        throw new Error("QA mutation approval must be boolean");
    }
    switch (value.kind) {
        case "command":
            if (!stringList(value.argv) || value.argv.length === 0 || typeof value.cwd !== "string"
                || !(value.effect === "read" || value.effect === "write")
                || !(value.env === undefined || stringList(value.env))) {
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
            const requestHeaders = value.headers === undefined ? null : object(value.headers);
            if (typeof value.url !== "string"
                || !(value.method === undefined || typeof value.method === "string")
                || !(value.body === undefined || typeof value.body === "string")
                || !(value.headers === undefined || (requestHeaders
                    && Object.values(requestHeaders).every((item) => typeof item === "string")))) {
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
                        && typeof comparison.targetRunId === "string"
                        && typeof comparison.screenshotPath === "string";
                })) {
                throw new Error("invalid QA visual spec");
            }
            break;
        default:
            throw new Error("QA execution kind must be browser, http, command, or visual");
    }
}

function bounded(value: string): string {
    if (value.length <= MAX_OUTPUT_CHARS) {return value;}
    return `${value.slice(0, MAX_OUTPUT_CHARS)}\n[TRUNCATED]`;
}

function timeout(value: number | undefined): number {
    const selected = value ?? DEFAULT_TIMEOUT_MS;
    if (!Number.isInteger(selected) || selected < 1 || selected > MAX_TIMEOUT_MS) {
        throw new Error(`QA timeout must be between 1 and ${MAX_TIMEOUT_MS}ms`);
    }
    return selected;
}

function inside(parent: string, child: string): boolean {
    const rel = relative(parent, child);
    return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`));
}

function safeCwd(repoRoot: string, cwd: string): string {
    const root = realpathSync(repoRoot);
    const selected = realpathSync(cwd);
    if (!inside(root, selected)) {throw new Error("QA command cwd is outside the repository");}
    return selected;
}

function inheritedEnv(names: readonly string[] = []): Record<string, string> {
    const selected = new Set(["PATH", "HOME", "TMPDIR", "TEMP", "TMP", ...names]);
    const env: Record<string, string> = {};
    for (const name of selected) {
        if (!ENV_NAME.test(name)) {
            throw new Error(`QA command environment name is not allowed: ${name}`);
        }
        const value = process.env[name];
        if (value !== undefined) {env[name] = value;}
    }
    return env;
}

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
        stdout: bounded(result.stdout ?? ""),
        stderr: bounded(result.stderr ?? ""),
        timedOut: error?.code === "ETIMEDOUT",
        error: error?.message ?? null,
    };
}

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
        assertions.push({name: "stdout includes", passed: result.stdout.includes(value), expected: value, actual: result.stdout});
    }
    for (const value of expected.stderrIncludes ?? []) {
        assertions.push({name: "stderr includes", passed: result.stderr.includes(value), expected: value, actual: result.stderr});
    }
    if (assertions.length === 0) {throw new Error("QA process execution requires at least one explicit assertion");}
    return assertions;
}

function statusFromAssertions(assertions: readonly QaAssertionResult[]): "PASS" | "FAIL" {
    return assertions.every((item) => item.passed) ? "PASS" : "FAIL";
}

function processUnverifiedReason(result: QaProcessResult): string | null {
    if (result.timedOut) {return "QA process timeout";}
    if (!result.started) {return `QA process did not start${result.error ? `: ${result.error}` : ""}`;}
    if (result.exitCode === null) {return `QA process ended without an exit code${result.error ? `: ${result.error}` : ""}`;}
    return null;
}

function timestamp(now: () => Date): string {
    return now().toISOString();
}

async function processRecord(
    spec: Extract<QaExecutionSpec, {kind: "command" | "browser"}>,
    context: QaExecutionContext,
    deps: QaExecutionDependencies,
): Promise<QaExecutionRecord> {
    if (spec.argv.length === 0 || spec.argv.some((item) => typeof item !== "string" || item.length === 0)) {
        throw new Error("QA process argv is required");
    }
    if (spec.effect === "write" && !spec.mutationApproved) {
        throw new Error("QA write effect requires explicit mutation approval");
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
    const rawResult = await (deps.runProcess ?? defaultRunProcess)(argv, options);
    const result = {...rawResult, stdout: bounded(rawResult.stdout), stderr: bounded(rawResult.stderr)};
    const finishedAt = timestamp(deps.now ?? (() => new Date()));
    const evidence = writeQaEvidence(context.runDir, spec.id, "result.json", {
        argv,
        cwd: options.cwd,
        started: result.started,
        exitCode: result.exitCode,
        stdout: result.stdout,
        stderr: result.stderr,
        timedOut: result.timedOut,
        error: result.error,
    });
    const unavailable = processUnverifiedReason(result);
    if (unavailable) {
        return {
            id: spec.id, kind: spec.kind, scope: spec.scope, required: true, terminal: spec.terminal ?? true,
            status: "UNVERIFIED", startedAt, finishedAt, exitCode: result.exitCode,
            assertions: [], evidence: [evidence], unverifiedReason: unavailable,
        };
    }
    const assertions = assertProcess(spec.expected, result);
    return {
        id: spec.id, kind: spec.kind, scope: spec.scope, required: true, terminal: spec.terminal ?? true,
        status: statusFromAssertions(assertions), startedAt, finishedAt, exitCode: result.exitCode,
        assertions, evidence: [evidence], unverifiedReason: null,
    };
}

async function visualRecord(
    spec: Extract<QaExecutionSpec, {kind: "visual"}>,
    context: QaExecutionContext,
    deps: QaExecutionDependencies,
): Promise<QaExecutionRecord> {
    const run = readQaRun(context.runDir);
    if (!run.plan || run.caseEvidence.status !== "VALID" || !run.caseEvidence.sha256
        || !run.designEvidence.sha256) {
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
        const pair = `${comparison.scenarioId.toUpperCase()}:${comparison.targetRunId}`;
        if (!identity.test(comparison.scenarioId) || !identity.test(comparison.targetRunId)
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
    const invoke = async (command: string, extraEnv: Record<string, string> = {}): Promise<QaProcessResult> => {
        const rawResult = await runner([process.execPath, binary, command], {
            ...options,
            env: {...baseEnv, ...extraEnv},
        });
        const result = {...rawResult, stdout: bounded(rawResult.stdout), stderr: bounded(rawResult.stderr)};
        steps.push({command, result});
        return result;
    };
    const startedAt = timestamp(deps.now ?? (() => new Date()));
    const artifactPath = join(visualDir, "visual-comparisons.json");
    let artifact = existsSync(artifactPath) ? readVisualComparisonArtifact(visualDir) : null;
    if (artifact === null) {
        const initialized = await invoke("init");
        const unavailable = processUnverifiedReason(initialized);
        if (unavailable || initialized.exitCode !== 0) {
            const finishedAt = timestamp(deps.now ?? (() => new Date()));
            const evidence = writeQaEvidence(context.runDir, spec.id, "result.json", {steps});
            return {
                id: spec.id, kind: "visual", scope: spec.scope, required: true, terminal: spec.terminal ?? true,
                status: "UNVERIFIED", startedAt, finishedAt, exitCode: initialized.exitCode,
                assertions: [], evidence: [evidence],
                unverifiedReason: unavailable ?? (initialized.stderr.trim() || "visual comparison initialization failed"),
            };
        }
        artifact = readVisualComparisonArtifact(visualDir);
    }
    if (artifact.owner.type !== "qa" || artifact.owner.id !== run.runId
        || artifact.context.plan !== run.plan.basename
        || artifact.context.caseSha256 !== run.caseEvidence.sha256
        || artifact.context.designSha256 !== run.designEvidence.sha256) {
        throw new Error("QA visual artifact identity does not match the run");
    }
    const requiredPairs = new Set(artifact.requirements.map((item) => `${item.scenarioId}:${item.runId}`));
    if (requiredPairs.size !== pairs.size || [...requiredPairs].some((pair) => !pairs.has(pair))) {
        throw new Error("QA visual comparisons do not cover the exact CASE visual targets");
    }
    if (artifact.requirements.some((item) => item.width > 2000 || item.height > 2000)) {
        const finishedAt = timestamp(deps.now ?? (() => new Date()));
        const evidence = writeQaEvidence(context.runDir, spec.id, "result.json", {steps});
        const visual = referenceQaVisualEvidence(context.runDir, artifactPath);
        return {
            id: spec.id, kind: "visual", scope: spec.scope, required: true, terminal: spec.terminal ?? true,
            status: "UNVERIFIED", startedAt, finishedAt, exitCode: null, assertions: [], evidence: [evidence, visual],
            unverifiedReason: "approved visual target exceeds the 2000px executable boundary",
        };
    }

    if (artifact.status === "open") {
        const completed = new Map(artifact.results.map((item) => [`${item.scenarioId}:${item.runId}`, item]));
        for (const comparison of spec.comparisons) {
            const pair = `${comparison.scenarioId.toUpperCase()}:${comparison.targetRunId}`;
            const existing = completed.get(pair);
            if (existing) {
                if (realpathSync(existing.screenshotPath) !== comparison.screenshotPath) {
                    throw new Error(`QA visual recovery screenshot does not match ${pair}`);
                }
                continue;
            }
            const compared = await invoke("compare", {
                VISUAL_COMPARISON_SCENARIO_ID: comparison.scenarioId.toUpperCase(),
                VISUAL_COMPARISON_TARGET_RUN_ID: comparison.targetRunId,
                VISUAL_COMPARISON_SCREENSHOT: comparison.screenshotPath,
            });
            const unavailable = processUnverifiedReason(compared);
            if (unavailable || ![0, 2, 3].includes(compared.exitCode ?? -1)) {
                const finishedAt = timestamp(deps.now ?? (() => new Date()));
                const evidence = writeQaEvidence(context.runDir, spec.id, "result.json", {steps});
                return {
                    id: spec.id, kind: "visual", scope: spec.scope, required: true, terminal: spec.terminal ?? true,
                    status: "UNVERIFIED", startedAt, finishedAt, exitCode: compared.exitCode,
                    assertions: [], evidence: [evidence],
                    unverifiedReason: unavailable ?? (compared.stderr.trim() || `visual comparison failed for ${pair}`),
                };
            }
        }
        const finalized = await invoke("finalize");
        const unavailable = processUnverifiedReason(finalized);
        if (unavailable || ![0, 2, 3].includes(finalized.exitCode ?? -1)) {
            const finishedAt = timestamp(deps.now ?? (() => new Date()));
            const evidence = writeQaEvidence(context.runDir, spec.id, "result.json", {steps});
            return {
                id: spec.id, kind: "visual", scope: spec.scope, required: true, terminal: spec.terminal ?? true,
                status: "UNVERIFIED", startedAt, finishedAt, exitCode: finalized.exitCode,
                assertions: [], evidence: [evidence],
                unverifiedReason: unavailable ?? (finalized.stderr.trim() || "visual comparison finalization failed"),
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
            id: spec.id, kind: "visual", scope: spec.scope, required: true, terminal: spec.terminal ?? true,
            status: "UNVERIFIED", startedAt, finishedAt, exitCode: 3, assertions: [], evidence: [evidence, visual],
            unverifiedReason: artifact.results.find((item) => item.status === "UNVERIFIED")?.unverifiedReason
                ?? "visual comparison could not be verified",
        };
    }
    const assertion = {
        name: "visual comparison overall",
        passed: artifact.overall === "PASS",
        expected: "PASS",
        actual: artifact.overall,
    };
    return {
        id: spec.id, kind: "visual", scope: spec.scope, required: true, terminal: spec.terminal ?? true,
        status: artifact.overall, startedAt, finishedAt,
        exitCode: artifact.overall === "PASS" ? 0 : 2,
        assertions: [assertion], evidence: [evidence, visual], unverifiedReason: null,
    };
}

async function httpRecord(
    spec: Extract<QaExecutionSpec, {kind: "http"}>,
    context: QaExecutionContext,
    deps: QaExecutionDependencies,
): Promise<QaExecutionRecord> {
    const method = (spec.method ?? "GET").toUpperCase();
    if (WRITE_METHODS.has(method) && !spec.mutationApproved) {
        throw new Error("QA HTTP write requires explicit mutation approval");
    }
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
        body = bounded(await response.text());
    } catch (error) {
        const finishedAt = timestamp(deps.now ?? (() => new Date()));
        const evidence = writeQaEvidence(context.runDir, spec.id, "result.json", {
            url, method, error: (error as Error).message,
        });
        return {
            id: spec.id, kind: "http", scope: spec.scope, required: true, terminal: spec.terminal ?? true,
            status: "UNVERIFIED", startedAt, finishedAt, exitCode: null, assertions: [],
            evidence: [evidence], unverifiedReason: `QA HTTP request failed: ${(error as Error).message}`,
        };
    }
    const finishedAt = timestamp(deps.now ?? (() => new Date()));
    const headers = Object.fromEntries(response.headers.entries());
    const evidence = writeQaEvidence(context.runDir, spec.id, "result.json", {
        url, method, status: response.status, headers, body,
    });
    const assertions: QaAssertionResult[] = [];
    if (spec.expected.httpStatus !== undefined) {
        assertions.push({
            name: "HTTP status", passed: response.status === spec.expected.httpStatus,
            expected: String(spec.expected.httpStatus), actual: String(response.status),
        });
    }
    for (const value of spec.expected.bodyIncludes ?? []) {
        assertions.push({name: "HTTP body includes", passed: body.includes(value), expected: value, actual: body});
    }
    for (const [name, value] of Object.entries(spec.expected.headers ?? {})) {
        assertions.push({
            name: `HTTP header ${name.toLowerCase()}`,
            passed: response.headers.get(name) === value,
            expected: value,
            actual: response.headers.get(name) ?? "<missing>",
        });
    }
    if (assertions.length === 0) {throw new Error("QA HTTP execution requires at least one explicit assertion");}
    return {
        id: spec.id, kind: "http", scope: spec.scope, required: true, terminal: spec.terminal ?? true,
        status: statusFromAssertions(assertions), startedAt, finishedAt, exitCode: 0,
        assertions, evidence: [evidence], unverifiedReason: null,
    };
}

export async function executeQaRecord(
    spec: QaExecutionSpec,
    context: QaExecutionContext,
    deps: QaExecutionDependencies = {},
): Promise<QaExecutionRecord> {
    assertExecutionSpec(spec, context);
    if (spec.kind === "http") {return httpRecord(spec, context, deps);}
    if (spec.kind === "visual") {return visualRecord(spec, context, deps);}
    return processRecord(spec, context, deps);
}

export async function executeQaRecords(
    specs: readonly QaExecutionSpec[],
    context: QaExecutionContext,
    deps: QaExecutionDependencies = {},
): Promise<QaExecutionRecord[]> {
    const records: QaExecutionRecord[] = [];
    for (const spec of specs) {records.push(await executeQaRecord(spec, context, deps));}
    return records;
}

export function qaNotApplicableRecord(
    id: string,
    kind: QaExecutionKind,
    scope: string,
    now = new Date(),
): QaExecutionRecord {
    const at = now.toISOString();
    return {
        id, kind, scope, required: false, terminal: true, status: "NOT_APPLICABLE",
        startedAt: at, finishedAt: at, exitCode: null, assertions: [], evidence: [], unverifiedReason: null,
    };
}

export function qaUnverifiedRecord(
    id: string,
    kind: QaExecutionKind,
    scope: string,
    reason: string,
    now = new Date(),
): QaExecutionRecord {
    if (!reason.trim()) {throw new Error("QA unverified record requires a reason");}
    const at = now.toISOString();
    return {
        id, kind, scope, required: true, terminal: true, status: "UNVERIFIED",
        startedAt: at, finishedAt: at, exitCode: null, assertions: [], evidence: [], unverifiedReason: reason,
    };
}
