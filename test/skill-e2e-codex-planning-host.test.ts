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
import {codexSkillPath} from "./helpers/generated-host-products.ts";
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
const gate = evalsEnabled("gate") ? describe : describe.skip;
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
 * @param root 隔离仓库和用户主目录
 * @param codexHome 隔离 Codex 配置目录
 * @param skillName 带 ParaX 前缀的 Skill 名称
 * @returns 与隔离运行时路径一致的生成目录
 */
function generatePlanningSkill(root: string, codexHome: string, skillName: string): string {
    const outputRoot = join(root, "generated-skills");
    const generated = spawnSync(
        process.execPath,
        [join(ROOT, "scripts", "gen-skill-docs.ts")],
        {
            cwd: ROOT,
            encoding: "utf8",
            timeout: 120_000,
            env: {
                ...process.env,
                HOME: root,
                CODEX_HOME: codexHome,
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

gate("Codex planning host fixture", () => {
    test("uses transient generation and the current canonical runtime layout", () => {
        const generatedSkill = dirname(codexSkillPath("plan-review"));
        const paths = planningHostPaths(TEMP_ROOT, join(TEMP_ROOT, "codex-home-layout"), "parax-plan-review");

        expect(generatedSkill).not.toBe(join(ROOT, ".agents", "skills", "parax-plan-review"));
        expect(existsSync(join(generatedSkill, "SKILL.md"))).toBe(true);
        expect(paths.runtimeRoot).toBe(join(TEMP_ROOT, ".parax", "runtimes", "codex"));
        expect(paths.canonicalSkill).toBe(join(
            paths.runtimeRoot,
            "codex-skills",
            "parax-plan-review",
        ));
        expect(paths.exposedSkill).toBe(join(paths.skillsDir, "parax-plan-review"));
    });
});

periodic("generated Codex planning host", () => {
    test("generated Codex plan publishes an accepted semantic draft through TypeScript", () => {
        mkdirSync(TEMP_ROOT, {recursive: true});
        const model = evalsModel();
        const auth = isolatedCodexHome("parax-codex-plan-host-", model, TEMP_ROOT);
        const logDir = `${auth.home}-logs`;
        mkdirSync(logDir, {recursive: true});
        const rawPath = join(logDir, "codex-plan-host.ndjson");
        const skillName = "parax-plan";
        const generatedSkill = generatePlanningSkill(auth.home, auth.codexHome, skillName);
        const {
            canonicalSkill,
            exposedSkill,
            runtimeRoot,
            skillsDir,
        } = planningHostPaths(auth.home, auth.codexHome, skillName);
        mkdirSync(dirname(canonicalSkill), {recursive: true});
        mkdirSync(skillsDir, {recursive: true});
        cpSync(generatedSkill, canonicalSkill, {recursive: true});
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
        const checkoutBefore = checkoutStateSnapshot(ROOT);
        const codex = Bun.which("codex");
        expect(codex, "codex executable is required for this periodic test").not.toBeNull();
        const codexEnv = buildHermeticEnv(
            process.env,
            {},
            {
                HOME: auth.home,
                CODEX_HOME: auth.codexHome,
                PARAX_ROOT: runtimeRoot,
                PARAX_STATE_ROOT: join(auth.home, ".parax"),
                XDG_CACHE_HOME: join(auth.home, ".cache"),
                XDG_CONFIG_HOME: join(auth.home, ".config"),
                TMPDIR: join(auth.home, "tmp"),
            },
            {extraAllow: ["OPENAI_API_KEY", "CODEX_API_KEY", ...auth.routeKeys]},
        );
        mkdirSync(codexEnv["TMPDIR"]!, {recursive: true});
        const prompt = [
            `Use the installed ${skillName} skill and read its SKILL.md in full.`,
            `For this isolated fixture, the Skill's runtime root resolves to ${runtimeRoot}. Use that exact absolute runtime root for every ParaX command.`,
            "Automated execution test. A human has already accepted the complete semantic Plan draft.",
            "Execute only the publication part of Phase 5 and the Phase 6 handoff. Do not run earlier phases, ask questions, research, or review.",
            "Do not construct or write formal Plan Markdown yourself.",
            "Pass the accepted semantic fields directly to the production publish instruction",
            "exactly once, then report the canonical path and returned snapshot.",
            "Use these accepted semantic values:",
            "title: Add bounded in-memory request cache.",
            "problemStatement: Repeated API queries perform the same network request.",
            "motivation: Avoid duplicate requests for the same cache key.",
            "constraints: Preserve uncached behavior and explicit invalidation.",
            "narrowestWedge: Add one bounded in-memory cache around src/cache.ts.",
            "nonGoals: Persistent or distributed caching.",
            "premises: src/cache.ts is the only request entry point in this fixture.",
            "approachesConsidered: Wrap the existing loader or replace the request layer; wrapping is smaller.",
            "recommendedApproach: Wrap the existing loader with a bounded cache and explicit invalidation.",
            "risksAndDrawbacks: Missing invalidation can serve stale values.",
            "dependencies: null.",
            "openQuestions: null.",
            "successCriteria: Repeated keys reuse one request and invalidation triggers a new request.",
            "distributionPlan: Ship with the existing package release.",
            "nextSteps: Implement the cache and focused tests.",
            "independentReviewEvidence: null.",
            "reviewerConcerns: null.",
        ].join(" ");
        const startedAt = Date.now();
        let failure: unknown;
        let stream: Array<Record<string, unknown>> = [];

        try {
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
            const messages = items
                .filter(({type}) => type === "agent_message")
                .map(({text}) => text ?? "");
            const finalMessage = messages.at(-1) ?? "";
            const publishCommands = commands.filter(({command}) =>
                (command ?? "").includes("parax-plan.ts")
                && /\bpublish\b/.test(command ?? ""),
            );

            expect(stream.some(({type}) => type === "thread.started")).toBe(true);
            expect(stream.some(({type}) => type === "turn.completed")).toBe(true);
            expect(stream.some(({type}) => type === "turn.failed" || type === "error")).toBe(false);
            expect(commands.some(({command}) =>
                (command ?? "").includes(`${skillName}/SKILL.md`)
            )).toBe(true);
            expect(publishCommands).toHaveLength(1);
            expect(publishCommands[0]!.exit_code).toBe(0);
            const publishOutput = publishCommands[0]!.aggregated_output ?? "";
            expect(publishOutput).toContain("PLAN_PUBLISHED=");
            expect(publishOutput).toContain("PLAN_SNAPSHOT=");

            const plans = publishedPlans(auth.home);
            expect(plans).toHaveLength(1);
            const planPath = plans[0]!;
            const body = readStoredPlan(codexEnv.PARAX_STATE_ROOT!, planPath).body;
            expect(body).toContain(
                "## Problem Statement\n\nRepeated API queries perform the same network request.",
            );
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
            const returned = finalMessage.match(/\{[\s\S]*\}/)?.[0];
            expect(returned, "final handoff is missing the snapshot").toBeDefined();
            const handoff = JSON.parse(returned!);
            if ("PLAN_SNAPSHOT" in handoff) {
                expect(handoff.PLAN_FILE).toBe(planPath);
                expect(handoff.PLAN_SNAPSHOT).toEqual(snapshot);
            } else {
                expect(handoff).toEqual(snapshot);
            }
            expect(snapshot).toMatchObject({
                planPath,
                planBase: {
                    title: "Add bounded in-memory request cache.",
                    sections: {
                        problemStatement: "Repeated API queries perform the same network request.",
                        dependencies: null,
                        openQuestions: null,
                    },
                    independentReviewEvidence: null,
                    reviewerConcerns: null,
                },
            });
            expect(checkoutStateSnapshot(auth.home)).toEqual(fixtureBefore);
            process.stderr.write(
                `  [codex-plan-host] commands=${commands.length} duration=${Math.round((Date.now() - startedAt) / 1000)}s\n`,
            );
        } catch (error) {
            failure = error;
        } finally {
            failure = captureFinalizationFailure(failure, () => {
                const checkoutAfter = checkoutStateSnapshot(ROOT);
                const linkedAuth = join(auth.codexHome, "auth.json");
                if (auth.login) {
                    reportCodexAuthBoundary({linkedAuth, ...auth.login});
                } else {
                    expect(existsSync(linkedAuth)).toBe(false);
                }
                rmSync(auth.home, {recursive: true, force: true});
                expect(checkoutAfter).toEqual(checkoutBefore);
            });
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
