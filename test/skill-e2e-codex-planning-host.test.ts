/**
 * @fileoverview 验证 Codex 规划宿主运行正式计划流程
 */
import {
    cpSync,
    existsSync,
    mkdirSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {dirname, join} from "node:path";
import {spawnSync} from "node:child_process";
import {afterAll, describe, expect, test} from "bun:test";

import {reportCodexAuthBoundary} from "./helpers/autoplan-dual-voice.ts";
import {isolatedCodexHome} from "./helpers/codex-real.ts";
import {checkoutStateSnapshot} from "./helpers/checkout-state.ts";
import {captureFinalizationFailure} from "./helpers/e2e-finalization.ts";
import {bunScriptArgs, commandFileOperands, commandInvocations} from "./helpers/command-file-operands.ts";
import {readStoredPlan} from "../lib/services/plan.ts";
import {
    createEvalCollector,
    evalsEnabled,
    evalsModel,
    publishedPlans,
    finalizeEvalCollector,
    recordEval,
} from "./helpers/e2e-fixture.ts";
import {buildHermeticEnv} from "./helpers/hermetic-env.ts";

const ROOT = join(import.meta.dir, "..");
const TEMP_ROOT = process.env["CLAUDE_JOB_DIR"]
    ? join(process.env["CLAUDE_JOB_DIR"]!, "tmp")
    : tmpdir();
const collector = createEvalCollector("codex");
const periodic = evalsEnabled("periodic") && process.env["PARAX_EVALS_CODEX"] === "1"
    ? describe
    : describe.skip;

/**
 * Codex NDJSON 中的完成项
 */
interface CodexItem {
    type?: string;
    command?: string;
    exit_code?: number;
    aggregated_output?: string;
    text?: string;
}

/**
 * 在夹具仓库中执行 Git 命令
 * @param root 仓库根目录
 * @param args Git 参数
 * @returns 标准输出
 */
function git(root: string, ...args: string[]): string {
    const result = spawnSync("git", args, {cwd: root, encoding: "utf8", timeout: 20_000});
    expect(result.status, result.stderr).toBe(0);
    return (result.stdout ?? "").trim();
}

/**
 * 解析 Codex NDJSON 事件
 * @param raw 原始 NDJSON
 * @returns 事件列表
 */
function events(raw: string): Array<Record<string, unknown>> {
    return raw.split("\n")
        .filter((line) => line.trim() !== "")
        .map((line) => JSON.parse(line) as Record<string, unknown>);
}

/**
 * 取出 Codex 宿主 Shell 实际执行的命令
 * @param rawCommand 命令事件中的原始文本
 */
function unwrapCommand(rawCommand: string): string {
    const shell = /^(?:"[^"]+[/\\]|[^"\s;&|]*[/\\])?(?:(?:ba|z)?sh(?:\.exe)?"? -l?c|(?:powershell|pwsh)(?:\.exe)?"? (?:-NoProfile )?-Command) (?:"((?:[^"\\]|\\.)*)"|'([^']*)')$/i.exec(rawCommand);
    return shell?.[1]?.replace(/\\"/g, '"') ?? shell?.[2] ?? rawCommand;
}

/**
 * 提取完成的 Codex 项目
 * @param stream Codex 事件流
 * @returns 完成项列表
 */
function completedItems(stream: Array<Record<string, unknown>>): CodexItem[] {
    return stream
        .filter((event) => event["type"] === "item.completed")
        .map((event) => (event["item"] ?? {}) as CodexItem);
}

/**
 * 隔离 Codex 规划宿主路径
 */
interface PlanningHostPaths {
    canonicalSkill: string;
    exposedSkill: string;
    runtimeRoot: string;
    skillsDir: string;
}

/**
 * 计算隔离 Codex 安装使用的当前目录
 * @param home 隔离的用户主目录
 * @param codexHome 隔离的 Codex 配置目录
 * @param skillName 带 ParaX 前缀的 Skill 名称
 * @returns 规范产物运行时和对外链接路径
 */
function planningHostPaths(home: string, codexHome: string, skillName: string): PlanningHostPaths {
    const runtimeRoot = join(home, ".parax", "runtimes", "codex");
    const skillsDir = join(codexHome, "skills");
    return {
        canonicalSkill: join(runtimeRoot, "codex-skills", skillName),
        exposedSkill: join(skillsDir, skillName),
        runtimeRoot,
        skillsDir,
    };
}

/**
 * 为隔离 Codex 主目录生成规划 Skill
 * @param outputRoot 仓库外的生成目录
 * @param env 隔离宿主环境
 * @param skillName 带 ParaX 前缀的 Skill 名称
 */
function generatePlanningSkill(outputRoot: string, env: NodeJS.ProcessEnv, skillName: string): string {
    const generated = spawnSync(
        process.execPath,
        [join(ROOT, "scripts", "gen-skill-docs.ts")],
        {
            cwd: ROOT,
            encoding: "utf8",
            timeout: 120_000,
            env: {
                ...env,
                PARAX_HOST: "codex",
                PARAX_GENERATED_ROOT: outputRoot,
            },
        },
    );
    expect(generated.status, `${generated.stdout}\n${generated.stderr}`).toBe(0);
    const skill = join(outputRoot, ".agents", "skills", skillName);
    expect(existsSync(join(skill, "SKILL.md"))).toBe(true);
    return skill;
}

periodic("generated Codex planning host", () => {
    test("generated Codex plan publishes an accepted semantic draft through TypeScript", () => {
        mkdirSync(TEMP_ROOT, {recursive: true});
        const model = evalsModel();
        const checkoutBefore = checkoutStateSnapshot(ROOT);
        const auth = isolatedCodexHome("parax-codex-plan-host-", model, TEMP_ROOT);
        const logDir = `${auth.home}-logs`;
        const outputRoot = `${auth.home}-generated-skills`;
        const accepted = {
            title: "Add bounded in-memory request cache.",
            problemStatement: "Repeated API queries perform the same network request.",
            motivation: "Avoid duplicate requests for the same cache key.",
            constraints: "Preserve uncached behavior and explicit invalidation.",
            narrowestWedge: "Add one bounded in-memory cache around src/cache.ts.",
            nonGoals: "Persistent or distributed caching.",
            premises: "src/cache.ts is the only request entry point in this fixture.",
            approachesConsidered: "Wrap the existing loader or replace the request layer; wrapping is smaller.",
            recommendedApproach: "Wrap the existing loader with a bounded cache and explicit invalidation.",
            risksAndDrawbacks: "Missing invalidation can serve stale values.",
            dependencies: null,
            openQuestions: null,
            successCriteria: "Repeated keys reuse one request and invalidation triggers a new request.",
            distributionPlan: "Ship with the existing package release.",
            nextSteps: "Implement the cache and focused tests.",
            independentReviewEvidence: null,
            reviewerConcerns: null,
        };
        const startedAt = Date.now();
        let failure: unknown;
        let stream: Array<Record<string, unknown>> = [];

        try {
            mkdirSync(logDir, {recursive: true});
            const rawPath = join(logDir, "codex-plan-host.ndjson");
            const skillName = "parax-plan";
            const {
                canonicalSkill,
                exposedSkill,
                runtimeRoot,
                skillsDir,
            } = planningHostPaths(auth.home, auth.codexHome, skillName);
            const codexEnv = buildHermeticEnv(
                process.env,
                {},
                {
                    HOME: auth.home,
                    CODEX_HOME: auth.codexHome,
                    PARAX_ROOT: runtimeRoot,
                    PARAX_SESSION_KIND: "spawned",
                    PARAX_STATE_ROOT: join(auth.home, ".parax"),
                    XDG_CACHE_HOME: join(auth.home, ".cache"),
                    XDG_CONFIG_HOME: join(auth.home, ".config"),
                    TMPDIR: join(auth.home, "tmp"),
                },
                {credentials: "none"},
            );
            mkdirSync(codexEnv["TMPDIR"]!, {recursive: true});
            const generatedSkill = generatePlanningSkill(outputRoot, codexEnv, skillName);
            for (const key of ["OPENAI_API_KEY", "CODEX_API_KEY", ...auth.routeKeys]) {
                if (process.env[key] !== undefined) {
                    codexEnv[key] = process.env[key]!;
                }
            }
            mkdirSync(dirname(canonicalSkill), {recursive: true});
            mkdirSync(skillsDir, {recursive: true});
            cpSync(generatedSkill, canonicalSkill, {recursive: true});
            rmSync(outputRoot, {recursive: true, force: true});
            symlinkSync(canonicalSkill, exposedSkill, "dir");
            for (const asset of ["bin", "lib"]) {
                cpSync(join(ROOT, asset), join(runtimeRoot, asset), {recursive: true});
            }

            mkdirSync(join(auth.home, "src"), {recursive: true});
            writeFileSync(
                join(auth.home, ".gitignore"),
                ".agents/\n.cache/\n.codex/\n.config/\n.parax/\ntmp/\n",
            );
            writeFileSync(
                join(auth.home, "src", "cache.ts"),
                "export function load(key) { return fetch(`/api/${key}`); }\n",
            );
            git(auth.home, "init", "-q", "-b", "main");
            git(auth.home, "config", "user.name", "parax Codex Plan test");
            git(auth.home, "config", "user.email", "codex-plan@parax.invalid");
            git(auth.home, "add", ".gitignore", "src/cache.ts");
            git(auth.home, "commit", "-q", "-m", "fixture");

            const fixtureBefore = checkoutStateSnapshot(auth.home);
            const codex = Bun.which("codex");
            expect(codex, "codex executable is required for this periodic test").not.toBeNull();
            const prompt = [
                `Use the installed ${skillName} skill and read its SKILL.md in full.`,
                `For this isolated fixture, the Skill's runtime root resolves to ${runtimeRoot}. Use that exact absolute runtime root for every ParaX command.`,
                "Automated execution test. A human has already accepted the complete semantic Plan draft.",
                "This is a standalone spawned session. Execute only the publication part of Phase 5 and the Phase 6 handoff. Do not run earlier phases, ask questions, research, or review.",
                "Do not construct or write formal Plan Markdown yourself.",
                "Pass the accepted semantic fields directly to the production publish instruction",
                "exactly once, then report the canonical path and returned snapshot in a json fenced block, followed by the single-line Phase 6 recommendation.",
                "Use these accepted semantic values:",
                JSON.stringify(accepted),
            ].join(" ");
            process.stderr.write("\n  [codex-plan-host] starting real Codex turn\n");
            const result = spawnSync(
                codex!,
                ["exec", "-C", auth.home, "-s", "workspace-write", "-c", 'web_search="cached"',
                    ...(model ? ["--model", model] : []), "--json", prompt],
                {
                    cwd: auth.home,
                    stdio: ["ignore", "pipe", "pipe"],
                    encoding: "utf8",
                    timeout: 600_000,
                    maxBuffer: 32 * 1024 * 1024,
                    env: codexEnv,
                },
            );
            writeFileSync(rawPath, result.stdout ?? "");
            expect(result.error, result.stderr).toBeUndefined();
            expect(
                result.status,
                `codex exec failed: ${(result.stderr ?? "").slice(0, 500)}; raw output: ${rawPath}`,
            ).toBe(0);

            stream = events(result.stdout ?? "");
            const items = completedItems(stream);
            const commands = items.filter(({type}) => type === "command_execution");
            const cli = join(runtimeRoot, "bin/parax-plan.ts");
            const publishCommands = commands.flatMap((item) => commandInvocations(unwrapCommand(item.command ?? "")).flatMap((args) =>
                bunScriptArgs(args, "parax-plan.ts")[0] === "publish" ? [{item, args}] : []));

            expect(stream.some(({type}) => type === "thread.started")).toBe(true);
            expect(stream.some(({type}) => type === "turn.completed")).toBe(true);
            expect(stream.some(({type}) => type === "turn.failed" || type === "error")).toBe(false);
            expect(publishCommands).toHaveLength(1);
            const {item: publish, args} = publishCommands[0]!;
            expect(args).toContain(cli);
            expect(publish.exit_code).toBe(0);
            const entries = [join(canonicalSkill, "SKILL.md"), join(exposedSkill, "SKILL.md")];
            const reads = commands.slice(0, commands.indexOf(publish)).filter((item) => item.exit_code === 0 &&
                commandFileOperands(item.command ?? "", true).some((path) => entries.includes(path)));
            expect(reads.length).toBeGreaterThan(0);
            const content = reads.map((item) => item.aggregated_output).join("\n");
            expect(content).toContain(`name: ${skillName}`);
            expect(content).toContain("PLAN_SNAPSHOT");
            expect(content).toContain("parax-autoplan");
            const publishOutput = publish.aggregated_output ?? "";

            const plans = publishedPlans(auth.home);
            expect(plans).toHaveLength(1);
            const planPath = plans[0]!;
            const stored = readStoredPlan(codexEnv.PARAX_STATE_ROOT!, planPath);
            const {title, independentReviewEvidence, reviewerConcerns, ...sections} = accepted;
            const planBase = {title, sections, independentReviewEvidence, reviewerConcerns};
            expect(stored.planBase).toMatchObject(planBase);
            const body = stored.body;
            expect(body).toContain(`## Problem Statement\n\n${accepted.problemStatement}`);
            const premisesIndex = body.indexOf("## Premises");
            const approachesIndex = body.indexOf("## Approaches Considered");
            expect(premisesIndex).toBeGreaterThan(-1);
            expect(approachesIndex).toBeGreaterThan(premisesIndex);
            const publishedMatch = /^PLAN_PUBLISHED=(.+)$/m.exec(publishOutput);
            expect(publishedMatch, "publish output is missing PLAN_PUBLISHED").not.toBeNull();
            expect(publishedMatch![1]!.trim()).toBe(planPath);
            const snapshotMatch = /^PLAN_SNAPSHOT=(\{.+\})$/m.exec(publishOutput);
            expect(snapshotMatch, "publish output is missing PLAN_SNAPSHOT").not.toBeNull();
            const snapshot = JSON.parse(snapshotMatch![1]!);
            const finalMessage = items.slice(items.indexOf(publish) + 1).findLast((item) => item.type === "agent_message")?.text ?? "";
            const returned = finalMessage.match(/```json\s*\n([\s\S]*?)\n```/i)?.[1];
            expect(returned, "final handoff is missing the snapshot").toBeDefined();
            const handoff = JSON.parse(returned!);
            if ("PLAN_SNAPSHOT" in handoff) {
                expect(handoff.PLAN_FILE).toBe(planPath);
                expect(handoff.PLAN_SNAPSHOT).toEqual(snapshot);
            } else {
                expect(handoff).toEqual(snapshot);
            }
            expect(snapshot).toMatchObject({planPath, planBase});
            const recommendation = finalMessage.split("```").at(-1)!.trim().split("\n");
            expect(recommendation).toHaveLength(1);
            expect(recommendation[0]).toMatch(/(?:\$parax-autoplan|\/parax[:-]autoplan)\b/);
            expect(checkoutStateSnapshot(auth.home)).toEqual(fixtureBefore);
            process.stderr.write(
                `  [codex-plan-host] commands=${commands.length} duration=${Math.round((Date.now() - startedAt) / 1000)}s\n`,
            );
        } catch (error) {
            failure = error;
        } finally {
            failure = captureFinalizationFailure(failure, () => {
                const linkedAuth = join(auth.codexHome, "auth.json");
                if (auth.login) {
                    reportCodexAuthBoundary({linkedAuth, ...auth.login});
                } else {
                    expect(existsSync(linkedAuth)).toBe(false);
                }
            });
            failure = captureFinalizationFailure(failure, () => expect(checkoutStateSnapshot(ROOT)).toEqual(checkoutBefore));
            for (const dir of [outputRoot, auth.home, ...(collector === null ? [logDir] : [])]) {
                failure = captureFinalizationFailure(failure, () => rmSync(dir, {recursive: true, force: true}));
            }
            recordEval(collector, {
                name: "Codex Plan host publishes accepted semantic draft",
                suite: "Codex planning host",
                passed: failure === undefined,
                result: {
                    costUsd: 0,
                    duration: Date.now() - startedAt,
                    turnsUsed: stream.length > 0 ? 1 : 0,
                    usageReported: false,
                    exitReason: failure === undefined ? "success" : "assertion_failed",
                    model: model ?? "local-codex-cli",
                    toolCalls: completedItems(stream)
                        .filter(({type}) => type === "command_execution")
                        .map(() => ({tool: "command_execution"})),
                },
                transcriptDir: logDir,
                ...(failure === undefined ? {} : {
                    error: failure instanceof Error ? failure.message : String(failure),
                }),
            });
        }
        if (failure !== undefined) {
            throw failure;
        }
    }, 660_000);

});

afterAll(() => finalizeEvalCollector(collector));
