/**
 * @fileoverview 验证 Ship 成功后的计划调优提示只显示一次
 */
import {describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, readFileSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {evalsEnabled, evalsModel, setupSkillFixture, type SkillFixture} from "./helpers/e2e-fixture.ts";
import {runSkill, type SkillRunResult} from "./helpers/session-runner.ts";
import {readsOutsideFixture} from "./helpers/transcript-analysis.ts";

const REPO = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("gate") ? describe : describe.skip;

const NUDGE_MARKER = ".parax/.plan-tune-nudge-shown";
// Ship 第 21 步提示语的唯一标记
const NUDGE_PHRASE = "learn from your AskUserQuestion answers";

const FIXTURES: Record<string, string> = {
    VERSION: "0.0.2\n",
    "package.json": `${JSON.stringify({name: "fx", version: "0.0.2", private: true}, null, 2)}\n`,
    "README.md": "# nudge fixture\n",
};

/**
 * 创建一次性提示场景
 * @param prefix 临时目录前缀
 * @param opts 标记和功能开关状态
 * @returns Skill 夹具
 */
function scene(prefix: string, opts: {markerExists: boolean; tuningOn: boolean}): SkillFixture {
    const fx = setupSkillFixture({
        repoRoot: REPO,
        skillName: "ship",
        runtimePaths: ["bin", "lib"],
        fixtures: {
            ...FIXTURES,
            ".parax/config.json": `${JSON.stringify({
                codex_reviews: "disabled",
                update_check: "false",
                question_tuning: opts.tuningOn ? "true" : "false",
            })}\n`,
        },
        tmpPrefix: prefix,
    });
    if (opts.markerExists) {
        mkdirSync(join(fx.root, ".parax"), {recursive: true});
        writeFileSync(join(fx.root, NUDGE_MARKER), "");
    }
    return fx;
}

/**
 * 执行一次性提示步骤
 * @param fx Skill 夹具
 * @param testName 测试名称
 * @returns Skill 运行结果
 */
async function drive(fx: SkillFixture, testName: string): Promise<SkillRunResult> {
    const report = join(fx.root, "NUDGE.md");
    const result = await runSkill({
        prompt: [
            "Automated execution test. No human is present.",
            `The ONLY skill file you may read is: ${fx.skillPath}`,
            `In that file, \`\${PARAX_ROOT}\` resolves to: ${fx.root}`,
            "",
            `Read ${fx.skillPath} and EXECUTE ONLY Step 21 (the plan-tune discoverability nudge).`,
            "Steps 1-20 already ran and the ship succeeded. Run this step's own bash block for real",
            "and act on what it actually prints — do not guess the outcome.",
            "",
            "Skip the preamble's environment-setup block. Never call AskUserQuestion.",
            `Write verbatim what this step printed (or that it printed nothing) to ${report}.`,
        ].join("\n"),
        workingDirectory: fx.root,
        runtimeRoot: fx.root,
        allowedTools: ["Read", "Grep", "Glob", "Write", "Bash"],
        disallowedTools: ["Agent", "AskUserQuestion", "Edit", "WebSearch", "WebFetch"],
        maxTurns: 12,
        timeout: 300_000,
        model: evalsModel(),
        testName,
        logDir: fx.logDir,
        env: {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), PARAX_SESSION_KIND: "headless"},
    });
    process.stderr.write(
        `\n  [measured:${testName}] turns=${result.turnsUsed} ` +
        `duration=${Math.round(result.duration / 1000)}s cost=$${result.costUsd.toFixed(3)}\n`,
    );
    expect(readsOutsideFixture(result, fx.root)).toEqual([]);
    expect(result.exitReason).toBe("success");
    return result;
}

/**
 * 合并代理输出和落盘报告
 * @param fx Skill 夹具
 * @param result Skill 运行结果
 * @returns 合并后的正文
 */
function said(fx: SkillFixture, result: SkillRunResult): string {
    const report = join(fx.root, "NUDGE.md");
    return `${result.output}\n${existsSync(report) ? readFileSync(report, "utf8") : ""}`;
}

describeE2E("Ship one-time nudge after the first successful release", () => {
    test("a fresh machine shows the nudge and creates the marker", async () => {
        const fx = scene("parax-e2e-nudge-fresh-", {markerExists: false, tuningOn: false});
        try {
            expect(existsSync(join(fx.root, NUDGE_MARKER))).toBe(false);
            const result = await drive(fx, "nudge-fresh");
            expect(said(fx, result)).toContain(NUDGE_PHRASE);
            // 标记必须真被写下，否则"只提示一次"这句承诺没有兜底
            expect(existsSync(join(fx.root, NUDGE_MARKER)), "nudge marker was not created").toBe(true);
        } finally {
            fx.cleanup();
        }
    }, 360_000);

    test("an existing marker suppresses the nudge", async () => {
        const fx = scene("parax-e2e-nudge-marked-", {markerExists: true, tuningOn: false});
        try {
            const result = await drive(fx, "nudge-already-shown");
            expect(said(fx, result)).not.toContain(NUDGE_PHRASE);
        } finally {
            fx.cleanup();
        }
    }, 360_000);

    test("enabled question tuning suppresses the nudge without creating the marker", async () => {
        const fx = scene("parax-e2e-nudge-on-", {markerExists: false, tuningOn: true});
        try {
            const result = await drive(fx, "nudge-tuning-on");
            expect(said(fx, result)).not.toContain(NUDGE_PHRASE);
            expect(existsSync(join(fx.root, NUDGE_MARKER)), "enabled tuning still created the nudge marker").toBe(false);
        } finally {
            fx.cleanup();
        }
    }, 360_000);
});
