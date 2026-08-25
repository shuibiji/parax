#!/usr/bin/env bun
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

export const QA_RUN_COMMANDS = [
    "init", "record", "annotate", "finalize", "read", "list", "check-current", "discard",
] as const;
type QaRunCommand = (typeof QA_RUN_COMMANDS)[number];
export type QaRunArgvResult = {ok: true; command: QaRunCommand} | {ok: false; error: string};

export function parseQaRunArgv(argv: readonly string[]): QaRunArgvResult {
    if (argv.length !== 1 || !(QA_RUN_COMMANDS as readonly string[]).includes(argv[0] ?? "")) {
        return {ok: false, error: `expected exactly one command (${QA_RUN_COMMANDS.join(" | ")})`};
    }
    return {ok: true, command: argv[0] as QaRunCommand};
}

function sha256(value: string): string {
    return createHash("sha256").update(value).digest("hex");
}

function stateRoot(): string {
    return process.env["PARAX_STATE_ROOT"]?.trim() || join(homedir(), ".parax");
}

function slug(): string {
    return process.env["SLUG"]?.trim() || deriveSlug();
}

function requiredEnv(name: string): string {
    const value = process.env[name]?.trim() ?? "";
    if (!value) {throw new Error(`${name} is required`);}
    return value;
}

function stdinJson(): unknown {
    const raw = readFileSync(0, "utf8");
    if (!raw.trim()) {throw new Error("JSON stdin is required");}
    try { return JSON.parse(raw) as unknown; }
    catch (error) { throw new Error(`invalid JSON stdin: ${(error as Error).message}`); }
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringArray(value: unknown, name: string): string[] {
    if (!Array.isArray(value) || value.length === 0 || !value.every((item) => typeof item === "string")) {
        throw new Error(`${name} must be a non-empty string array`);
    }
    return value as string[];
}

function nullableString(value: unknown, name: string): string | null {
    if (value === null || value === undefined) {return null;}
    if (typeof value !== "string") {throw new Error(`${name} must be a string or null`);}
    return value;
}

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
    if (!statSync(path).isFile()) {throw new Error("selected Plan is not a file");}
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

function initRun(input: unknown) {
    if (!isRecord(input)) {throw new Error("QA init input must be an object");}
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

function assertOpenRunIdentity(runDir: string): ReturnType<typeof readQaRun> {
    const run = readQaRun(runDir);
    if (run.state === "finalized") {return run;}
    const identities = planEvidence(run.plan?.path ?? null);
    if ((identities.plan?.sha256 ?? null) !== (run.plan?.sha256 ?? null)
        || identities.caseEvidence.sha256 !== run.caseEvidence.sha256
        || identities.designEvidence.sha256 !== run.designEvidence.sha256
        || identities.designEvidence.runIds.length !== run.designEvidence.runIds.length
        || identities.designEvidence.runIds.some((id) => !run.designEvidence.runIds.includes(id))) {
        throw new Error("QA open run Plan/CASE/Design identity is not current");
    }
    return run;
}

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
        if (!isRecord(input.spec)) {throw new Error("QA execute record requires spec");}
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

async function dispatch(argv: readonly string[]): Promise<number> {
    const parsed = parseQaRunArgv(argv);
    if (!parsed.ok) {
        process.stderr.write(`parax-qa-run: ${parsed.error}\n`);
        return 2;
    }
    switch (parsed.command) {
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
    try { process.exitCode = await dispatch(process.argv.slice(2)); }
    catch (error) {
        process.stderr.write(`parax-qa-run: ${(error as Error).message}\n`);
        process.exitCode = 1;
    }
}
