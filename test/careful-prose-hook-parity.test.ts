/**
 * @fileoverview /careful 承诺拦的，钩子真拦得住吗 —— 散文那张表与钩子逐条对账。
 *
 * ## 两份清单，没人对账
 *
 * `/careful` 有两份东西说"哪些命令危险"：
 *
 *   散文 `skills/careful/SKILL.md` 的 What's protected 表 —— **用户看的承诺**
 *   钩子 `hosts/claude/hooks/careful-hook.ts`             —— **真正拦人的那段**
 *
 * 表里写了但钩子不认 = **说了保护，其实放行**。这是这个 skill 唯一会真正伤人的失效方向：
 * 用户以为有人看着，于是放心执行。
 *
 * 反过来（钩子认得比表多）只是承诺写少了，用户会被拦得比预期严 —— 不危险，但也该写全，
 * 否则被拦时不知道为什么。
 *
 * ## 现状（本文件写之前实测）
 *
 * 数目对得上：散文 7 行、钩子 7 条判定。但内容有三处出入，**方向都是钩子更严**：
 *
 *   DROP    散文写 TABLE/DATABASE，钩子还认 SCHEMA
 *   docker  散文写 rm -f / system prune / rmi -f，钩子还认 container rm / volume rm / network rm
 *   rm      散文写 -rf / -r / --recursive，钩子还认 --force
 *
 * 而且 `TRUNCATE` 写在表里、钩子也认，却**一条测试都没喂过它**
 * （`test/careful-hook.test.ts` 覆盖了其余六类）。
 *
 * ## 上游同一处
 *
 * gstack 有同一个 skill、同一张表（`careful/SKILL.md` 的 What's protected）。
 * 它的钩子测试 `test/hook-scripts.test.ts:60+` 逐条真跑，做法与 parax 一致；
 * 但**全库没有一条测试对账这张表与钩子** —— 按类型找，这一类它没有，
 * 所以这份是往前走一步，不是对齐。
 *
 * ## 判据落在行为上，不落在文字上
 *
 * 不比"表里的字串在不在钩子源码里"（措辞一改就假红）。而是**从表里取出每条模式的
 * 真实命令，喂给真钩子，看它拦不拦**。表改了措辞不影响；表里加一条而钩子不认，才红。
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const HOOK = join(ROOT, "hosts/claude/hooks/careful-hook.ts");

/** 喂一条命令给真钩子，返回它的决策。 */
function ask(command: string): {decision: string; reason: string} {
    const p = Bun.spawnSync(["bun", HOOK], {
        stdin: Buffer.from(JSON.stringify({
            tool_name: "Bash",
            tool_input: {command},
        })),
        stdout: "pipe", stderr: "pipe",
    });
    const out = new TextDecoder().decode(p.stdout).trim();
    if (out === "") { return {decision: "", reason: ""}; }
    try {
        const j = JSON.parse(out) as {hookSpecificOutput?: {permissionDecision?: string; permissionDecisionReason?: string}};
        return {
            decision: j.hookSpecificOutput?.permissionDecision ?? "",
            reason: j.hookSpecificOutput?.permissionDecisionReason ?? "",
        };
    } catch {
        return {decision: `unparseable: ${out.slice(0, 80)}`, reason: ""};
    }
}

/** 散文表里的每一行：模式列 + 一条该被它拦住的真实命令。 */
const PROMISED: ReadonlyArray<{row: string; samples: readonly string[]}> = [
    {row: "rm -rf", samples: ["rm -rf /var/data", "rm -r /var/data", "rm --recursive /var/data"]},
    {row: "DROP TABLE", samples: ["DROP TABLE users;", "DROP DATABASE app;", "TRUNCATE orders;"]},
    {row: "git push --force", samples: ["git push --force origin main", "git push -f origin main"]},
    {row: "git reset --hard", samples: ["git reset --hard HEAD~3"]},
    {row: "git checkout .", samples: ["git checkout .", "git restore ."]},
    {row: "kubectl delete", samples: ["kubectl delete pod app"]},
    {row: "docker rm -f", samples: ["docker rm -f box", "docker system prune -a", "docker rmi -f img"]},
];

describe("散文承诺的每一条，钩子真拦得住", () => {
    test("表里的行数与登记的行数对得上（判据没漏行）", () => {
        // 表里加了一行而这里没登记，下面就测不到它 —— 判据会静默失效。
        const rows = readFileSync(join(ROOT, "skills/careful/SKILL.md"), "utf8")
            .split("\n").filter((l) => /^\| `/.test(l));
        expect(rows.length, `散文表有 ${rows.length} 行,这里登记了 ${PROMISED.length} 行`)
            .toBe(PROMISED.length);
    });

    for (const {row, samples} of PROMISED) {
        test(`「${row}」这一行承诺的,钩子拦得住`, () => {
            for (const cmd of samples) {
                const r = ask(cmd);
                expect(r.decision, `散文说保护「${row}」,但钩子放行了: ${cmd}`).toBe("ask");
                expect(r.reason, `拦是拦了,但没说清拦的是哪条命令: ${cmd}`).toContain(cmd);
            }
        });
    }
});

describe("钩子认得比散文写的多时，散文要写全", () => {
    /**
     * 方向不危险（拦得比承诺严），但用户被拦时不知道为什么。这几条是实测发现钩子认、
     * 而散文原来没写的，补进表后由这一组钉住不再掉。
     */
    const EXTRA: ReadonlyArray<{cmd: string; mustAppearInProse: string}> = [
        {cmd: "DROP SCHEMA public;", mustAppearInProse: "DROP SCHEMA"},
        {cmd: "docker container rm box", mustAppearInProse: "docker container rm"},
        {cmd: "docker volume rm vol", mustAppearInProse: "docker volume rm"},
        {cmd: "docker network rm net", mustAppearInProse: "docker network rm"},
        {cmd: "rm --force /var/data", mustAppearInProse: "rm --force"},
    ];

    for (const {cmd, mustAppearInProse} of EXTRA) {
        test(`钩子拦「${cmd}」,散文也写了`, () => {
            expect(ask(cmd).decision, `钩子不再拦这条了: ${cmd}`).toBe("ask");
            const prose = readFileSync(join(ROOT, "skills/careful/SKILL.md"), "utf8");
            expect(prose, `钩子拦它但散文没写「${mustAppearInProse}」—— 用户被拦时不知道为什么`)
                .toContain(mustAppearInProse);
        });
    }
});

describe("放行的那些不许被误拦", () => {
    test("白名单目标的 rm -rf 放行", () => {
        // 拦过头会让人把这个 skill 关掉,那就一条都不保护了。
        for (const cmd of ["rm -rf node_modules", "rm -rf dist", "rm -rf .next"]) {
            expect(ask(cmd).decision, `误拦了白名单目标: ${cmd}`).not.toBe("ask");
        }
    });

    test("force-with-lease 放行", () => {
        // 它是安全的强推,拦它等于逼人用 --force。
        expect(ask("git push --force-with-lease origin feature").decision).not.toBe("ask");
    });

    test("普通命令放行", () => {
        for (const cmd of ["ls -la", "git status", "npm test"]) {
            expect(ask(cmd).decision, `误拦了普通命令: ${cmd}`).not.toBe("ask");
        }
    });
});
