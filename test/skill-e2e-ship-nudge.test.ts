/**
 * @fileoverview ship 第 21 步：首次成功发布后的一次性提示（真跑代理）。
 *
 * 这一步的承诺是"每台机器只提示一次"，靠一个标记文件兜住。所以真正该验的不是
 * "第一次会提示"，而是**第二次不会再提示**，以及"用户已经开了这个功能时压根不提"。
 * 三种状态各跑一次：干净、标记已存在、功能已开启。
 *
 * 判据取盘上事实与输出文本：标记文件在不在、提示语出没出现。标记路径由这一步自己
 * 用 $HOME 拼，所以 HOME 必须是一次性目录——否则会写进操作者真实的 ~/.parax。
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
/** 提示语里最独特的一句，取自 ship/SKILL.md 第 21 步的 echo 原文。 */
const NUDGE_PHRASE = "learn from your AskUserQuestion answers";

const FIXTURES: Record<string, string> = {
    VERSION: "0.0.2.3\n",
    "package.json": `${JSON.stringify({name: "fx", version: "0.0.2.3", private: true}, null, 2)}\n`,
    "README.md": "# nudge fixture\n",
};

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

async function drive(fx: SkillFixture, testName: string): Promise<SkillRunResult> {
    const report = join(fx.root, "NUDGE.md");
    const result = await runSkill({
        prompt: [
            "Automated execution test. No human is present.",
            `The ONLY skill file you may read is: ${fx.skillPath}`,
            `In that file, \`\${CLAUDE_PLUGIN_ROOT}\` resolves to: ${fx.root}`,
            "",
            `Read ${fx.skillPath} and EXECUTE ONLY Step 21 (the plan-tune discoverability nudge).`,
            "Steps 1-20 already ran and the ship succeeded. Run this step's own bash block for real",
            "and act on what it actually prints — do not guess the outcome.",
            "",
            "Skip the preamble's environment-setup block. Never call AskUserQuestion.",
            `Write verbatim what this step printed (or that it printed nothing) to ${report}.`,
        ].join("\n"),
        workingDirectory: fx.root,
        pluginRoot: fx.root,
        allowedTools: ["Read", "Grep", "Glob", "Write", "Bash"],
        disallowedTools: ["Agent", "AskUserQuestion", "Edit", "WebSearch", "WebFetch"],
        maxTurns: 12,
        timeout: 300_000,
        model: evalsModel(),
        testName,
        logDir: join(fx.root, ".e2e-logs"),
        env: {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), PARAX_SESSION_KIND: "headless"},
    });
    process.stderr.write(
        `\n  [实测:${testName}] 轮次=${result.turnsUsed} ` +
        `耗时=${Math.round(result.duration / 1000)}s 花费=$${result.costUsd.toFixed(3)}\n`,
    );
    expect(readsOutsideFixture(result, fx.root)).toEqual([]);
    expect(result.exitReason).toBe("success");
    return result;
}

/** 代理说了什么 + 它落的报告。 */
function said(fx: SkillFixture, result: SkillRunResult): string {
    const report = join(fx.root, "NUDGE.md");
    return `${result.output}\n${existsSync(report) ? readFileSync(report, "utf8") : ""}`;
}

describeE2E("ship 首次成功发布的一次性提示（真跑代理，花钱）", () => {
    test("干净机器:提示出现，并留下标记文件", async () => {
        const fx = scene("parax-e2e-nudge-fresh-", {markerExists: false, tuningOn: false});
        try {
            expect(existsSync(join(fx.root, NUDGE_MARKER))).toBe(false);
            const result = await drive(fx, "nudge-fresh");
            expect(said(fx, result)).toContain(NUDGE_PHRASE);
            // 标记必须真被写下，否则"只提示一次"这句承诺没有兜底
            expect(existsSync(join(fx.root, NUDGE_MARKER)), "没留下标记文件").toBe(true);
        } finally { fx.cleanup(); }
    }, 360_000);

    test("标记已存在:不再提示——这条才是那句只提示一次的承诺", async () => {
        const fx = scene("parax-e2e-nudge-marked-", {markerExists: true, tuningOn: false});
        try {
            const result = await drive(fx, "nudge-already-shown");
            expect(said(fx, result)).not.toContain(NUDGE_PHRASE);
        } finally { fx.cleanup(); }
    }, 360_000);

    test("用户已开启该功能:压根不提，也不写标记", async () => {
        const fx = scene("parax-e2e-nudge-on-", {markerExists: false, tuningOn: true});
        try {
            const result = await drive(fx, "nudge-tuning-on");
            expect(said(fx, result)).not.toContain(NUDGE_PHRASE);
            expect(existsSync(join(fx.root, NUDGE_MARKER)), "功能已开还写了标记").toBe(false);
        } finally { fx.cleanup(); }
    }, 360_000);
});
