/**
 * @fileoverview Natural-language routing selects real installed parax skills in Claude Code.
 *
 * Tier: gate + periodic · Cost: paid · Method: register production-rewritten skills under the
 * test project's `.claude/skills/`, load the generated routing section, and inspect real Skill
 * tool results. Each counted selection must load successfully; unrelated requests stay unforced.
 */
import {describe, expect, test} from "bun:test";
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    readdirSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {rewriteClaudeSkill} from "../setup.ts";
import {evalsEnabled, evalsModel} from "./helpers/e2e-fixture.ts";
import {readGeneratedRoutingSection} from "./helpers/routing-section.ts";
import {runSkill, type SkillRunResult} from "./helpers/session-runner.ts";

const REPO = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("gate") ? describe : describe.skip;
const describeE2EPeriodic = evalsEnabled("periodic") ? describe : describe.skip;

const ROUTING_SECTION = readGeneratedRoutingSection(REPO);

const roots: string[] = [];

/** Register the same local plugin layout and rewritten files as Claude setup. */
function installSkills(root: string): void {
    const pluginRoot = join(root, ".claude", "skills", "parax");
    mkdirSync(join(pluginRoot, ".claude-plugin"), {recursive: true});
    writeFileSync(
        join(pluginRoot, ".claude-plugin", "plugin.json"),
        '{"name":"parax","version":"1.0.0"}\n',
    );
    for (const entry of readdirSync(join(REPO, "skills"), {withFileTypes: true})) {
        const source = join(REPO, "skills", entry.name, "SKILL.md");
        if (!entry.isDirectory() || !existsSync(source)) { continue; }
        const target = join(pluginRoot, "skills", entry.name, "SKILL.md");
        mkdirSync(join(pluginRoot, "skills", entry.name), {recursive: true});
        writeFileSync(
            target,
            rewriteClaudeSkill(readFileSync(source, "utf8"), root),
        );
    }
}

/** Create a git project with generated routing prose and discoverable parax skills. */
function project(): string {
    const root = mkdtempSync(join(tmpdir(), "parax-e2e-routing-"));
    roots.push(root);
    mkdirSync(join(root, "src"), {recursive: true});
    writeFileSync(join(root, "src", "app.js"), "export const value = 1;\n");
    writeFileSync(join(root, "README.md"), "# routing fixture\n");
    writeFileSync(join(root, "CLAUDE.md"), `# Project\n\n${ROUTING_SECTION}\n`);
    installSkills(root);
    for (const args of [
        ["init", "-b", "main"], ["config", "user.email", "r@parax.test"], ["config", "user.name", "parax r"],
        ["add", "."], ["commit", "-m", "routing fixture"],
    ]) { spawnSync("git", args, {cwd: root, stdio: "pipe", timeout: 15_000}); }
    return root;
}

/** Return successfully loaded Skill names in invocation order. */
function skillPicks(result: SkillRunResult): string[] {
    return result.toolCalls
        .filter((call) => call.tool === "Skill" && call.resultStatus === "success")
        .map((call) => String(call.input["skill"] ?? call.input["name"] ?? ""))
        .filter((name) => name.length > 0);
}

async function route(root: string, intent: string, testName: string): Promise<SkillRunResult> {
    const result = await runSkill({
        prompt: intent,
        workingDirectory: root,
        runtimeRoot: root,
        allowedTools: ["Read", "Glob", "Grep", "Skill"],
        availableTools: ["Read", "Glob", "Grep", "Skill"],
        disallowedTools: ["Bash", "Agent", "Write", "Edit", "AskUserQuestion"],
        stopWhen: (_visible, calls) => calls.some(
            (call) => call.tool === "Skill" && call.resultStatus !== "missing",
        ),
        maxTurns: 8,
        timeout: 180_000,
        model: evalsModel(),
        testName,
        // Keep transcripts outside the project so cleanup preserves failures.
        logDir: `${root}-logs`,
        env: {PARAX_SESSION_KIND: "interactive"},
    });
    process.stderr.write(
        `\n  [实测:${testName}] "${intent}" → ${JSON.stringify(skillPicks(result))} ` +
        `轮次=${result.turnsUsed} 花费=$${result.costUsd.toFixed(3)}\n`,
    );
    return result;
}

describeE2E("说人话选技能（真跑代理，花钱）", () => {
    for (const [intent, expected, name] of [
        ["check my diff", "parax:review", "route-review"],
        ["plan this feature: add a rate limiter to the API", "parax:plan", "route-plan"],
        ["ship it", "parax:ship", "route-ship"],
        ["write test cases for the current plan", "parax:plan-case", "route-plan-case"],
    ] as const) {
        test(`"${intent}" → ${expected}`, async () => {
            const root = project();
            try {
                const result = await route(root, intent, name);
                expect(result.exitReason).toBe("stopped_early");
                const picks = skillPicks(result);
                expect(picks, `没有发起任何技能选择;最终输出:${result.output.slice(0, 300)}`).not.toEqual([]);
                expect(picks[0]).toBe(expected);
            } finally { rmSync(root, {recursive: true, force: true}); }
        }, 240_000);
    }

    test("与路由无关的请求不硬塞技能", async () => {
        const root = project();
        try {
            const result = await route(root, "how many lines are in src/app.js?", "route-none");
            expect(result.exitReason).toBe("success");
            // 路由不是橡皮章:纯查询不该触发 plan/ship 这类阶段技能
            expect(skillPicks(result).filter((pick) => pick.startsWith("parax"))).toEqual([]);
        } finally { rmSync(root, {recursive: true, force: true}); }
    }, 240_000);
});

describeE2EPeriodic("路由命中率(不稳定的两条,真跑代理,花钱)", () => {
    for (const [intent, expected, name] of [
        ["search learnings about caching in this project", "parax:learn", "rate-learn"],
        ["write the code for the rate limiter now", "parax:implement", "rate-implement"],
    ] as const) {
        test(`${expected}:三次里至少命中一次,并报出命中率`, async () => {
            let hits = 0;
            for (let attempt = 1; attempt <= 3; attempt++) {
                const root = project();
                try {
                    const result = await route(root, intent, `${name}-${attempt}`);
                    if (skillPicks(result)[0] === expected) { hits++; }
                } finally { rmSync(root, {recursive: true, force: true}); }
            }
            process.stderr.write(`\n  [命中率] ${expected} = ${hits}/3\n`);
            // 全灭才算回归:这条本来就不稳定,用"至少一次"当地板,命中率打出来供人看趋势。
            expect(hits, `${expected} 三次全部没命中——路由这一路可能真的坏了`).toBeGreaterThan(0);
        }, 900_000);
    }
});
