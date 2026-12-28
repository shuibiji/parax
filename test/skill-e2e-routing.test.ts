/**
 * @fileoverview 验证自然语言路由会选择真实安装的 ParaX Skill
 */
import {describe, expect, test} from "bun:test";
import {spawnSync} from "node:child_process";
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

import {claudeRuntimePaths} from "../scripts/host-docs.ts";
import {evalsEnabled, evalsModel} from "./helpers/e2e-fixture.ts";
import {readGeneratedRoutingSection} from "./helpers/routing-section.ts";
import {runSkill, type SkillRunResult} from "./helpers/session-runner.ts";

// 仓库根目录
const REPO = join(import.meta.dir, "..");
// 免费门中的付费路由用例
const describeE2E = evalsEnabled("gate") ? describe : describe.skip;
// 周期门中的路由命中率用例
const describeE2EPeriodic = evalsEnabled("periodic") ? describe : describe.skip;
// 生产生成的路由说明
const ROUTING_SECTION = readGeneratedRoutingSection(REPO);
// 当前测试创建的项目目录
const roots: string[] = [];

/**
 * 安装与 Claude Setup 相同的本地插件结构
 * @param root 测试项目根目录
 */
function installSkills(root: string): void {
    const pluginRoot = join(root, ".claude", "skills", "parax");
    mkdirSync(join(pluginRoot, ".claude-plugin"), {recursive: true});
    writeFileSync(
        join(pluginRoot, ".claude-plugin", "plugin.json"),
        '{"name":"parax","version":"1.0.0"}\n',
    );
    for (const entry of readdirSync(join(REPO, "skills"), {withFileTypes: true})) {
        const source = join(REPO, "skills", entry.name, "SKILL.md");
        if (!entry.isDirectory() || !existsSync(source)) {
            continue;
        }
        const target = join(pluginRoot, "skills", entry.name, "SKILL.md");
        mkdirSync(join(pluginRoot, "skills", entry.name), {recursive: true});
        writeFileSync(
            target,
            claudeRuntimePaths(readFileSync(source, "utf8"), root),
        );
    }
}

/**
 * 创建包含生产路由说明和本地插件的 Git 项目
 * @returns 测试项目根目录
 */
function project(): string {
    const root = mkdtempSync(join(tmpdir(), "parax-e2e-routing-"));
    roots.push(root);
    mkdirSync(join(root, "src"), {recursive: true});
    writeFileSync(join(root, "src", "app.js"), "export const value = 1;\n");
    writeFileSync(join(root, "README.md"), "# routing fixture\n");
    writeFileSync(join(root, "CLAUDE.md"), `# Project\n\n${ROUTING_SECTION}\n`);
    installSkills(root);
    for (const args of [
        ["init", "-b", "main"],
        ["config", "user.email", "r@parax.test"],
        ["config", "user.name", "parax r"],
        ["add", "."],
        ["commit", "-m", "routing fixture"],
    ]) {
        spawnSync("git", args, {
            cwd: root,
            stdio: "pipe",
            timeout: 15_000,
        });
    }
    return root;
}

/**
 * 提取成功加载的 Skill 名称
 * @param result 技能运行结果
 * @returns 按调用顺序排列的 Skill 名称
 */
function skillPicks(result: SkillRunResult): string[] {
    return result.toolCalls
        .filter((call) => call.tool === "Skill" && call.resultStatus === "success")
        .map((call) => String(call.input["skill"] ?? call.input["name"] ?? ""))
        .filter((name) => name.length > 0);
}

/**
 * 使用真实代理执行一个路由请求
 * @param root 测试项目根目录
 * @param intent 用户意图
 * @param testName 用例名称
 * @returns 技能运行结果
 */
async function route(
    root: string,
    intent: string,
    testName: string,
): Promise<SkillRunResult> {
    const result = await runSkill({
        prompt: intent,
        workingDirectory: root,
        runtimeRoot: root,
        allowedTools: ["Read", "Glob", "Grep", "Skill"],
        availableTools: ["Read", "Glob", "Grep", "Skill"],
        disallowedTools: ["Bash", "Agent", "Write", "Edit", "AskUserQuestion"],
        pluginDirs: [join(root, ".claude", "skills", "parax")],
        /**
         * 在成功选择 Skill 后停止运行
         * @param _visible 可见输出
         * @param calls 工具调用记录
         * @returns 是否停止
         */
        stopWhen: (_visible, calls) => calls.some(
            (call) => call.tool === "Skill" && call.resultStatus === "success",
        ),
        maxTurns: 8,
        timeout: 180_000,
        model: evalsModel(),
        testName,
        // 日志位于项目目录外以保留失败证据
        logDir: `${root}-logs`,
        env: {PARAX_SESSION_KIND: "interactive"},
    });
    process.stderr.write(
        `\n  [eval:${testName}] "${intent}" -> ${JSON.stringify(skillPicks(result))} `
        + `turns=${result.turnsUsed} cost=$${result.costUsd.toFixed(3)}\n`,
    );
    return result;
}

describeE2E("natural-language Skill routing", () => {
    for (const [intent, expected, name] of [
        ["check my diff", "parax:review", "route-review"],
        ["plan this feature: add a rate limiter to the API", "parax:plan", "route-plan"],
        ["inspect this page and check the browser console logs", "parax:browse", "route-browse"],
        ["ship it", "parax:ship", "route-ship"],
        ["write test cases for the current plan", "parax:plan-case-review", "route-plan-case-review"],
    ] as const) {
        test(`"${intent}" routes to ${expected}`, async () => {
            const root = project();
            try {
                const result = await route(root, intent, name);
                expect(result.exitReason).toBe("stopped_early");
                const picks = skillPicks(result);
                expect(
                    picks,
                    `no Skill was selected; output=${result.output.slice(0, 300)}`,
                ).not.toEqual([]);
                expect(picks[0]).toBe(expected);
            } finally {
                rmSync(root, {recursive: true, force: true});
            }
        }, 240_000);
    }

    test("does not force an unrelated request into a ParaX Skill", async () => {
        const root = project();
        try {
            const result = await route(
                root,
                "how many lines are in src/app.js?",
                "route-none",
            );
            expect(result.exitReason).toBe("success");
            // 纯查询不应触发阶段 Skill
            expect(skillPicks(result).filter((pick) => pick.startsWith("parax")))
                .toEqual([]);
        } finally {
            rmSync(root, {recursive: true, force: true});
        }
    }, 240_000);
});

describeE2EPeriodic("routing hit rate", () => {
    for (const [intent, expected, name] of [
        ["search learnings about caching in this project", "parax:learn", "rate-learn"],
        ["write the code for the rate limiter now", "parax:implement", "rate-implement"],
    ] as const) {
        test(`${expected} is selected at least once in three attempts`, async () => {
            let hits = 0;
            for (let attempt = 1; attempt <= 3; attempt++) {
                const root = project();
                try {
                    const result = await route(root, intent, `${name}-${attempt}`);
                    const picks = skillPicks(result);
                    if (result.exitReason === "stopped_early") {
                        expect(picks.length).toBeGreaterThan(0);
                    } else {
                        expect(result.exitReason, result.output).toBe("success");
                    }
                    if (picks[0] === expected) {
                        hits++;
                    }
                } finally {
                    rmSync(root, {recursive: true, force: true});
                }
            }
            process.stderr.write(`\n  [hit-rate] ${expected} = ${hits}/3\n`);
            // 不稳定路由只有全部未命中才算回归
            expect(hits, `${expected} was not selected in any attempt`).toBeGreaterThan(0);
        }, 900_000);
    }
});
