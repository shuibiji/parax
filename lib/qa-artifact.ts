import {createHash, randomUUID} from "node:crypto";
import {
    chmodSync,
    existsSync,
    lstatSync,
    mkdirSync,
    readFileSync,
    readlinkSync,
    realpathSync,
    renameSync,
    rmSync,
    statSync,
    writeFileSync,
} from "node:fs";
import {basename, dirname, isAbsolute, join, relative, resolve, sep} from "node:path";
import {spawnSync} from "node:child_process";

import {readVisualComparisonArtifact} from "./design-visual-comparison.ts";
import {writeFileAtomic} from "./file-transaction.ts";

export type QaOwner = "qa" | "qa-only" | "ship";
export type QaRunStatus = "PASS" | "FAIL" | "UNVERIFIED";
export type QaRecordStatus = QaRunStatus | "NOT_APPLICABLE";
export type QaExecutionKind = "browser" | "http" | "command" | "visual";
export type QaCaseStatus = "VALID" | "NOT_PROVIDED";

export interface QaCheckoutFingerprint {
    head: string;
    refsSha256: string;
    configSha256: string;
    indexSha256: string;
    worktreeSha256: string;
    untrackedSha256: string;
    combined: string;
}

export interface QaPlanIdentity {
    path: string;
    basename: string;
    sha256: string;
}

export interface QaEvidenceReference {
    kind: "execution" | "visual";
    path: string;
    sha256: string;
    bytes: number;
}

export interface QaAssertionResult {
    name: string;
    passed: boolean;
    expected: string;
    actual: string;
}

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

export interface QaIssueRecord {
    id: string;
    executionId: string;
    summary: string;
    disposition: "open" | "fixed" | "deferred";
}

export interface QaFixRecord {
    issueId: string;
    summary: string;
    files: string[];
}

export interface QaRegressionRecord {
    issueId: string;
    command: string;
    status: "RED" | "GREEN";
    executionId: string;
}

export interface QaTodoRecord {
    issueId: string;
    id: string;
    status: "deferred" | "pending-ship";
}

export interface QaCommitRecord {
    issueId: string;
    commit: string;
}

export interface QaRun {
    version: 1;
    runId: string;
    owner: QaOwner;
    state: "open" | "finalized";
    createdAt: string;
    finalizedAt: string | null;
    plan: QaPlanIdentity | null;
    caseEvidence: {status: QaCaseStatus; sha256: string | null};
    designEvidence: {sha256: string | null; runIds: string[]};
    source: {commit: string; dirtyFingerprint: string; targetRevision: string | null};
    checkout: {start: QaCheckoutFingerprint; end: QaCheckoutFingerprint | null};
    target: {requested: string; redacted: string};
    scopeLabels: string[];
    executions: QaExecutionRecord[];
    issues: QaIssueRecord[];
    fixes: QaFixRecord[];
    regressions: QaRegressionRecord[];
    todos: QaTodoRecord[];
    commits: QaCommitRecord[];
    baselineRunId: string | null;
    report: {path: string; sha256: string; bytes: number} | null;
    overall: QaRunStatus | null;
}

export interface ListedQaRun {
    runDir: string;
    run: QaRun;
}

export interface QaCurrentExpectation {
    planSha256: string | null;
    caseSha256: string | null;
    designSha256: string | null;
    commit: string;
    dirtyFingerprint: string;
    targetRevision: string | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const SHA256 = /^[a-f0-9]{64}$/;
const SHA1 = /^[a-f0-9]{40}$/;
const EVIDENCE_FILE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const SENSITIVE_KEY = /(?:^|[-_])(?:authorization|cookie|credentials?|password|secret|session|signature|token|api[-_]?key|private[-_]?key)(?:$|[-_])/i;
const SENSITIVE_CODE_KEY = /^(?:code|auth[-_]?code|authorization[-_]?code|oauth[-_]?code)$/i;
const MAX_EVIDENCE_BYTES = 5 * 1024 * 1024;
const MAX_REPORT_BYTES = 5 * 1024 * 1024;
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

function sha256(value: string | Buffer): string {
    return createHash("sha256").update(value).digest("hex");
}

export function sha256QaFile(path: string): string {
    return sha256(readFileSync(path));
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validDate(value: unknown): value is string {
    if (typeof value !== "string") {return false;}
    try { return new Date(value).toISOString() === value; }
    catch { return false; }
}

function inside(parent: string, child: string): boolean {
    const rel = relative(parent, child);
    return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

function sensitiveKey(value: string): boolean {
    const normalized = value.replace(/([a-z0-9])([A-Z])/g, "$1_$2");
    return SENSITIVE_KEY.test(normalized) || SENSITIVE_CODE_KEY.test(normalized);
}

function redactText(value: string): string {
    let result = value.replace(
        /\b(authorization|cookie|password|secret|session|token)\b\s*[:=]\s*([^\s,;&]+)/gi,
        "$1=[REDACTED]",
    );
    try {
        const url = new URL(result);
        for (const key of [...url.searchParams.keys()]) {
            if (sensitiveKey(key)) {url.searchParams.set(key, "[REDACTED]");}
        }
        const fragment = new URLSearchParams(url.hash.replace(/^#/, ""));
        let changed = false;
        for (const key of [...fragment.keys()]) {
            if (!sensitiveKey(key)) {continue;}
            fragment.set(key, "[REDACTED]");
            changed = true;
        }
        if (changed) {url.hash = fragment.toString();}
        result = url.href;
    } catch {}
    return result;
}

function redactValue(value: unknown, key = ""): unknown {
    if (sensitiveKey(key)) {return "[REDACTED]";}
    if (typeof value === "string") {return redactText(value);}
    if (Array.isArray(value)) {return value.map((item) => redactValue(item));}
    if (isRecord(value)) {
        return Object.fromEntries(Object.entries(value).map(([itemKey, item]) =>
            [itemKey, redactValue(item, itemKey)]
        ));
    }
    return value;
}

function git(repoRoot: string, args: string[]): string {
    const result = spawnSync("git", ["-C", repoRoot, ...args], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
    });
    if (result.status !== 0) {
        throw new Error(`cannot fingerprint checkout: ${result.stderr.trim() || args.join(" ")}`);
    }
    return result.stdout;
}

function hashUntracked(repoRoot: string): string {
    const paths = git(repoRoot, ["ls-files", "--others", "--exclude-standard", "-z"])
        .split("\0").filter(Boolean).sort();
    const hash = createHash("sha256");
    for (const item of paths) {
        const path = join(repoRoot, item);
        const stat = lstatSync(path);
        hash.update(item).update("\0");
        if (stat.isSymbolicLink()) {hash.update("link\0").update(readlinkSync(path));}
        else if (stat.isFile()) {hash.update("file\0").update(readFileSync(path));}
        else {hash.update(`other:${stat.mode}\0`);}
        hash.update("\0");
    }
    return hash.digest("hex");
}

export function captureQaCheckoutFingerprint(repoRoot: string): QaCheckoutFingerprint {
    const resolved = realpathSync(repoRoot);
    const head = git(resolved, ["rev-parse", "HEAD"]).trim();
    if (!SHA1.test(head)) {throw new Error("cannot fingerprint checkout HEAD");}
    const fingerprint = {
        head,
        refsSha256: sha256(git(resolved, ["for-each-ref", "--format=%(refname)%00%(objectname)"])),
        configSha256: sha256(git(resolved, ["config", "--local", "--list", "--show-origin"])),
        indexSha256: sha256(git(resolved, ["ls-files", "--stage", "-z"])),
        worktreeSha256: sha256(git(resolved, ["diff", "HEAD", "--binary", "--no-ext-diff"])),
        untrackedSha256: hashUntracked(resolved),
    };
    return {...fingerprint, combined: sha256(JSON.stringify(fingerprint))};
}

function validFingerprint(value: unknown): value is QaCheckoutFingerprint {
    return isRecord(value)
        && typeof value.head === "string" && SHA1.test(value.head)
        && ["refsSha256", "configSha256", "indexSha256", "worktreeSha256", "untrackedSha256", "combined"]
            .every((key) => typeof value[key] === "string" && SHA256.test(value[key] as string));
}

function validPlan(value: unknown): value is QaPlanIdentity | null {
    if (value === null) {return true;}
    return isRecord(value)
        && typeof value.path === "string" && isAbsolute(value.path)
        && typeof value.basename === "string" && value.basename === basename(value.path)
        && typeof value.sha256 === "string" && SHA256.test(value.sha256);
}

function validEvidence(value: unknown, runDir: string): value is QaEvidenceReference {
    if (!isRecord(value)
        || !["execution", "visual"].includes(value.kind as string)
        || typeof value.path !== "string" || !isAbsolute(value.path)
        || typeof value.sha256 !== "string" || !SHA256.test(value.sha256)
        || !Number.isInteger(value.bytes) || (value.bytes as number) < 0
        || (value.bytes as number) > MAX_EVIDENCE_BYTES) {return false;}
    try {
        return existsSync(value.path)
            && statSync(value.path).isFile()
            && inside(realpathSync(runDir), realpathSync(value.path));
    } catch {
        return false;
    }
}

function validAssertion(value: unknown): value is QaAssertionResult {
    return isRecord(value)
        && typeof value.name === "string" && value.name.trim() !== ""
        && typeof value.passed === "boolean"
        && typeof value.expected === "string"
        && typeof value.actual === "string";
}

function validExecution(value: unknown, runDir: string, scopes: readonly string[]): value is QaExecutionRecord {
    if (!isRecord(value)
        || typeof value.id !== "string" || !ID.test(value.id)
        || !["browser", "http", "command", "visual"].includes(value.kind as string)
        || typeof value.scope !== "string" || !scopes.includes(value.scope)
        || typeof value.required !== "boolean"
        || typeof value.terminal !== "boolean"
        || !["PASS", "FAIL", "UNVERIFIED", "NOT_APPLICABLE"].includes(value.status as string)
        || !validDate(value.startedAt) || !validDate(value.finishedAt)
        || !(value.exitCode === null || Number.isInteger(value.exitCode))
        || !Array.isArray(value.assertions) || !value.assertions.every(validAssertion)
        || !Array.isArray(value.evidence) || !value.evidence.every((item) => validEvidence(item, runDir))
        || !(value.unverifiedReason === null || typeof value.unverifiedReason === "string")) {return false;}
    const status = value.status as QaRecordStatus;
    if (status === "PASS" && (value.assertions.length === 0 || value.assertions.some((item) => !item.passed))) {return false;}
    if (status === "FAIL" && !value.assertions.some((item) => !item.passed)) {return false;}
    if (status === "UNVERIFIED" && !(value.unverifiedReason as string | null)?.trim()) {return false;}
    if (status === "NOT_APPLICABLE" && value.required) {return false;}
    return true;
}

function validIssue(value: unknown): value is QaIssueRecord {
    return isRecord(value)
        && typeof value.id === "string" && ID.test(value.id)
        && typeof value.executionId === "string" && ID.test(value.executionId)
        && typeof value.summary === "string" && value.summary.trim() !== ""
        && ["open", "fixed", "deferred"].includes(value.disposition as string);
}

function validFix(value: unknown): value is QaFixRecord {
    return isRecord(value)
        && typeof value.issueId === "string" && ID.test(value.issueId)
        && typeof value.summary === "string" && value.summary.trim() !== ""
        && Array.isArray(value.files) && value.files.length > 0
        && value.files.every((item) => typeof item === "string" && item.trim() !== "");
}

function validRegression(value: unknown): value is QaRegressionRecord {
    return isRecord(value)
        && typeof value.issueId === "string" && ID.test(value.issueId)
        && typeof value.command === "string" && value.command.trim() !== ""
        && ["RED", "GREEN"].includes(value.status as string)
        && typeof value.executionId === "string" && ID.test(value.executionId);
}

function validTodo(value: unknown): value is QaTodoRecord {
    return isRecord(value)
        && typeof value.issueId === "string" && ID.test(value.issueId)
        && typeof value.id === "string" && ID.test(value.id)
        && ["deferred", "pending-ship"].includes(value.status as string);
}

function validCommit(value: unknown): value is QaCommitRecord {
    return isRecord(value)
        && typeof value.issueId === "string" && ID.test(value.issueId)
        && typeof value.commit === "string" && SHA1.test(value.commit);
}

function parseQaRun(value: unknown, runDir: string): QaRun | null {
    if (!isRecord(value)
        || value.version !== 1
        || typeof value.runId !== "string" || !UUID.test(value.runId) || value.runId !== basename(runDir)
        || !["qa", "qa-only", "ship"].includes(value.owner as string)
        || !["open", "finalized"].includes(value.state as string)
        || !validDate(value.createdAt)
        || !(value.finalizedAt === null || validDate(value.finalizedAt))
        || !validPlan(value.plan)
        || !isRecord(value.caseEvidence)
        || !["VALID", "NOT_PROVIDED"].includes(value.caseEvidence.status as string)
        || !(value.caseEvidence.sha256 === null || (typeof value.caseEvidence.sha256 === "string" && SHA256.test(value.caseEvidence.sha256)))
        || (value.caseEvidence.status === "VALID" && value.caseEvidence.sha256 === null)
        || (value.caseEvidence.status === "NOT_PROVIDED" && value.caseEvidence.sha256 !== null)
        || !isRecord(value.designEvidence)
        || !(value.designEvidence.sha256 === null || (typeof value.designEvidence.sha256 === "string" && SHA256.test(value.designEvidence.sha256)))
        || !Array.isArray(value.designEvidence.runIds) || !value.designEvidence.runIds.every((item) => typeof item === "string" && ID.test(item))
        || !isRecord(value.source)
        || typeof value.source.commit !== "string" || !SHA1.test(value.source.commit)
        || typeof value.source.dirtyFingerprint !== "string" || !SHA256.test(value.source.dirtyFingerprint)
        || !(value.source.targetRevision === null || typeof value.source.targetRevision === "string")
        || !isRecord(value.checkout) || !validFingerprint(value.checkout.start)
        || !(value.checkout.end === null || validFingerprint(value.checkout.end))
        || !isRecord(value.target) || typeof value.target.requested !== "string" || typeof value.target.redacted !== "string"
        || !Array.isArray(value.scopeLabels) || value.scopeLabels.length === 0
        || !value.scopeLabels.every((item) => typeof item === "string" && ID.test(item))
        || new Set(value.scopeLabels).size !== value.scopeLabels.length
        || !Array.isArray(value.executions)
        || !value.executions.every((item) => validExecution(item, runDir, value.scopeLabels as string[]))
        || new Set(value.executions.map((item) => (item as QaExecutionRecord).id)).size !== value.executions.length
        || !Array.isArray(value.issues) || !value.issues.every(validIssue)
        || !Array.isArray(value.fixes) || !value.fixes.every(validFix)
        || !Array.isArray(value.regressions) || !value.regressions.every(validRegression)
        || !Array.isArray(value.todos) || !value.todos.every(validTodo)
        || !Array.isArray(value.commits) || !value.commits.every(validCommit)
        || !(value.baselineRunId === null || (typeof value.baselineRunId === "string" && UUID.test(value.baselineRunId)))
        || !(value.overall === null || ["PASS", "FAIL", "UNVERIFIED"].includes(value.overall as string))) {return null;}
    const state = value.state as QaRun["state"];
    if (state === "open") {
        if (value.finalizedAt !== null || value.checkout.end !== null || value.report !== null || value.overall !== null) {return null;}
    } else {
        if (!validDate(value.finalizedAt) || !validFingerprint(value.checkout.end)
            || !isRecord(value.report) || typeof value.report.path !== "string"
            || typeof value.report.sha256 !== "string" || !SHA256.test(value.report.sha256)
            || !Number.isInteger(value.report.bytes) || (value.report.bytes as number) < 1
            || !["PASS", "FAIL", "UNVERIFIED"].includes(value.overall as string)) {return null;}
        try {
            if (!existsSync(value.report.path) || !inside(realpathSync(runDir), realpathSync(value.report.path))) {return null;}
        } catch { return null; }
    }
    return value as unknown as QaRun;
}

function writeRun(runDir: string, run: QaRun): void {
    mkdirSync(runDir, {recursive: true, mode: 0o700});
    chmodSync(runDir, 0o700);
    const target = join(runDir, "run.json");
    writeFileAtomic(target, `${JSON.stringify(run, null, 2)}\n`);
    chmodSync(target, 0o600);
}

function sameStrings(left: readonly string[], right: readonly string[]): boolean {
    const sortedLeft = [...left].sort();
    const sortedRight = [...right].sort();
    return sortedLeft.length === sortedRight.length
        && sortedLeft.every((item, index) => item === sortedRight[index]);
}

function validateQaBaseline(options: {
    stateRoot: string;
    slug: string;
    baselineRunId: string;
    target: string;
    plan: QaPlanIdentity | null;
    caseEvidence: {status: QaCaseStatus; sha256: string | null};
    designEvidence: {sha256: string | null; runIds: string[]};
    scopeLabels: string[];
}): void {
    const baselineDir = join(options.stateRoot, "projects", options.slug, "qa-runs", options.baselineRunId);
    const baseline = readQaRun(baselineDir);
    if (baseline.state !== "finalized") {throw new Error("QA baseline must be finalized");}
    if (baseline.target.redacted !== options.target
        || (baseline.plan?.sha256 ?? null) !== (options.plan?.sha256 ?? null)
        || baseline.caseEvidence.sha256 !== options.caseEvidence.sha256
        || baseline.designEvidence.sha256 !== options.designEvidence.sha256
        || !sameStrings(baseline.scopeLabels, options.scopeLabels)) {
        throw new Error("QA baseline target or scope identity does not match");
    }
}

export function createQaRun(options: {
    stateRoot: string;
    slug: string;
    owner: QaOwner;
    plan: QaPlanIdentity | null;
    caseEvidence: {status: QaCaseStatus; sha256: string | null};
    designEvidence: {sha256: string | null; runIds: string[]};
    source: {commit: string; dirtyFingerprint: string; targetRevision: string | null};
    startCheckout: QaCheckoutFingerprint;
    requestedTarget: string;
    scopeLabels: string[];
    baselineRunId: string | null;
    runId?: string;
    now?: Date;
}): {runDir: string; run: QaRun} {
    if (!ID.test(options.slug)) {throw new Error("invalid QA project slug");}
    const runId = options.runId ?? randomUUID();
    if (!UUID.test(runId)) {throw new Error("invalid QA run ID");}
    if (!validPlan(options.plan)) {throw new Error("invalid QA Plan identity");}
    if (!validFingerprint(options.startCheckout)) {throw new Error("invalid QA checkout fingerprint");}
    if (!SHA1.test(options.source.commit) || !SHA256.test(options.source.dirtyFingerprint)) {
        throw new Error("invalid QA source identity");
    }
    if ((options.caseEvidence.status === "VALID") !== (options.caseEvidence.sha256 !== null)
        || (options.caseEvidence.sha256 !== null && !SHA256.test(options.caseEvidence.sha256))) {
        throw new Error("invalid QA CASE identity");
    }
    if (options.designEvidence.sha256 !== null && !SHA256.test(options.designEvidence.sha256)) {
        throw new Error("invalid QA Design identity");
    }
    if (options.designEvidence.runIds.some((item) => !ID.test(item))) {throw new Error("invalid QA Design run ID");}
    if (options.scopeLabels.length === 0 || options.scopeLabels.some((item) => !ID.test(item))
        || new Set(options.scopeLabels).size !== options.scopeLabels.length) {throw new Error("invalid QA scope labels");}
    if (options.baselineRunId !== null && !UUID.test(options.baselineRunId)) {throw new Error("invalid QA baseline run ID");}
    const runDir = join(options.stateRoot, "projects", options.slug, "qa-runs", runId);
    if (existsSync(runDir)) {throw new Error(`QA run already exists: ${runId}`);}
    const timestamp = (options.now ?? new Date()).toISOString();
    const target = redactText(options.requestedTarget);
    if (options.baselineRunId !== null) {
        validateQaBaseline({
            stateRoot: options.stateRoot,
            slug: options.slug,
            baselineRunId: options.baselineRunId,
            target,
            plan: options.plan,
            caseEvidence: options.caseEvidence,
            designEvidence: options.designEvidence,
            scopeLabels: options.scopeLabels,
        });
    }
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
        checkout: {start: options.startCheckout, end: null},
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
}

export function readQaRun(runDir: string): QaRun {
    let value: unknown;
    try { value = JSON.parse(readFileSync(join(runDir, "run.json"), "utf8")); }
    catch (error) { throw new Error(`cannot read QA run in ${runDir}: ${(error as Error).message}`); }
    const run = parseQaRun(value, runDir);
    if (!run) {throw new Error(`invalid QA run in ${runDir}`);}
    return run;
}

export function writeQaEvidence(
    runDir: string,
    recordId: string,
    fileName: string,
    value: unknown,
    kind: QaEvidenceReference["kind"] = "execution",
): QaEvidenceReference {
    const run = readQaRun(runDir);
    if (run.state !== "open") {throw new Error("finalized QA run cannot accept evidence");}
    if (!ID.test(recordId) || !EVIDENCE_FILE.test(fileName)) {throw new Error("invalid QA evidence identity");}
    const root = kind === "visual"
        ? join(runDir, "evidence", "visual")
        : join(runDir, "evidence", "executions", recordId);
    const path = join(root, fileName);
    const content = `${JSON.stringify(redactValue(value), null, 2)}\n`;
    const bytes = Buffer.byteLength(content);
    if (bytes > MAX_EVIDENCE_BYTES) {throw new Error("QA evidence exceeds size limit");}
    if (existsSync(path)) {
        const existing = readFileSync(path, "utf8");
        if (existing !== content) {throw new Error(`QA evidence already exists with different content: ${fileName}`);}
        return {kind, path, sha256: sha256(existing), bytes: Buffer.byteLength(existing)};
    }
    mkdirSync(root, {recursive: true, mode: 0o700});
    writeFileSync(path, content, {encoding: "utf8", mode: 0o600, flag: "wx"});
    chmodSync(path, 0o600);
    return {kind, path, sha256: sha256(content), bytes};
}

export function referenceQaVisualEvidence(runDir: string, path: string): QaEvidenceReference {
    const run = readQaRun(runDir);
    if (run.state !== "open") {throw new Error("finalized QA run cannot accept evidence");}
    const resolvedPath = realpathSync(path);
    const visualRoot = realpathSync(join(runDir, "evidence", "visual"));
    const size = statSync(resolvedPath);
    if (!size.isFile() || !inside(visualRoot, resolvedPath)) {
        throw new Error("QA visual evidence must be a file inside the run visual directory");
    }
    if (size.size > MAX_EVIDENCE_BYTES) {throw new Error("QA evidence exceeds size limit");}
    const artifact = readVisualComparisonArtifact(dirname(resolvedPath));
    if (artifact.status !== "finalized") {throw new Error("QA visual evidence must be finalized");}
    return {kind: "visual", path: resolvedPath, sha256: sha256(readFileSync(resolvedPath)), bytes: size.size};
}

export function recordQaExecution(runDir: string, record: QaExecutionRecord): QaRun {
    const run = readQaRun(runDir);
    if (run.state !== "open") {throw new Error("finalized QA run cannot accept execution records");}
    const recordId = record.id;
    if (!validExecution(record, runDir, run.scopeLabels)) {throw new Error(`invalid QA execution record: ${recordId}`);}
    if (run.executions.some((item) => item.id === record.id)) {throw new Error(`duplicate QA execution record: ${record.id}`);}
    run.executions.push(record);
    writeRun(runDir, run);
    return run;
}

export function annotateQaRun(runDir: string, input:
    | {kind: "supersede"; value: {executionId: string}}
    | {kind: "issue"; value: QaIssueRecord}
    | {kind: "fix"; value: QaFixRecord}
    | {kind: "regression"; value: QaRegressionRecord}
    | {kind: "todo"; value: QaTodoRecord}
    | {kind: "commit"; value: QaCommitRecord}
): QaRun {
    const run = readQaRun(runDir);
    if (run.state !== "open") {throw new Error("finalized QA run cannot accept annotations");}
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
            execution.terminal = false;
            break;
        }
        case "issue":
            if (!validIssue(value)) {throw new Error("invalid QA issue annotation");}
            if (!run.executions.some((item) => item.id === value.executionId)) {
                throw new Error("QA issue must reference an execution record");
            }
            if (run.issues.some((item) => item.id === value.id)) {throw new Error(`duplicate QA issue: ${value.id}`);}
            run.issues.push(value);
            break;
        case "fix":
            if (!validFix(value)) {throw new Error("invalid QA fix annotation");}
            run.fixes.push(value);
            break;
        case "regression":
            if (!validRegression(value)) {throw new Error("invalid QA regression annotation");}
            run.regressions.push(value);
            break;
        case "todo":
            if (!validTodo(value)) {throw new Error("invalid QA TODO annotation");}
            if (run.todos.some((item) => item.id === value.id)) {throw new Error(`duplicate QA TODO: ${value.id}`);}
            run.todos.push(value);
            break;
        case "commit":
            if (!validCommit(value)) {throw new Error("invalid QA commit annotation");}
            run.commits.push(value);
            break;
        default:
            throw new Error("unknown QA annotation kind");
    }
    writeRun(runDir, run);
    return run;
}

function overallStatus(records: readonly QaExecutionRecord[]): QaRunStatus {
    const required = records.filter((item) => item.required && item.terminal);
    if (required.some((item) => item.status === "FAIL")) {return "FAIL";}
    if (required.some((item) => item.status === "UNVERIFIED")) {return "UNVERIFIED";}
    return "PASS";
}

function validReportStructure(content: string, expectedStatus: QaRunStatus): boolean {
    const lines = content.split("\n");
    const headings = lines.filter((line) => /^#{1,2}\s/.test(line));
    const finalIndex = lines.indexOf("## Final Status");
    const reportedStatus = finalIndex < 0
        ? null
        : lines.slice(finalIndex + 1).find((line) => line.trim() !== "")?.trim().replace(/^`|`$/g, "") ?? null;
    return headings.length === QA_REPORT_HEADINGS.length
        && QA_REPORT_HEADINGS.every((heading, index) => headings[index] === heading)
        && reportedStatus === expectedStatus;
}

function installReport(
    staged: string,
    target: string,
    expectedStatus: QaRunStatus,
): {path: string; sha256: string; bytes: number} {
    if (!existsSync(staged) || !statSync(staged).isFile()) {throw new Error("QA report is missing");}
    const content = readFileSync(staged, "utf8");
    const bytes = Buffer.byteLength(content);
    if (!content.trim() || bytes > MAX_REPORT_BYTES || !validReportStructure(content, expectedStatus)) {
        throw new Error("QA report is invalid or does not match the fixed structure");
    }
    if (existsSync(target)) {
        const existing = readFileSync(target, "utf8");
        if (existing !== content) {throw new Error("QA report already exists with different content");}
        return {path: target, sha256: sha256(existing), bytes: Buffer.byteLength(existing)};
    }
    const temp = `${target}.${process.pid}.${randomUUID()}.tmp`;
    try {
        writeFileSync(temp, content, {encoding: "utf8", mode: 0o600, flag: "wx"});
        renameSync(temp, target);
        chmodSync(target, 0o600);
    } catch (error) {
        rmSync(temp, {force: true});
        throw error;
    }
    return {path: target, sha256: sha256(content), bytes};
}

export function finalizeQaRun(runDir: string, options: {
    stagedReportPath: string;
    endCheckout: QaCheckoutFingerprint;
    finalizedAt?: string;
}): QaRun {
    const run = readQaRun(runDir);
    if (run.state === "finalized") {return run;}
    if (!validFingerprint(options.endCheckout)) {throw new Error("invalid ending checkout fingerprint");}
    if (run.owner !== "qa" && run.checkout.start.combined !== options.endCheckout.combined) {
        throw new Error(`${run.owner} checkout mutation detected`);
    }
    const missing = run.scopeLabels.filter((scope) =>
        !run.executions.some((item) => item.scope === scope && item.terminal)
    );
    if (missing.length > 0) {throw new Error(`QA run is missing selected scope records: ${missing.join(", ")}`);}
    if (!run.executions.some((item) => item.required && item.terminal)) {
        throw new Error("QA run has no required executable boundary");
    }
    for (const record of run.executions) {
        for (const evidence of record.evidence) {
            if (sha256QaFile(evidence.path) !== evidence.sha256 || statSync(evidence.path).size !== evidence.bytes) {
                throw new Error(`QA evidence hash mismatch: ${record.id}`);
            }
            if (evidence.kind === "visual") {
                const artifact = readVisualComparisonArtifact(dirname(evidence.path));
                if (artifact.status !== "finalized") {throw new Error(`QA visual evidence is open: ${record.id}`);}
            }
        }
    }
    if (run.baselineRunId !== null) {
        const baseline = readQaRun(join(dirname(runDir), run.baselineRunId));
        const identity = (record: QaExecutionRecord): string =>
            `${record.id}:${record.kind}:${record.scope}:${record.required}:${record.terminal}`;
        if (!sameStrings(baseline.executions.map(identity), run.executions.map(identity))) {
            throw new Error("QA baseline executor identity does not match");
        }
    }
    for (const initial of run.executions.filter((item) => !item.terminal)) {
        if (!initial.required || initial.status !== "FAIL") {
            throw new Error(`QA non-terminal record must be a required reproduced failure: ${initial.id}`);
        }
        const terminal = run.executions.filter((item) =>
            item.terminal && item.required && item.kind === initial.kind && item.scope === initial.scope
        );
        if (terminal.length === 0) {
            throw new Error(`QA non-terminal failure has no terminal retest: ${initial.id}`);
        }
        const passed = terminal.find((item) => item.status === "PASS");
        if (!passed) {continue;}
        const issue = run.issues.find((item) => item.executionId === initial.id && item.disposition === "fixed");
        if (!issue
            || !run.fixes.some((item) => item.issueId === issue.id)
            || !run.regressions.some((item) =>
                item.issueId === issue.id && item.status === "RED" && item.executionId === initial.id
            )
            || !run.regressions.some((item) =>
                item.issueId === issue.id && item.status === "GREEN" && item.executionId === passed.id
            )
            || !run.commits.some((item) => item.issueId === issue.id)) {
            throw new Error(`QA repaired failure is missing issue, fix, RED/GREEN, or commit proof: ${initial.id}`);
        }
    }
    const issueIds = new Set(run.issues.map((item) => item.id));
    for (const item of [...run.fixes, ...run.regressions, ...run.todos, ...run.commits]) {
        if (!issueIds.has(item.issueId)) {throw new Error(`QA annotation references unknown issue: ${item.issueId}`);}
    }
    for (const item of run.regressions) {
        if (!run.executions.some((record) => record.id === item.executionId)) {
            throw new Error(`QA regression references unknown execution: ${item.executionId}`);
        }
    }
    const finalizedAt = options.finalizedAt ?? new Date().toISOString();
    if (!validDate(finalizedAt)) {throw new Error("invalid QA finalization timestamp");}
    const overall = overallStatus(run.executions);
    const report = installReport(options.stagedReportPath, join(runDir, "report.md"), overall);
    run.checkout.end = options.endCheckout;
    run.source.commit = options.endCheckout.head;
    run.source.dirtyFingerprint = options.endCheckout.combined;
    run.report = report;
    run.overall = overall;
    run.state = "finalized";
    run.finalizedAt = finalizedAt;
    writeRun(runDir, run);
    return run;
}

export function checkQaRunCurrent(runDir: string, expected: QaCurrentExpectation): {
    runId: string;
    current: boolean;
    overall: QaRunStatus | null;
    reasons: string[];
} {
    const run = readQaRun(runDir);
    const reasons: string[] = [];
    if (run.state !== "finalized") {reasons.push("QA run is open");}
    if ((run.plan?.sha256 ?? null) !== expected.planSha256) {reasons.push("Plan identity changed");}
    if (run.caseEvidence.sha256 !== expected.caseSha256) {reasons.push("CASE identity changed");}
    if (run.designEvidence.sha256 !== expected.designSha256) {reasons.push("Design identity changed");}
    if (run.source.commit !== expected.commit) {reasons.push("source commit changed");}
    if (run.source.dirtyFingerprint !== expected.dirtyFingerprint) {reasons.push("dirty fingerprint changed");}
    if (run.source.targetRevision !== expected.targetRevision) {reasons.push("target revision changed");}
    for (const record of run.executions) {
        for (const evidence of record.evidence) {
            try {
                if (sha256QaFile(evidence.path) !== evidence.sha256 || statSync(evidence.path).size !== evidence.bytes) {
                    reasons.push(`execution evidence changed: ${record.id}`);
                } else if (evidence.kind === "visual") {
                    const artifact = readVisualComparisonArtifact(dirname(evidence.path));
                    if (artifact.status !== "finalized") {reasons.push(`visual evidence is open: ${record.id}`);}
                }
            } catch {
                reasons.push(`execution evidence missing or invalid: ${record.id}`);
            }
        }
    }
    if (run.report) {
        try {
            if (sha256QaFile(run.report.path) !== run.report.sha256 || statSync(run.report.path).size !== run.report.bytes) {
                reasons.push("QA report changed");
            }
        } catch { reasons.push("QA report missing"); }
    }
    return {runId: run.runId, current: reasons.length === 0, overall: run.overall, reasons};
}

export function listQaRuns(stateRoot: string, slug: string): ListedQaRun[] {
    if (!ID.test(slug)) {throw new Error("invalid QA project slug");}
    const root = join(stateRoot, "projects", slug, "qa-runs");
    if (!existsSync(root)) {return [];}
    const runs: ListedQaRun[] = [];
    for (const name of new Bun.Glob("*/run.json").scanSync({cwd: root})) {
        const runDir = dirname(join(root, name));
        try { runs.push({runDir, run: readQaRun(runDir)}); }
        catch {}
    }
    return runs.sort((left, right) =>
        left.run.createdAt.localeCompare(right.run.createdAt) || left.run.runId.localeCompare(right.run.runId)
    );
}

export function discardQaRun(runDir: string): void {
    const run = readQaRun(runDir);
    if (run.state !== "open") {throw new Error("finalized QA run cannot be discarded");}
    const parent = resolve(dirname(runDir));
    const target = resolve(runDir);
    if (!inside(parent, target) || basename(target) !== run.runId) {throw new Error("invalid QA run directory");}
    rmSync(target, {recursive: true, force: true});
}
