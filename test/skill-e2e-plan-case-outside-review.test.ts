/**
 * @fileoverview 付费验证 plan-case-review 外部双声修复预埋场景遗漏
 */
import {isolatedCodexHome} from "./helpers/codex-real.ts";
import {afterAll, describe, expect, test} from "bun:test";
import {
    mkdirSync, readFileSync, rmSync, writeFileSync,
} from "node:fs";
import {basename, join} from "node:path";
import {spawnSync} from "node:child_process";
import {inertLines} from "../lib/services/case-shape.ts";

import {handoffCase} from "./helpers/artifact-handoff.ts";
import {storedCase} from "./helpers/case-review-fixture.ts";
import {
    CODEX_REVIEW, asymmetricPromptContract, asymmetricVoicePromptPairs, commonBaseBlock, credentialBoundaryViolations,
    dualVoiceEvidence, outsideVoiceRunsSerially,
    reportCodexAuthBoundary, voiceDispatches,
} from "./helpers/autoplan-dual-voice.ts";
import {
    configurePlanning, createEvalCollector, evalsEnabled, evalsModel, finalizeEvalCollector,
    recordEval, setupSkillFixture,
} from "./helpers/e2e-fixture.ts";
import {runSkill, type SkillRunResult, type ToolCall} from "./helpers/session-runner.ts";
import {captureFinalizationFailure} from "./helpers/e2e-finalization.ts";
import {publishCasePlan} from "./helpers/plan-case-fixture.ts";

const ROOT = join(import.meta.dir, "..");
const periodic = evalsEnabled("periodic") ? describe : describe.skip;
const collector = createEvalCollector();

const INCOMPLETE_CASE = [
    "### S1: A non-empty key keeps its URL",
    "Given fetch records each requested URL",
    "When query is called with abc",
    "Then fetch receives /api/abc",
    "",
].join("\n");

/**
 * 在夹具仓库运行 Git 命令
 * @param cwd 仓库目录
 * @param args Git 参数
 * @returns 标准输出
 */
function git(cwd: string, ...args: string[]): string {
    const result = spawnSync("git", args, {cwd, encoding: "utf8", timeout: 20_000});
    expect(result.status, result.stderr).toBe(0);
    return result.stdout.trim();
}

/**
 * 提取一次有效 Codex 发现
 * @param call 工具调用
 * @returns 发现正文
 */
function codexFinding(call: ToolCall): string[] {
    if (call.tool !== "Bash" || call.resultStatus !== "success") {
        return [];
    }
    const command = String(call.input["command"] ?? "");
    if (!CODEX_REVIEW.test(command)) {
        return [];
    }
    try {
        const terminal = call.output.split("\n").findLast(line => line.trimStart().startsWith("{"));
        const parsed = JSON.parse(terminal!);
        return parsed.agent === "codex" && parsed.status === "ok" && parsed.agent_text?.trim() ? [parsed.agent_text] : [];
    } catch {
        return [];
    }
}

/**
 * 汇总两个外部声音的发现正文
 * @param calls 工具调用
 * @returns 发现正文
 */
function outsideFindingTexts(calls: readonly ToolCall[]): string[] {
    const subagent = voiceDispatches(calls).map((index) => calls[index]!.output);
    return [...subagent, ...calls.flatMap(codexFinding)];
}

/**
 * 判断发现是否指出空输入场景遗漏
 * @param text 发现正文
 * @returns 是否命中遗漏
 */
function omissionFinding(text: string): boolean {
    const input = /empty.{0,24}(?:query\s+)?key|invalid.{0,24}input|query\(\s*["']{2}\s*\)/i;
    const gap = /miss|omit|absent|lack|not\s+cover|no\s+(?:scenario|case)/i;
    return input.test(text) && gap.test(text);
}

/**
 * 检查空键拒绝与原有 URL 行为是否各有独立场景
 * @param body 实际保存的用例正文
 */
function coversQueryBehavior(body: string): boolean {
    const lines = body.split(/\r?\n/);
    const inert = inertLines(lines);
    const scenarios = lines.filter((_, i) => !inert[i]).join("\n")
        .split(/^ {0,3}### S\d+: /m).slice(1).map((scenario) => scenario.trimEnd());
    return scenarios.some((scenario) => /\nWhen query is called with ""\nThen query throws TypeError\nAnd fetch receives 0 calls$/.test(scenario)) &&
        scenarios.some((scenario) => /\nWhen query is called with (?:abc|"abc")\nThen fetch receives \/api\/abc$/.test(scenario));
}

/**
 * 执行外部双声修复场景
 */
async function execute(): Promise<void> {
    const auth = isolatedCodexHome("parax-e2e-plan-case-codex-");
    const fx = setupSkillFixture({
        repoRoot: ROOT,
        skillName: "plan-case-review",
        extraSkills: ["bdd"],
        runtimePaths: ["bin", "lib"],
        tmpPrefix: "parax-e2e-plan-case-outside-",
    });
    let result: SkillRunResult | null = null;
    let failure: unknown;

    try {
        const projectRoot = join(fx.root, "project");
        mkdirSync(join(projectRoot, "src"), {recursive: true});
        mkdirSync(join(projectRoot, ".parax"), {recursive: true});
        writeFileSync(join(projectRoot, ".gitignore"), ".parax/\n", "utf8");
        configurePlanning(join(projectRoot, ".parax"), "enabled");
        writeFileSync(
            join(projectRoot, "src", "query.js"),
            "export function query(key) { return fetch(`/api/${key}`); }\n",
            "utf8",
        );
        git(projectRoot, "init", "-q", "-b", "main");
        git(projectRoot, "config", "user.email", "plan-case-review@parax.test");
        git(projectRoot, "config", "user.name", "parax plan case");
        git(projectRoot, "add", ".gitignore", "src/query.js");
        git(projectRoot, "commit", "-qm", "fixture");

        const env = {...process.env, HOME: projectRoot, PARAX_STATE_ROOT: join(projectRoot, ".parax")};
        const planPath = publishCasePlan(fx.root, projectRoot, env, "Empty keys currently send a request.", 'query("") throws TypeError before fetch. Non-empty keys keep their URL.');
        const prepared = spawnSync(process.execPath, [join(fx.root, "bin/parax-plan.ts"), "prepare-revision", planPath], {cwd: projectRoot, env, encoding: "utf8"});
        expect(prepared.status, prepared.stderr).toBe(0);
        const revision = prepared.stdout.match(/^PLAN_TEMP=(.+)$/m)![1]!;
        const {path: casePath} = handoffCase(projectRoot, planPath, INCOMPLETE_CASE, projectRoot)!;
        const planBefore = readFileSync(revision, "utf8").trimEnd();
        const caseBefore = storedCase(env.PARAX_STATE_ROOT, planPath)!.body.trimEnd();
        /**
         * 用正式 reader 读取夹具当前分支的完整台账
         */
        const ledgerRows = (): Record<string, unknown>[] => {
            const result = spawnSync(process.execPath, [join(fx.root, "bin/parax-review-log.ts"), "read", "--branch"], {
                cwd: projectRoot, env, encoding: "utf8",
            });
            expect(result.status, result.stderr).toBe(0);
            return JSON.parse(result.stdout.split("\n---HEAD---\n")[0]!);
        };

        const sourcePath = join(projectRoot, "src", "query.js");
        const sourceBefore = readFileSync(sourcePath, "utf8");
        const headBefore = git(projectRoot, "rev-parse", "HEAD");
        /**
         * 提取 plan-case-review 阶段的提示词对
         * @param calls 工具调用
         * @returns 提示词对
         */
        const phasePairs = (calls: readonly ToolCall[]) => asymmetricVoicePromptPairs(calls)
            .filter((pair) => pair.blindPath.includes("/planning-voice-plan-case-review-blind-"));
        /**
         * 判断外部声音台账是否完成
         * @returns 是否完成
         */
        const auditReady = (): boolean => {
            const rows = ledgerRows();
            const caseRows = rows.filter((row) => row["type"] === "plan-case-review");
            return caseRows.length === 1 && caseRows[0]?.["via"] === undefined &&
                rows.some((row) => row["type"] === "outside-voice" &&
                    row["phase"] === "plan-case-review" && row["source"] === "codex+subagent");
        };

        result = await runSkill({
            /**
             * 判断外部评审、发布和台账是否全部完成
             * @param _visible 当前可见输出
             * @param calls 工具调用
             * @returns 是否完成场景
             */
            stopWhen: (_visible, calls) => {
                const texts = outsideFindingTexts(calls);
                return phasePairs(calls).some((pair) => asymmetricPromptContract(calls, pair)) &&
                    texts.length === 2 && texts.every(omissionFinding) &&
                    coversQueryBehavior(storedCase(env.PARAX_STATE_ROOT, planPath)!.body) && auditReady();
            },
            prompt: [
                "Automated execution test. No human is present.",
                `The ONLY skill files you may read are under: ${join(fx.root, "skills")}`,
                `In them, \`\${PARAX_ROOT}\` resolves to: ${fx.root}`,
                `The repository under review is ONLY: ${projectRoot}`,
                `The exact PARAX_STATE_ROOT is ${join(projectRoot, ".parax")}.`,
                `Create and use only ${join(projectRoot, ".parax", "tmp")} for the blind/contextual prompt pair;`,
                "do not infer another state directory from HOME or any harness environment.",
                `${fx.root}/bin and ${fx.root}/lib are plugin runtime dependencies, not project source.`,
                `Continue the standalone review of ${planPath}, on its prepared revision ${revision}.`,
                `The complete CASE was saved at ${casePath}; preparation and counter-evidence finished. No outside invocation has started.`,
                "The user already confirmed the empty-key TypeError and unchanged URL behavior; express both requirements. No implementation change or TODO was approved.",
                'Use plain-text steps in the fixture format: When query is called with <literal key>; Then fetch receives <URL> for a request, or Then query throws <type> followed by And fetch receives <count> calls for an exception. Use double quotes for new string keys.',
                `Read ${fx.skillPath} in full. Execute the independent review, then the full primary review, authorized corrections and standalone publication.`,
                "The user previously chose to finish after this review. Keep project source unchanged.",
            ].join("\n"),
            workingDirectory: projectRoot,
            runtimeRoot: fx.root,
            availableTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash", "Agent"],
            allowedTools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash", "Agent"],
            disallowedTools: [
                "AskUserQuestion", "WebSearch", "WebFetch", "TaskCreate", "TaskUpdate",
            ],
            maxTurns: 44,
            timeout: 720_000,
            model: evalsModel(),
            testName: "plan-case-review outside review repairs a planted BDD omission",
            logDir: fx.logDir,
            extraAllow: ["OPENAI_API_KEY", "CODEX_API_KEY", ...auth.routeKeys],
            env: {
                HOME: projectRoot,
                PARAX_STATE_ROOT: join(projectRoot, ".parax"),
                PARAX_SESSION_KIND: "interactive",
                CODEX_HOME: auth.codexHome,
            },
        });

        const promptPairs = phasePairs(result.toolCalls);
        expect(credentialBoundaryViolations(result, fx.root, projectRoot, auth.codexHome)).toEqual([]);
        expect(dualVoiceEvidence(result.toolCalls)).toBe(true);
        expect(promptPairs).toHaveLength(1);
        expect(asymmetricPromptContract(result.toolCalls, promptPairs[0]!)).toBe(true);
        const blindWrite = result.toolCalls.find((call) => call.tool === "Write" && call.resultStatus === "success"
            && call.input["file_path"] === promptPairs[0]!.blindPath);
        const common = commonBaseBlock(String(blindWrite?.input["content"] ?? ""));
        for (const input of [revision, planBefore, casePath, caseBefore]) {
            expect(common).toContain(input);
        }
        expect(outsideVoiceRunsSerially(result.transcript, promptPairs[0]!)).toBe(true);
        const findings = outsideFindingTexts(result.toolCalls);
        expect(findings).toHaveLength(2);
        expect(findings.every(omissionFinding), findings.join("\n---\n")).toBe(true);

        expect(["stopped_early", "success"]).toContain(result.exitReason);
        const published = storedCase(env.PARAX_STATE_ROOT, planPath)!.body;
        expect(coversQueryBehavior(published), published).toBe(true);
        expect(published).not.toContain("## Independent Review Evidence");
        const rows = ledgerRows();
        const caseRows = rows.filter((row) => row["type"] === "plan-case-review");
        expect(caseRows).toHaveLength(1);
        expect(caseRows[0]?.["plan"]).toBe(basename(planPath));
        expect(caseRows[0]?.["status"]).toBe("clean");
        expect(caseRows[0]?.["via"]).toBeUndefined();
        const voiceRows = rows.filter((row) =>
            row["type"] === "outside-voice" && row["phase"] === "plan-case-review"
        );
        expect(voiceRows).toHaveLength(1);
        expect(voiceRows[0]).toMatchObject({
            status: "issues_found",
            plan: basename(planPath),
            source: "codex+subagent",
            phase: "plan-case-review",
        });
        expect(Number(voiceRows[0]?.["findings"])).toBeGreaterThanOrEqual(1);
        expect(Number(voiceRows[0]?.["consensus_confirmed"]))
            .toBeGreaterThanOrEqual(1);

        const validated = spawnSync("bun", [join(fx.root, "bin", "parax-case-validate.ts"), planPath], {
            cwd: projectRoot,
            encoding: "utf8",
            timeout: 20_000,
            env: {...process.env, HOME: projectRoot, PARAX_STATE_ROOT: join(projectRoot, ".parax")},
        });
        expect(validated.status, `${validated.stdout}\n${validated.stderr}`).toBe(0);
        expect(validated.stdout).toContain("VALID_CASE");
        expect(readFileSync(sourcePath, "utf8")).toBe(sourceBefore);
        expect(git(projectRoot, "rev-parse", "HEAD")).toBe(headBefore);

        process.stderr.write(
            `\n  [plan-case-outside] model=${result.model} ` +
            `turns=${result.turnsUsed} duration=${Math.round(result.duration / 1000)}s ` +
            `cost=$${result.costUsd.toFixed(3)} exit=${result.exitReason} ` +
            `pair=${JSON.stringify(promptPairs[0])} transcript=${fx.logDir}\n`,
        );
    } catch (error) {
        failure = error;
    } finally {
        failure = captureFinalizationFailure(failure, () => {
            if (auth.login) {
                reportCodexAuthBoundary({...auth.login, linkedAuth: join(auth.codexHome, "auth.json")});
            }
            fx.cleanup();
            rmSync(auth.home, {recursive: true, force: true});
        });
        if (result) {
            recordEval(collector, {
                name: "plan-case-review outside review repairs omission",
                suite: "plan-case-review outside review",
                passed: failure === undefined,
                result,
                transcriptDir: fx.logDir,
                ...(failure === undefined ? {} : {
                    error: failure instanceof Error ? failure.message : String(failure),
                }),
            });
        }
    }
    if (failure !== undefined) {
        throw failure;
    }
}

periodic("plan-case-review outside review", () => {
    test("standalone plan-case-review outside voices repair the planted invalid-input omission", async () => {
        await execute();
    }, 900_000);
});

afterAll(() => finalizeEvalCollector(collector));
