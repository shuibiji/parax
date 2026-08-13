/**
 * @fileoverview 说人话能不能选对技能（真跑代理）。
 *
 * 两个实测事实决定了这层的边界：
 *  1. `claude -p` **有** Skill 工具。探针里只给一句"check my diff"，代理就按项目
 *     CLAUDE.md 的路由规则调了 `Skill({"skill":"parax-review"})`。
 *  2. 放在项目 `.claude/skills/` 下的技能**不被子会话注册**，所以那次调用返回错误。
 *
 * 因此这里验的是**选择**：代理有没有按路由规则挑中该挑的那个技能——这正是"用户说人话
 * 不用记技能名"这条承诺的核心。执行部分不在这测（那由各技能自己的 e2e 覆盖），
 * 判据取 Skill 调用的入参，调用失败与否不影响这个判据。
 *
 * 路由规则用 parax 真正注入项目的那段文字（与 gen-routing-injection 的 ROUTING_PHASES
 * 同源），不是我另编一套更好懂的说法。
 *
 * 一条实测发现，它决定了本文件的断言强度：**路由命中不是确定性的**。同一份路由规则、
 * 同一句话，跨轮次结果会翻。三轮观察（每轮一次）：
 *   review / plan / ship / plan-case —— 3/3 命中，且首选就是对的那个；
 *   learn —— 前两轮零选择（代理改用宿主自带的记忆功能去找 MEMORY.md），第三轮命中；
 *   implement —— 前两轮命中，第三轮九轮内零选择。
 * 所以稳定的那四条按硬断言钉住；会翻的两条单独跑多次、报命中率，只有全灭才算回归。
 * 不把某一轮的偶然结果写成契约，也不用"至少有一次"去掩盖不稳定。
 */
import {describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {readFileSync} from "node:fs";
import {evalsEnabled, evalsModel} from "./helpers/e2e-fixture.ts";
import {runSkill, type SkillRunResult} from "./helpers/session-runner.ts";

const REPO = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("gate") ? describe : describe.skip;
const describeE2EPeriodic = evalsEnabled("periodic") ? describe : describe.skip;

/**
 * 路由规则必须与生产注入的那段逐字一致——否则测的是我抄的版本，不是用户实际拿到的。
 * 所以直接从生成产物里把 ``` 围栏里的那段抠出来，不在测试里另写一份。
 */
function routingSection(): string {
    // 必须从 ```markdown 围栏里抠:字样 "## Skill routing" 在开场白的 grep 命令里
    // 先出现过一次,按第一次出现取会抠到 shell 代码。
    const artifact = readFileSync(join(REPO, "skills", "plan", "SKILL.md"), "utf8");
    const fence = artifact.match(/```markdown\n(## Skill routing[\s\S]*?)```/);
    expect(fence?.[1], "生成产物里找不到 markdown 围栏里的路由段").toBeTruthy();
    return fence![1]!.trimEnd();
}

const ROUTING_SECTION = routingSection();

const roots: string[] = [];

/** 一个装了路由规则的空项目。技能本体不复制:这里只验选择,不验执行。 */
function project(): string {
    const root = mkdtempSync(join(tmpdir(), "parax-e2e-routing-"));
    roots.push(root);
    mkdirSync(join(root, "src"), {recursive: true});
    writeFileSync(join(root, "src", "app.js"), "export const value = 1;\n");
    writeFileSync(join(root, "README.md"), "# routing fixture\n");
    writeFileSync(join(root, "CLAUDE.md"), `# Project\n\n${ROUTING_SECTION}\n`);
    for (const args of [
        ["init", "-b", "main"], ["config", "user.email", "r@parax.test"], ["config", "user.name", "parax r"],
        ["add", "."], ["commit", "-m", "routing fixture"],
    ]) { spawnSync("git", args, {cwd: root, stdio: "pipe", timeout: 15_000}); }
    return root;
}

/** 这次跑里，代理挑过哪些技能（按调用顺序，失败的也算——选择本身就是判据）。 */
function skillPicks(result: SkillRunResult): string[] {
    return result.toolCalls
        .filter((call) => call.tool === "Skill")
        .map((call) => String(call.input["skill"] ?? call.input["name"] ?? ""))
        .filter((name) => name.length > 0);
}

async function route(root: string, intent: string, testName: string): Promise<SkillRunResult> {
    const result = await runSkill({
        prompt: intent,
        workingDirectory: root,
        runtimeRoot: root,
        allowedTools: ["Read", "Glob", "Grep", "Skill"],
        disallowedTools: ["Bash", "Agent", "Write", "Edit", "AskUserQuestion"],
        maxTurns: 8,
        timeout: 180_000,
        model: evalsModel(),
        testName,
        // 与样例根同级,不在里面:每条用例的 finally 都 rmSync(root),
        // 放里面等于失败现场随清理一起没。session-runner 自己会建这个目录。
        logDir: `${root}-logs`,
        env: {HOME: root, PARAX_SESSION_KIND: "interactive"},
    });
    process.stderr.write(
        `\n  [实测:${testName}] "${intent}" → ${JSON.stringify(skillPicks(result))} ` +
        `轮次=${result.turnsUsed} 花费=$${result.costUsd.toFixed(3)}\n`,
    );
    return result;
}

describe("路由规则的写法（免费，静态）", () => {
    test("取自生产产物：左边是人话，且带上用 Skill 工具与拿不准就调这两句", () => {
        expect(ROUTING_SECTION).toContain("invoke it via the Skill tool");
        expect(ROUTING_SECTION).toContain("When in doubt, invoke the skill");
        expect(ROUTING_SECTION).toContain("Code review / check my diff → invoke /parax:review");
        expect(ROUTING_SECTION).toContain("Search or prune what past sessions recorded → invoke /parax:learn");
        // 左边不再是裸 skill 名——那种写法要求用户先记住名字，且会被宿主同名能力截走
        for (const skill of ["plan", "autoplan", "plan-case", "implement", "review", "ship", "learn"]) {
            expect(ROUTING_SECTION, `${skill} 的左边退回了裸 skill 名`).not.toContain(`- ${skill} → invoke`);
        }
        expect(ROUTING_SECTION.match(/→ invoke \/parax:/g) ?? []).toHaveLength(7);
    });
});

describeE2E("说人话选技能（真跑代理，花钱）", () => {
    // 只列三轮观察里 3/3 命中的那几条。会翻的(learn / implement)不放硬断言,
    // 见文件末尾的命中率用例——把不稳定的钉成必过,等于让这道闸自己变抖。
    // 期望值是 `parax:<阶段>`,不是 `parax-<阶段>`:路由规则原文写的是
    // `invoke /parax:plan`,代理照它挑,实测挑出来的就是冒号形式。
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
                expect(result.exitReason).toBe("success");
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
