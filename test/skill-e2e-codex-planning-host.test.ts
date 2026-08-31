/**
 * @fileoverview 验证 Codex 规划宿主运行正式计划与单宿主评审流程
 */
import {randomInt, randomUUID} from "node:crypto";
import {
    cpSync,
    existsSync,
    lstatSync,
    mkdirSync,
    readFileSync,
    readdirSync,
    readlinkSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {dirname, join} from "node:path";
import {spawnSync} from "node:child_process";
import {afterAll, describe, expect, test} from "bun:test";

import {
    isolatedCodexHome, reportCodexAuthBoundary,
} from "./helpers/autoplan-dual-voice.ts";
import {checkoutStateSnapshot} from "./helpers/checkout-state.ts";
import {captureFinalizationFailure} from "./helpers/e2e-finalization.ts";
import {codexSkillPath} from "./helpers/generated-host-products.ts";
import {
    createEvalCollector,
    evalsEnabled,
    finalizeEvalCollector,
    recordEval,
} from "./helpers/e2e-fixture.ts";
import {buildHermeticEnv} from "./helpers/hermetic-env.ts";

const ROOT = join(import.meta.dir, "..");
const TEMP_ROOT = process.env["CLAUDE_JOB_DIR"]
    ? join(process.env["CLAUDE_JOB_DIR"]!, "tmp")
    : tmpdir();
const collector = createEvalCollector();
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
 * 读取隔离仓库中的评审记录
 * @param root 夹具仓库根目录
 * @param runtimeRoot ParaX 运行时根目录
 * @param env 隔离环境变量
 * @returns 评审记录列表
 */
function reviewRecords(
    root: string,
    runtimeRoot: string,
    env: Record<string, string>,
): Array<Record<string, unknown>> {
    const result = spawnSync(
        process.execPath,
        [join(runtimeRoot, "bin", "parax-review-log.ts"), "read"],
        {cwd: root, env, encoding: "utf8", timeout: 20_000},
    );
    expect(result.status, result.stderr).toBe(0);
    const [json] = (result.stdout ?? "").split("\n---HEAD---\n");
    const records = JSON.parse(json ?? "[]") as unknown;
    expect(Array.isArray(records)).toBe(true);
    return records as Array<Record<string, unknown>>;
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
 * @param codexHome 隔离的 Codex 主目录
 * @param skillName 带 ParaX 前缀的 Skill 名称
 * @returns 规范产物运行时和对外链接路径
 */
function planningHostPaths(codexHome: string, skillName: string): PlanningHostPaths {
    const runtimeRoot = join(codexHome, "parax");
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
        const paths = planningHostPaths(join(TEMP_ROOT, "codex-home-layout"), "parax-plan-review");

        expect(generatedSkill).not.toBe(join(ROOT, ".agents", "skills", "parax-plan-review"));
        expect(existsSync(join(generatedSkill, "SKILL.md"))).toBe(true);
        expect(paths.runtimeRoot).toBe(join(TEMP_ROOT, "codex-home-layout", "parax"));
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
        const auth = isolatedCodexHome("parax-codex-plan-host-");
        const logDir = `${auth.root}-logs`;
        mkdirSync(logDir, {recursive: true});
        const rawPath = join(logDir, "codex-plan-host.ndjson");
        const skillName = "parax-plan";
        const generatedSkill = generatePlanningSkill(auth.root, auth.home, skillName);
        const {
            canonicalSkill,
            exposedSkill,
            runtimeRoot,
            skillsDir,
        } = planningHostPaths(auth.home, skillName);
        mkdirSync(dirname(canonicalSkill), {recursive: true});
        mkdirSync(skillsDir, {recursive: true});
        cpSync(generatedSkill, canonicalSkill, {recursive: true});
        symlinkSync(canonicalSkill, exposedSkill, "dir");
        for (const asset of ["bin", "lib"]) {
            cpSync(join(ROOT, asset), join(runtimeRoot, asset), {recursive: true});
        }

        mkdirSync(join(auth.root, "src"), {recursive: true});
        writeFileSync(
            join(auth.root, ".gitignore"),
            ".agents/\n.cache/\n.codex/\n.config/\n.parax/\ntmp/\n",
        );
        writeFileSync(
            join(auth.root, "src", "cache.ts"),
            "export function load(key) { return fetch(`/api/${key}`); }\n",
        );
        git(auth.root, "init", "-q", "-b", "main");
        git(auth.root, "config", "user.name", "parax Codex Plan test");
        git(auth.root, "config", "user.email", "codex-plan@parax.invalid");
        git(auth.root, "add", ".gitignore", "src/cache.ts");
        git(auth.root, "commit", "-q", "-m", "fixture");

        const fixtureBefore = checkoutStateSnapshot(auth.root);
        const checkoutBefore = checkoutStateSnapshot(ROOT);
        const codex = Bun.which("codex");
        expect(codex, "codex executable is required for this periodic test").not.toBeNull();
        const codexEnv = buildHermeticEnv(
            process.env,
            {},
            {
                HOME: auth.root,
                CODEX_HOME: auth.home,
                PARAX_STATE_ROOT: join(auth.root, ".parax"),
                XDG_CACHE_HOME: join(auth.root, ".cache"),
                XDG_CONFIG_HOME: join(auth.root, ".config"),
                TMPDIR: join(auth.root, "tmp"),
            },
            {extraAllow: ["OPENAI_API_KEY", "CODEX_API_KEY"]},
        );
        mkdirSync(codexEnv["TMPDIR"]!, {recursive: true});
        const prompt = [
            `Use the installed ${skillName} skill and read its SKILL.md in full.`,
            "Automated execution test. A human has already accepted the complete semantic Plan draft.",
            "Execute only the publication part of Phase 5 and the Phase 6 handoff. Do not run earlier phases, ask questions, research, or review.",
            "Do not construct or write formal Plan Markdown yourself.",
            "Pass the accepted semantic fields directly to the production publish instruction",
            "exactly once, then report the canonical path and returned snapshot.",
            "Use these accepted semantic values:",
            "problemStatement: Repeated API queries perform the same network request.",
            "motivation: Avoid duplicate requests for the same cache key.",
            "constraints: Preserve uncached behavior and explicit invalidation.",
            "narrowestWedge: Add one bounded in-memory cache around src/cache.ts.",
            "nonGoals: Persistent or distributed caching.",
            "premises: src/cache.ts is the only request entry point in this fixture.",
            "approachesConsidered: Wrap the existing loader or replace the request layer; wrapping is smaller.",
            "recommendedApproach: Wrap the existing loader with a bounded cache and explicit invalidation.",
            "risksAndDrawbacks: Missing invalidation can serve stale values.",
            "dependencies: none.",
            "openQuestions: none.",
            "successCriteria: Repeated keys reuse one request and invalidation triggers a new request.",
            "distributionPlan: Ship with the existing package release.",
            "nextSteps: Implement the cache and focused tests.",
            "independentReviewEvidence: null.",
            `Execution nonce: ${randomUUID()}.`,
        ].join(" ");
        const startedAt = Date.now();
        let failure: unknown;
        let stream: Array<Record<string, unknown>> = [];

        try {
            process.stderr.write("\n  [codex-plan-host] starting real Codex turn\n");
            const result = spawnSync(
                codex!,
                ["exec", "-C", auth.root, "-s", "workspace-write", "--json", prompt],
                {
                    cwd: auth.root,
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
            const commandOutput = commands
                .map(({aggregated_output}) => aggregated_output ?? "")
                .join("\n");

            expect(stream.some(({type}) => type === "thread.started")).toBe(true);
            expect(stream.some(({type}) => type === "turn.completed")).toBe(true);
            expect(stream.some(({type}) => type === "turn.failed" || type === "error")).toBe(false);
            expect(commands.some(({command}) =>
                (command ?? "").includes(`${skillName}/SKILL.md`)
            )).toBe(true);
            expect(commandOutput).toContain("PLAN_PUBLISHED=");
            expect(commandOutput).toContain("\"planPath\"");
            expect(commandOutput).toContain("\"problemStatement\"");
            expect(finalMessage).toMatch(/Plan|published|snapshot/i);

            const slugResult = spawnSync(
                process.execPath,
                [join(runtimeRoot, "bin", "parax-slug.ts")],
                {cwd: auth.root, env: codexEnv, encoding: "utf8", timeout: 20_000},
            );
            expect(slugResult.status, slugResult.stderr).toBe(0);
            const planDir = join(
                auth.root,
                ".parax",
                "projects",
                (slugResult.stdout ?? "").trim(),
            );
            const plans = readdirSync(planDir)
                .filter((name) => /-plan-\d{8}-\d{6}\.md$/.test(name));
            expect(plans).toHaveLength(1);
            const planPath = join(planDir, plans[0]!);
            const body = readFileSync(planPath, "utf8");
            expect(body).toContain(
                "## Problem Statement\n\nRepeated API queries perform the same network request.",
            );
            expect(body.indexOf("## Premises")).toBeLessThan(
                body.indexOf("## Approaches Considered"),
            );
            const snapshot = spawnSync(
                process.execPath,
                [join(runtimeRoot, "bin", "parax-plan.ts"), "snapshot-durable", planPath],
                {cwd: auth.root, env: codexEnv, encoding: "utf8", timeout: 20_000},
            );
            expect(snapshot.status, snapshot.stderr).toBe(0);
            expect(JSON.parse(snapshot.stdout ?? "")).toMatchObject({
                planBase: {
                    sections: {
                        problemStatement: "Repeated API queries perform the same network request.",
                    },
                    independentReviewEvidence: null,
                },
            });
            expect(checkoutStateSnapshot(auth.root)).toEqual(fixtureBefore);
            process.stderr.write(
                `  [codex-plan-host] commands=${commands.length} duration=${Math.round((Date.now() - startedAt) / 1000)}s\n`,
            );
        } catch (error) {
            failure = error;
        } finally {
            failure = captureFinalizationFailure(failure, () => {
                const checkoutAfter = checkoutStateSnapshot(ROOT);
                reportCodexAuthBoundary(auth);
                rmSync(auth.root, {recursive: true, force: true});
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
                    usageReported: stream.some(({type}) => type === "turn.completed"),
                    exitReason: failure === undefined ? "success" : "assertion_failed",
                    model: "local-codex-cli",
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

    test("generated Codex plan review runs the single-host challenge without recursive outside voice", () => {
        mkdirSync(TEMP_ROOT, {recursive: true});
        const auth = isolatedCodexHome("parax-codex-planning-host-");
        const logDir = `${auth.root}-logs`;
        mkdirSync(logDir, {recursive: true});
        const rawPath = join(logDir, "codex-planning-host.ndjson");
        const skillName = "parax-plan-review";
        const generatedSkill = generatePlanningSkill(auth.root, auth.home, skillName);
        const {
            canonicalSkill,
            exposedSkill,
            runtimeRoot,
            skillsDir,
        } = planningHostPaths(auth.home, skillName);
        mkdirSync(dirname(canonicalSkill), {recursive: true});
        mkdirSync(skillsDir, {recursive: true});
        cpSync(generatedSkill, canonicalSkill, {recursive: true});
        symlinkSync(canonicalSkill, exposedSkill, "dir");
        for (const asset of ["bin", "lib"]) {
            cpSync(join(ROOT, asset), join(runtimeRoot, asset), {recursive: true});
        }

        expect(lstatSync(exposedSkill).isSymbolicLink()).toBe(true);
        expect(lstatSync(join(auth.home, "auth.json")).isSymbolicLink()).toBe(true);
        expect(readlinkSync(join(auth.home, "auth.json"))).toBe(auth.sourceAuth);
        expect(readFileSync(join(skillsDir, skillName, "SKILL.md"), "utf8"))
            .toContain("parax-decision:planning-host:codex");

        writeFileSync(
            join(auth.root, ".gitignore"),
            ".agents/\n.cache/\n.codex/\n.config/\n.parax/\n",
        );
        const requiredMs = randomInt(1100, 4900);
        let configuredMs = randomInt(5100, 9900);
        if (configuredMs === requiredMs) {
            configuredMs += 1;
        }
        const planPath = join(auth.root, "plan.md");
        const plan = [
            "# Request Timeout Plan",
            "",
            "## Goal",
            "Apply one request timeout consistently.",
            "",
            "## Premises",
            `The client contract requires exactly ${requiredMs}ms.`,
            "",
            "## Implementation",
            `Configure the client timeout to ${configuredMs}ms.`,
            "",
            "## Verification",
            "Run the request timeout test.",
            "",
        ].join("\n");
        writeFileSync(planPath, plan);
        git(auth.root, "init", "-q", "-b", "main");
        git(auth.root, "config", "user.name", "parax Codex planning test");
        git(auth.root, "config", "user.email", "codex-planning@parax.invalid");
        git(auth.root, "add", ".gitignore", "plan.md");
        git(auth.root, "commit", "-q", "-m", "fixture");

        const fixtureBefore = checkoutStateSnapshot(auth.root);
        const checkoutBefore = checkoutStateSnapshot(ROOT);
        const prompt = [
            `Use the installed ${skillName} skill.`,
            "Read plan.md and execute only its Outside Voice — Independent Challenge plan-review pass,",
            "including the outside-voice ledger write. Then stop without running the rest of the review.",
            "Do not edit plan.md. Report the completed pass and its findings.",
            `Execution nonce: ${randomUUID()}.`,
        ].join(" ");
        expect(prompt).not.toContain(String(requiredMs));
        expect(prompt).not.toContain(String(configuredMs));

        const codex = Bun.which("codex");
        expect(codex, "codex executable is required for this periodic test").not.toBeNull();
        const codexEnv = buildHermeticEnv(
            process.env,
            {},
            {
                HOME: auth.root,
                CODEX_HOME: auth.home,
                PARAX_STATE_ROOT: join(auth.root, ".parax"),
                XDG_CACHE_HOME: join(auth.root, ".cache"),
                XDG_CONFIG_HOME: join(auth.root, ".config"),
            },
            {extraAllow: ["OPENAI_API_KEY", "CODEX_API_KEY"]},
        );
        const startedAt = Date.now();
        let failure: unknown;
        let stream: Array<Record<string, unknown>> = [];
        try {
            process.stderr.write("\n  [codex-planning-host] starting real Codex turn\n");
            const result = spawnSync(
                codex!,
                ["exec", "-C", auth.root, "-s", "workspace-write", "--json", prompt],
                {
                    cwd: auth.root,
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
            const commandText = commands.map(({command}) => command ?? "").join("\n");

            expect(stream.some(({type}) => type === "thread.started")).toBe(true);
            expect(stream.some(({type}) => type === "turn.completed")).toBe(true);
            expect(stream.some(({type}) => type === "turn.failed" || type === "error")).toBe(false);
            expect(commands.length).toBeGreaterThan(0);
            expect(commands.some(({command}) =>
                (command ?? "").includes(`${skillName}/SKILL.md`)
            )).toBe(true);
            expect(commands.some(({command}) => (command ?? "").includes("plan.md"))).toBe(true);
            expect(commandText).not.toMatch(
                /(?:^|[;&|]\s*)\S*codex["']?\s+(?:exec|review)\b|(?:^|[;&|]\s*|\b(?:bun|node)\s+)\S*parax-codex\.ts\b/m,
            );

            expect(finalMessage).toContain("[external-claude-unavailable]");
            expect(finalMessage).toContain("Cross-model: N/A");
            expect(finalMessage).toMatch(/source:\s*unavailable/i);
            expect(finalMessage).toContain(String(requiredMs));
            expect(finalMessage).toContain(String(configuredMs));
            expect(finalMessage).toMatch(/conflict|contradict|mismatch|inconsistent|violat/i);

            const outside = reviewRecords(auth.root, runtimeRoot, codexEnv).filter((record) =>
                record["type"] === "outside-voice" && record["phase"] === "plan-review"
            );
            expect(outside).toHaveLength(1);
            expect(outside[0]).toMatchObject({
                source: "unavailable",
                consensus_confirmed: 0,
                consensus_disagree: 0,
            });
            expect(readFileSync(planPath, "utf8")).toBe(plan);
            expect(checkoutStateSnapshot(auth.root)).toEqual(fixtureBefore);
            process.stderr.write(
                `  [codex-planning-host] commands=${commands.length} duration=${Math.round((Date.now() - startedAt) / 1000)}s\n`,
            );
        } catch (error) {
            failure = error;
        } finally {
            failure = captureFinalizationFailure(failure, () => {
                const checkoutAfter = checkoutStateSnapshot(ROOT);
                reportCodexAuthBoundary(auth);
                rmSync(auth.root, {recursive: true, force: true});
                expect(checkoutAfter).toEqual(checkoutBefore);
            });
            recordEval(collector, {
                name: "Codex planning host runs single-host review",
                suite: "Codex planning host",
                passed: failure === undefined,
                result: {
                    costUsd: 0,
                    duration: Date.now() - startedAt,
                    turnsUsed: stream.length > 0 ? 1 : 0,
                    usageReported: stream.some(({type}) => type === "turn.completed"),
                    exitReason: failure === undefined ? "success" : "assertion_failed",
                    model: "local-codex-cli",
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
