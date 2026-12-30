#!/usr/bin/env bun
/**
 * @fileoverview 管理 QA 运行的初始化执行记录和最终确认
 */

import {gitResult} from "../lib/git-repo.ts";
import {redactText} from "../lib/safety/sensitive-scan.ts";
import {existsSync, readFileSync} from "node:fs";
import {basename, dirname, join, normalize, resolve, sep} from "node:path";

import {isRecord, requiredEnv} from "../lib/services/qa-common.ts";
import {checkPlanCaseBody, readPlanCase} from "../lib/services/case.ts";
import {
    QA_RUNS_DIR,
    annotateQaRun,
    qaProjectIdentity,
    qaSourceCommit,
    qaSourceDirty,
    checkQaRunSnapshot,
    createQaRun,
    discardQaRun,
    finalizeQaRun,
    listQaRuns,
    readQaRun,
    recordQaExecution,
    type QaOwner,
    type QaRun,
} from "../lib/services/qa.ts";
import {
    executeQaRecord,
    qaNotApplicableRecord,
    qaUnverifiedRecord,
    type QaExecutionSpec,
} from "../lib/services/qa-execution.ts";
import {mockupPaths, snapshotDurablePlan} from "../lib/services/plan.ts";
import {projectStateDir} from "../lib/db";
import {assertAbsoluteStateRoot, PARAX_ENV, paraxStateRoot} from "../lib/config/settings.ts";

// QA 运行 CLI 支持的命令
const QA_RUN_COMMANDS = [
    "help", "init", "record", "annotate", "finalize", "read", "list", "check-current", "discard",
] as const;
// QA 运行 CLI 的机器可读调用合同
const QA_RUN_HELP = {
    usage: "parax-qa-run <command>",
    commands: {
        help: {stdin: null, env: []},
        init: {
            stdin: {
                owner: "qa | qa-only | ship",
                requestedTarget: "<target>",
                scopeLabels: ["<scope-id>"],
                planPath: "<plan-ref> | null",
                targetRevision: "<revision> | null",
                baselineRunId: "<run-id> | null",
            },
            env: [],
        },
        record: {
            env: ["QA_RUN_DIR"],
            executeCommand: {
                type: "execute",
                spec: {
                    id: "<execution-id>",
                    kind: "command",
                    scope: "<one init.scopeLabels value>",
                    required: true,
                    argv: ["<executable>", "<arg>"],
                    cwd: "<absolute-repository-path>",
                    effect: "read | write",
                    mutationApproved: false,
                    expected: {exitCode: 0, stdoutIncludes: ["<text>"]},
                },
            },
            executeBrowser: {
                type: "execute",
                spec: {
                    id: "<execution-id>",
                    kind: "browser",
                    scope: "<one init.scopeLabels value>",
                    required: true,
                    argv: ["<parax-browser-arg>"],
                    effect: "read | write",
                    mutationApproved: false,
                    expected: {exitCode: 0, stdoutIncludes: ["<text>"]},
                },
            },
            executeHttp: {
                type: "execute",
                spec: {
                    id: "<execution-id>",
                    kind: "http",
                    scope: "<one init.scopeLabels value>",
                    required: true,
                    url: "<http-or-https-url>",
                    method: "GET",
                    mutationApproved: false,
                    expected: {httpStatus: 200, bodyIncludes: ["<text>"]},
                },
            },
            executeVisual: {
                type: "execute",
                spec: {
                    id: "<execution-id>",
                    kind: "visual",
                    scope: "<one init.scopeLabels value>",
                    required: true,
                    comparisons: [{
                        scenarioId: "S1",
                        sourcePath: "<absolute-approved-image-path>",
                        screenshotPath: "<run-visual-screenshot-path>",
                    }],
                },
            },
            notApplicable: {
                type: "not_applicable",
                id: "<execution-id>",
                kind: "command | browser | http | visual",
                scope: "<one init.scopeLabels value>",
            },
            unverified: {
                type: "unverified",
                id: "<execution-id>",
                kind: "command | browser | http | visual",
                scope: "<one init.scopeLabels value>",
                reason: "<reason>",
            },
        },
        annotate: {
            env: ["QA_RUN_DIR"],
            stdinByKind: {
                supersede: {kind: "supersede", value: {executionId: "<execution-id>"}},
                issue: {kind: "issue", value: {
                    id: "<issue-id>", executionId: "<execution-id>",
                    summary: "<summary>", disposition: "fixed | open | deferred",
                }},
                fix: {kind: "fix", value: {
                    issueId: "<issue-id>", summary: "<summary>", files: ["<path>"],
                }},
                regression: {kind: "regression", value: {
                    issueId: "<issue-id>", command: "<command>",
                    status: "RED | GREEN", executionId: "<execution-id>",
                }},
                todo: {kind: "todo", value: {
                    issueId: "<issue-id>", id: "<todo-id>", status: "pending-ship | deferred",
                }},
                commit: {kind: "commit", value: {
                    issueId: "<issue-id>", commit: "<40-char-commit>",
                }},
            },
        },
        finalize: {stdin: null, env: ["QA_RUN_DIR", "QA_REPORT"]},
        read: {stdin: null, env: ["QA_RUN_DIR"]},
        list: {stdin: null, env: []},
        "check-current": {stdin: null, env: ["QA_RUN_DIR"], optionalEnv: ["QA_TARGET_REVISION"]},
        discard: {stdin: null, env: ["QA_RUN_DIR"]},
    },
    notes: [
        "Use init.runDir as QA_RUN_DIR.",
        "spec.scope must equal one value from init.scopeLabels.",
        "Set spec.required=false for an advisory execution; its result and evidence are retained"
        + " without determining overall status or authorizing repair.",
        "Every execute expected object needs at least one explicit assertion.",
        "Write effects require mutationApproved=true.",
        "qa-only and ship allow only issue annotations with disposition open or deferred."
        + " They reject fixed issues and supersede, fix, regression, todo, and commit annotations.",
    ],
} as const;
// QA 运行命令
type QaRunCommand = (typeof QA_RUN_COMMANDS)[number];
// QA 运行参数解析结果
type QaRunArgvResult = {ok: true; command: QaRunCommand} | {ok: false; error: string};

/**
 * 解析 QA 运行 CLI 参数
 * @param argv CLI 参数
 * @returns 参数解析结果
 */
function parseQaRunArgv(argv: readonly string[]): QaRunArgvResult {
    if (argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h")) {
        return {ok: true, command: "help"};
    }
    if (argv.length !== 1 || !(QA_RUN_COMMANDS as readonly string[]).includes(argv[0] ?? "")) {
        return {ok: false, error: `expected exactly one command (${QA_RUN_COMMANDS.join(" | ")})`};
    }
    return {ok: true, command: argv[0] as QaRunCommand};
}

/**
 * 读取当前 Git 工作树的根目录
 */
function repositoryRoot(): string {
    const result = gitResult(["rev-parse", "--show-toplevel"], process.cwd());
    if (result.exitCode !== 0) {
        throw new Error(result.stderr.trim() || "cannot read repository root");
    }
    return result.stdout.trim();
}

/**
 * 读取标准输入中的 JSON
 * @returns 解析后的 JSON 值
 */
function stdinJson(): unknown {
    const raw = readFileSync(0, "utf8");
    if (!raw.trim()) {
        throw new Error("JSON stdin is required");
    }
    try {
        return JSON.parse(raw) as unknown;
    } catch (error) {
        throw new Error(`invalid JSON stdin: ${(error as Error).message}`);
    }
}

/**
 * 校验非空字符串数组
 * @param value 待检查值
 * @param name 字段名
 * @returns 字符串数组
 */
function stringArray(value: unknown, name: string): string[] {
    if (!Array.isArray(value) || value.length === 0 || !value.every((item) => typeof item === "string")) {
        throw new Error(`${name} must be a non-empty string array`);
    }
    return value as string[];
}

/**
 * 校验可空字符串
 * @param value 待检查值
 * @param name 字段名
 * @returns 字符串或空值
 */
function nullableString(value: unknown, name: string): string | null {
    if (value === null || value === undefined) {
        return null;
    }
    if (typeof value !== "string") {
        throw new Error(`${name} must be a string or null`);
    }
    return value;
}

/**
 * 读取并校验计划 CASE 和设计证据
 * @param rawPlanRef 正式计划引用或空值
 * @returns QA 运行绑定的计划证据
 */
function planEvidence(rawPlanRef: string | null): Pick<QaRun, "plan" | "caseEvidence" | "designEvidence"> {
    if (rawPlanRef === null) {
        return {plan: null, caseEvidence: {status: "NOT_PROVIDED", path: null}, designEvidence: {paths: []}};
    }
    const {planPath: planRef, body, approvedMockups} = snapshotDurablePlan(rawPlanRef);
    const paths = approvedMockups.map((item) => item.path);
    const found = readPlanCase(basename(planRef), body, basename(dirname(planRef)));
    if (found) {
        checkPlanCaseBody(found.body, paths);
    }
    return {
        plan: {path: planRef, basename: basename(planRef)},
        caseEvidence: found ? {status: "VALID", path: found.path} : {status: "NOT_PROVIDED", path: null},
        designEvidence: {paths: [...new Set(mockupPaths(paraxStateRoot(), basename(dirname(planRef)), paths))]},
    };
}

/**
 * 初始化 QA 运行
 * @param input 初始化输入
 * @param slug 当前项目代号
 * @param gitRemote 首写登记的远端地址
 * @returns 新建的 QA 运行
 */
async function initRun(input: unknown, slug: string, gitRemote?: string) {
    if (!isRecord(input)) {
        throw new Error("QA init input must be an object");
    }
    if (!(["qa", "qa-only", "ship"] as const).includes(input.owner as QaOwner)) {
        throw new Error("owner must be qa, qa-only, or ship");
    }
    if (typeof input.requestedTarget !== "string" || !input.requestedTarget.trim()) {
        throw new Error("requestedTarget is required");
    }
    const repoRoot = repositoryRoot();
    // 初始化时区分文件和命令标签，文件移走后仍按原路径核对
    let requestedTarget = input.requestedTarget;
    if (!requestedTarget.includes("://")) {
        const path = resolve(repoRoot, requestedTarget);
        const explicit = /^\.[\\/]/.test(requestedTarget) || normalize(requestedTarget).startsWith(`..${sep}`);
        if (explicit ? !/\s/.test(requestedTarget) || existsSync(path) : await Bun.file(path).exists()) {
            requestedTarget = path;
        }
    }
    const identity = planEvidence(nullableString(input.planPath, "planPath"));
    return createQaRun({
        stateRoot: paraxStateRoot(),
        slug,
        gitRemote,
        owner: input.owner as QaOwner,
        ...identity,
        source: {
            commit: qaSourceCommit(repoRoot),
            dirty: qaSourceDirty(repoRoot),
            targetRevision: nullableString(input.targetRevision, "targetRevision"),
        },
        requestedTarget,
        scopeLabels: stringArray(input.scopeLabels, "scopeLabels"),
        baselineRunId: nullableString(input.baselineRunId, "baselineRunId"),
    });
}

/**
 * 在执行或修改前确认运行目录属于当前项目
 * @param slug 当前项目代号
 */
function writableRunDir(slug: string): string {
    const runDir = requiredEnv("QA_RUN_DIR");
    const project = projectStateDir(paraxStateRoot(), slug);
    if (dirname(resolve(runDir)) !== resolve(join(project, QA_RUNS_DIR))) {
        throw new Error("QA_RUN_DIR must belong to the current project");
    }
    return runDir;
}

/**
 * 核对开放 QA 运行的计划身份
 * @param runDir QA 运行目录
 * @returns QA 运行记录
 */
function assertOpenRunIdentity(runDir: string): ReturnType<typeof readQaRun> {
    const run = readQaRun(runDir);
    if (run.state === "finalized") {
        return run;
    }
    const identities = planEvidence(run.plan?.path ?? null);
    if (
        identities.caseEvidence.path !== run.caseEvidence.path
        || identities.designEvidence.paths.length !== run.designEvidence.paths.length
        || identities.designEvidence.paths.some((id) => !run.designEvidence.paths.includes(id))
    ) {
        throw new Error("QA open run Plan/CASE/Design identity is not current");
    }
    return run;
}

/**
 * 执行并记录一项 QA 边界
 * @param input QA 记录输入
 * @param slug 当前项目代号
 * @returns QA 执行记录
 */
async function record(input: unknown, slug: string) {
    if (!isRecord(input) || typeof input.type !== "string") {
        throw new Error("QA record input requires a type");
    }
    const runDir = writableRunDir(slug);
    const run = assertOpenRunIdentity(runDir);
    const repoRoot = repositoryRoot();
    const dirty = qaSourceDirty(repoRoot);
    if (run.owner !== "qa" && (dirty !== run.source.dirty || qaSourceCommit(repoRoot) !== run.source.commit)) {
        throw new Error(`${run.owner} open run checkout identity is not current`);
    }
    let execution;
    if (input.type === "execute") {
        if (!isRecord(input.spec)) {
            throw new Error("QA execute record requires spec");
        }
        const {id} = input.spec;
        if (run.executions.some((entry) => entry.id === id)) {
            throw new Error(`QA execution identity conflict: ${input.spec.id}; read the recorded result`);
        }
        execution = await executeQaRecord(input.spec as unknown as QaExecutionSpec, {
            repoRoot,
            runtimeRoot: join(import.meta.dir, ".."),
            runDir,
            run,
        });
    } else if (input.type === "not_applicable") {
        execution = qaNotApplicableRecord(
            String(input.id ?? ""),
            input.kind as Parameters<typeof qaNotApplicableRecord>[1],
            String(input.scope ?? ""),
        );
    } else if (input.type === "unverified") {
        execution = qaUnverifiedRecord(
            String(input.id ?? ""),
            input.kind as Parameters<typeof qaUnverifiedRecord>[1],
            String(input.scope ?? ""),
            String(input.reason ?? ""),
        );
    } else {
        throw new Error("QA record type must be execute, not_applicable, or unverified");
    }
    const endDirty = qaSourceDirty(repoRoot);
    if (run.owner !== "qa" && (qaSourceCommit(repoRoot) !== run.source.commit || endDirty !== run.source.dirty)) {
        throw new Error(`${run.owner} checkout mutation detected`);
    }
    recordQaExecution(runDir, execution, dirty || endDirty);
    return execution;
}

/**
 * 检查 QA 运行是否仍对应当前计划和仓库状态
 * @param runDir QA 运行目录
 * @returns 当前状态和失效原因
 */
function current(runDir: string) {
    const run = readQaRun(runDir);
    let identities;
    try {
        identities = planEvidence(run.plan?.path ?? null);
    } catch (error) {
        return {
            runId: run.runId,
            current: false,
            overall: run.overall,
            reasons: [`Plan/CASE/Design identity cannot be read: ${redactText((error as Error).message)}`],
        };
    }
    const repoRoot = repositoryRoot();
    return checkQaRunSnapshot(run, {
        repoRoot,
        casePath: identities.caseEvidence.path,
        designPaths: identities.designEvidence.paths,
        commit: qaSourceCommit(repoRoot),
        dirty: qaSourceDirty(repoRoot),
        targetRevision: process.env["QA_TARGET_REVISION"]?.trim() || null,
    });
}

/**
 * 分派 QA 运行 CLI 命令
 * @param argv CLI 参数
 * @returns 进程退出码
 */
async function dispatch(argv: readonly string[]): Promise<number> {
    const parsed = parseQaRunArgv(argv);
    if (!parsed.ok) {
        process.stderr.write(`parax-qa-run: ${parsed.error}\n`);
        return 2;
    }
    if (parsed.command === "help") {
        process.stdout.write(`${JSON.stringify(QA_RUN_HELP, null, 2)}\n`);
        return 0;
    }
    assertAbsoluteStateRoot();
    const {slug, gitRemote} = qaProjectIdentity();
    // 让正式计划校验与浏览器子进程沿用本次选定的项目
    process.env[PARAX_ENV.PROJECT_SLUG] = slug;
    switch (parsed.command) {
        case "init":
            process.stdout.write(`${JSON.stringify(await initRun(stdinJson(), slug, gitRemote))}\n`);
            return 0;
        case "record":
            process.stdout.write(`${JSON.stringify(await record(stdinJson(), slug))}\n`);
            return 0;
        case "annotate": {
            const input = stdinJson();
            if (!isRecord(input) || typeof input.kind !== "string" || !isRecord(input.value)) {
                throw new Error("QA annotation requires kind and value");
            }
            const run = annotateQaRun(
                writableRunDir(slug),
                input as unknown as Parameters<typeof annotateQaRun>[1],
            );
            process.stdout.write(`${JSON.stringify(run)}\n`);
            return 0;
        }
        case "finalize": {
            const runDir = writableRunDir(slug);
            assertOpenRunIdentity(runDir);
            const repoRoot = repositoryRoot();
            const finalized = finalizeQaRun(runDir, {
                stagedReportPath: requiredEnv("QA_REPORT"),
                endCommit: qaSourceCommit(repoRoot),
                endDirty: qaSourceDirty(repoRoot),
            });
            process.stdout.write(`${JSON.stringify(finalized)}\n`);
            if (finalized.overall === "PASS") {
                return 0;
            }
            return finalized.overall === "FAIL" ? 2 : 3;
        }
        case "read":
            process.stdout.write(`${JSON.stringify(readQaRun(requiredEnv("QA_RUN_DIR")))}\n`);
            return 0;
        case "list":
            process.stdout.write(`${JSON.stringify({runs: listQaRuns(paraxStateRoot(), slug)})}\n`);
            return 0;
        case "check-current": {
            const result = current(requiredEnv("QA_RUN_DIR"));
            process.stdout.write(`${JSON.stringify(result)}\n`);
            return result.current ? 0 : 3;
        }
        case "discard":
            discardQaRun(writableRunDir(slug));
            process.stdout.write('{"discarded":true}\n');
            return 0;
    }
}

if (import.meta.main) {
    try {
        process.exitCode = await dispatch(process.argv.slice(2));
    } catch (error) {
        process.stderr.write(`parax-qa-run: ${redactText((error as Error).message)}\n`);
        process.exitCode = 1;
    }
}
