#!/usr/bin/env bun
/**
 * @fileoverview 管理 QA 运行的初始化执行记录和最终确认
 */

import {createHash} from "node:crypto";
import {readFileSync, realpathSync, statSync} from "node:fs";
import {homedir} from "node:os";
import {basename, join} from "node:path";

import {checkCaseShape} from "../lib/bdd-case-shape.ts";
import {checkCaseVisualTargets} from "../lib/case-visual-target.ts";
import {
    annotateQaRun,
    captureQaCheckoutFingerprint,
    checkQaRunCurrent,
    createQaRun,
    discardQaRun,
    finalizeQaRun,
    listQaRuns,
    readQaRun,
    recordQaExecution,
    type QaOwner,
} from "../lib/qa-artifact.ts";
import {
    executeQaRecord,
    qaNotApplicableRecord,
    qaUnverifiedRecord,
    type QaExecutionSpec,
} from "../lib/qa-execution.ts";
import {
    checkPlanArtifactShape,
    extractCaseReport,
    extractDesignEvidence,
} from "../lib/plan-artifact.ts";
import {deriveSlug} from "./parax-slug.ts";

// QA 运行 CLI 支持的命令
export const QA_RUN_COMMANDS = [
    "help", "init", "record", "annotate", "finalize", "read", "list", "check-current", "discard",
] as const;
// QA 运行 CLI 的机器可读调用合同
export const QA_RUN_HELP = {
    usage: "parax-qa-run <command>",
    commands: {
        help: {stdin: null, env: []},
        init: {
            stdin: {
                owner: "qa | qa-only | ship",
                requestedTarget: "<target>",
                scopeLabels: ["<scope-id>"],
                planPath: "<absolute-plan-path> | null",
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
                        targetRunId: "<approved-run-id>",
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
                    summary: "<summary>", disposition: "fixed",
                }},
                fix: {kind: "fix", value: {
                    issueId: "<issue-id>", summary: "<summary>", files: ["<path>"],
                }},
                regression: {kind: "regression", value: {
                    issueId: "<issue-id>", command: "<command>",
                    status: "RED | GREEN", executionId: "<execution-id>",
                }},
                todo: {kind: "todo", value: {
                    issueId: "<issue-id>", id: "<todo-id>", status: "pending-ship",
                }},
                commit: {kind: "commit", value: {
                    issueId: "<issue-id>", commit: "<40-char-commit>",
                }},
            },
        },
        finalize: {stdin: null, env: ["QA_RUN_DIR", "QA_REPORT"]},
        read: {stdin: null, env: ["QA_RUN_DIR"]},
        list: {stdin: null, env: []},
        "check-current": {stdin: null, env: ["QA_RUN_DIR"]},
        discard: {stdin: null, env: ["QA_RUN_DIR"]},
    },
    notes: [
        "Use init.runDir as QA_RUN_DIR.",
        "spec.scope must equal one value from init.scopeLabels.",
        "Every execute expected object needs at least one explicit assertion.",
        "Write effects require mutationApproved=true.",
    ],
} as const;
// QA 运行命令
type QaRunCommand = (typeof QA_RUN_COMMANDS)[number];
// QA 运行参数解析结果
export type QaRunArgvResult = {ok: true; command: QaRunCommand} | {ok: false; error: string};

/**
 * 解析 QA 运行 CLI 参数
 * @param argv CLI 参数
 * @returns 参数解析结果
 */
export function parseQaRunArgv(argv: readonly string[]): QaRunArgvResult {
    if (argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h")) {
        return {ok: true, command: "help"};
    }
    if (argv.length !== 1 || !(QA_RUN_COMMANDS as readonly string[]).includes(argv[0] ?? "")) {
        return {ok: false, error: `expected exactly one command (${QA_RUN_COMMANDS.join(" | ")})`};
    }
    return {ok: true, command: argv[0] as QaRunCommand};
}

/**
 * 计算文本的 SHA-256
 * @param value 文本值
 * @returns 十六进制摘要
 */
function sha256(value: string): string {
    return createHash("sha256").update(value).digest("hex");
}

/**
 * 返回 ParaX 状态根目录
 * @returns 状态根目录
 */
function stateRoot(): string {
    return process.env["PARAX_STATE_ROOT"]?.trim() || join(homedir(), ".parax");
}

/**
 * 返回当前项目标识
 * @returns 项目标识
 */
function slug(): string {
    return process.env["SLUG"]?.trim() || deriveSlug();
}

/**
 * 读取必填环境变量
 * @param name 环境变量名
 * @returns 非空环境变量值
 */
function requiredEnv(name: string): string {
    const value = process.env[name]?.trim() ?? "";
    if (!value) {
        throw new Error(`${name} is required`);
    }
    return value;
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
 * 判断值是否为普通对象
 * @param value 待检查值
 * @returns 是否为普通对象
 */
function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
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
 * @param pathValue 计划文件路径或空值
 * @returns QA 运行绑定的计划证据
 */
function planEvidence(pathValue: string | null): {
    plan: {path: string; basename: string; sha256: string} | null;
    caseEvidence: {status: "VALID" | "NOT_PROVIDED"; sha256: string | null};
    designEvidence: {sha256: string | null; runIds: string[]};
} {
    if (pathValue === null) {
        return {
            plan: null,
            caseEvidence: {status: "NOT_PROVIDED", sha256: null},
            designEvidence: {sha256: null, runIds: []},
        };
    }
    const path = realpathSync(pathValue);
    if (!statSync(path).isFile()) {
        throw new Error("selected Plan is not a file");
    }
    const text = readFileSync(path, "utf8");
    const artifactProblems = checkPlanArtifactShape(text);
    if (artifactProblems.length > 0) {
        throw new Error(`invalid selected Plan: ${artifactProblems.join("; ")}`);
    }
    const design = extractDesignEvidence(text);
    const approvedRunIds = design.approvedMockups.map((item) => item.runId);
    const caseBody = extractCaseReport(text);
    if (caseBody !== null) {
        const caseProblems = checkCaseShape(caseBody);
        const visualProblems = checkCaseVisualTargets(caseBody, approvedRunIds);
        if (caseProblems.length > 0 || visualProblems.length > 0) {
            throw new Error([
                ...caseProblems.map((item) => `invalid CASE${item.block ? ` ${item.block}` : ""}: ${item.problem}`),
                ...visualProblems.map((item) => `invalid CASE visual target: ${item}`),
            ].join("; "));
        }
    }
    const runIds = [...new Set([
        ...(design.designReviewRunId ? [design.designReviewRunId] : []),
        ...approvedRunIds,
    ])];
    const hasDesign = runIds.length > 0;
    return {
        plan: {path, basename: basename(path), sha256: sha256(text)},
        caseEvidence: caseBody === null
            ? {status: "NOT_PROVIDED", sha256: null}
            : {status: "VALID", sha256: sha256(caseBody)},
        designEvidence: {
            sha256: hasDesign ? sha256(JSON.stringify(design)) : null,
            runIds,
        },
    };
}

/**
 * 初始化 QA 运行
 * @param input 初始化输入
 * @returns 新建的 QA 运行
 */
function initRun(input: unknown) {
    if (!isRecord(input)) {
        throw new Error("QA init input must be an object");
    }
    if (!(["qa", "qa-only", "ship"] as const).includes(input.owner as QaOwner)) {
        throw new Error("owner must be qa, qa-only, or ship");
    }
    if (typeof input.requestedTarget !== "string" || !input.requestedTarget.trim()) {
        throw new Error("requestedTarget is required");
    }
    const repoRoot = realpathSync(process.cwd());
    const checkout = captureQaCheckoutFingerprint(repoRoot);
    const identity = planEvidence(nullableString(input.planPath, "planPath"));
    return createQaRun({
        stateRoot: stateRoot(),
        slug: slug(),
        owner: input.owner as QaOwner,
        ...identity,
        source: {
            commit: checkout.head,
            dirtyFingerprint: checkout.combined,
            targetRevision: nullableString(input.targetRevision, "targetRevision"),
        },
        startCheckout: checkout,
        requestedTarget: input.requestedTarget,
        scopeLabels: stringArray(input.scopeLabels, "scopeLabels"),
        baselineRunId: nullableString(input.baselineRunId, "baselineRunId"),
    });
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
        (identities.plan?.sha256 ?? null) !== (run.plan?.sha256 ?? null)
        || identities.caseEvidence.sha256 !== run.caseEvidence.sha256
        || identities.designEvidence.sha256 !== run.designEvidence.sha256
        || identities.designEvidence.runIds.length !== run.designEvidence.runIds.length
        || identities.designEvidence.runIds.some((id) => !run.designEvidence.runIds.includes(id))
    ) {
        throw new Error("QA open run Plan/CASE/Design identity is not current");
    }
    return run;
}

/**
 * 执行并记录一项 QA 边界
 * @param input QA 记录输入
 * @returns QA 执行记录
 */
async function record(input: unknown) {
    if (!isRecord(input) || typeof input.type !== "string") {
        throw new Error("QA record input requires a type");
    }
    const runDir = requiredEnv("QA_RUN_DIR");
    const run = assertOpenRunIdentity(runDir);
    if (run.owner !== "qa") {
        const checkout = captureQaCheckoutFingerprint(realpathSync(process.cwd()));
        if (checkout.combined !== run.checkout.start.combined) {
            throw new Error(`${run.owner} open run checkout identity is not current`);
        }
    }
    let execution;
    if (input.type === "execute") {
        if (!isRecord(input.spec)) {
            throw new Error("QA execute record requires spec");
        }
        execution = await executeQaRecord(input.spec as unknown as QaExecutionSpec, {
            repoRoot: realpathSync(process.cwd()),
            runtimeRoot: join(import.meta.dir, ".."),
            runDir,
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
    recordQaExecution(runDir, execution);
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
            reasons: [`Plan/CASE/Design identity cannot be read: ${(error as Error).message}`],
        };
    }
    const checkout = captureQaCheckoutFingerprint(realpathSync(process.cwd()));
    return checkQaRunCurrent(runDir, {
        planSha256: identities.plan?.sha256 ?? null,
        caseSha256: identities.caseEvidence.sha256,
        designSha256: identities.designEvidence.sha256,
        commit: checkout.head,
        dirtyFingerprint: checkout.combined,
        targetRevision: process.env["QA_TARGET_REVISION"]?.trim() || run.source.targetRevision,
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
    switch (parsed.command) {
        case "help":
            process.stdout.write(`${JSON.stringify(QA_RUN_HELP, null, 2)}\n`);
            return 0;
        case "init":
            process.stdout.write(`${JSON.stringify(initRun(stdinJson()))}\n`);
            return 0;
        case "record":
            process.stdout.write(`${JSON.stringify(await record(stdinJson()))}\n`);
            return 0;
        case "annotate": {
            const input = stdinJson();
            if (!isRecord(input) || typeof input.kind !== "string" || !isRecord(input.value)) {
                throw new Error("QA annotation requires kind and value");
            }
            const run = annotateQaRun(
                requiredEnv("QA_RUN_DIR"),
                input as unknown as Parameters<typeof annotateQaRun>[1],
            );
            process.stdout.write(`${JSON.stringify(run)}\n`);
            return 0;
        }
        case "finalize": {
            const runDir = requiredEnv("QA_RUN_DIR");
            assertOpenRunIdentity(runDir);
            const finalized = finalizeQaRun(runDir, {
                stagedReportPath: requiredEnv("QA_REPORT"),
                endCheckout: captureQaCheckoutFingerprint(realpathSync(process.cwd())),
            });
            process.stdout.write(`${JSON.stringify(finalized)}\n`);
            return finalized.overall === "PASS" ? 0 : finalized.overall === "FAIL" ? 2 : 3;
        }
        case "read":
            process.stdout.write(`${JSON.stringify(readQaRun(requiredEnv("QA_RUN_DIR")))}\n`);
            return 0;
        case "list":
            process.stdout.write(`${JSON.stringify({runs: listQaRuns(stateRoot(), slug())})}\n`);
            return 0;
        case "check-current": {
            const result = current(requiredEnv("QA_RUN_DIR"));
            process.stdout.write(`${JSON.stringify(result)}\n`);
            return result.current ? 0 : 3;
        }
        case "discard":
            discardQaRun(requiredEnv("QA_RUN_DIR"));
            process.stdout.write('{"discarded":true}\n');
            return 0;
    }
}

if (import.meta.main) {
    try {
        process.exitCode = await dispatch(process.argv.slice(2));
    } catch (error) {
        process.stderr.write(`parax-qa-run: ${(error as Error).message}\n`);
        process.exitCode = 1;
    }
}
