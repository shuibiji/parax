/**
 * @fileoverview 测试框架探测：`/review` 与 `/ship` 各有一份，结果喂给子代理生成测试桩。
 *
 * ## 这段在做什么
 *
 * `skills/review/SKILL.md` 与 `skills/ship/sections/pre-merge-review.md` 各有一段
 * bash，按配置文件在场与否推断项目用什么测试框架，`echo "TEST_FW: …"`。
 * 下游把它塞进子代理的提示词：
 * 「Stack context: {STACK}. Test framework: {TEST_FW}.」
 * 「in `test_stub` (use the detected test framework TEST_FW …)」
 *
 * 所以探测漏一种框架，代价不是少一行日志，是**子代理照着"未知"去写测试桩**。
 *
 * ## 两处必须逐字一致
 *
 * 同一段逻辑抄了两份。抄漏一个框架，`/review` 和 `/ship` 对同一个仓库会给出
 * 不同答案，而两边都不会报错。
 */
import {describe, expect, test} from "bun:test";
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const SOURCES = [
    "skills/review/SKILL.md",
    "skills/ship/sections/pre-merge-review.md",
] as const;

/** 从产物里现抽那段探测 bash。抽不到就抛 —— 不许静默跳过。 */
function detector(rel: string): string {
    const t = readFileSync(join(ROOT, rel), "utf8");
    const from = t.indexOf('TEST_FW=""');
    if (from < 0) { throw new Error(`${rel} 里抽不到 TEST_FW 探测 —— 它被删了或改写了`); }
    const echoAt = t.indexOf('echo "TEST_FW', from);
    if (echoAt < 0) { throw new Error(`${rel} 的探测没有 echo 出结果 —— 下游拿不到值`); }
    const end = t.indexOf("\n", echoAt);
    return t.slice(from, end);
}

/**
 * 在一个临时目录里跑探测，返回它 echo 的值。
 * `files` 里可以写 `"package.json:内容"` 指定文件内容，否则写入空行。
 */
function detectIn(files: string[]): string {
    const dir = mkdtempSync(join(tmpdir(), "parax-testfw-"));
    try {
        for (const f of files) {
            const at = f.indexOf(":");
            const [name, body] = at > 0 ? [f.slice(0, at), f.slice(at + 1)] : [f, "\n"];
            writeFileSync(join(dir, name), body);
        }
        const r = Bun.spawnSync(["bash", "-c", detector(SOURCES[0])], {
            cwd: dir, stdout: "pipe", stderr: "pipe",
        });
        const out = new TextDecoder().decode(r.stdout).trim();
        const m = /TEST_FW:\s*(.*)$/.exec(out);
        return m ? m[1]!.trim() : `<没有 TEST_FW 输出: ${out}>`;
    } finally {
        rmSync(dir, {recursive: true, force: true});
    }
}

describe("★ 测试框架探测", () => {
    test("★ 两处的探测逻辑逐字一致", () => {
        // 抄了两份。抄漏一个框架，/review 和 /ship 对同一个仓库给出不同答案，
        // 而两边都不会报错 —— 子代理按哪个走取决于它是被谁叫起来的。
        const [a, b] = SOURCES.map(detector);
        expect(b, `${SOURCES[0]} 与 ${SOURCES[1]} 的 TEST_FW 探测漂开了`).toBe(a!);
    });

    test("★ 认得出 bun —— 三条探测路径逐条验", () => {
        // 这一条是实测出来的缺陷：在 parax 仓库根目录跑那段探测，输出 `TEST_FW: unknown`，
        // 而 package.json 里写着 `bun test`。子代理于是拿着"框架未知"去生成测试桩。
        //
        // **三条路径都要单独验**。第一版只验了 `bun.lock` 一条，另两条即使写坏了
        // 也照样绿 —— 而真正承重的恰恰是 package.json 那条（评审时看的是脚本，
        // 不是包管理器）。
        expect(detectIn(["bun.lock"]), "有 bun.lock 却认不出 bun").toContain("bun");
        expect(detectIn(["bun.lockb"]), "有 bun.lockb 却认不出 bun").toContain("bun");
        expect(detectIn([`package.json:{"scripts":{"test":"bun test"}}`]),
            "package.json 里写着 bun test 却认不出").toContain("bun");
    });

    test("★ package.json 那条对真实的脚本写法都成立", () => {
        // 探测那行原本写的是 `[^\n]*`。grep 是逐行匹配的，而括号表达式里
        // `\n` 在 ERE 中读作**字母 n** —— 那句的本意是"排除换行"，写出来却是
        // "排除字母 n"。实测这几条都还能匹配（`*` 会回溯），但语义就是错的，
        // 已改成 `.*`。这一组把真实世界里的脚本形状钉住。
        for (const script of [
            "bun test",
            "bun run skill:check && bun test test/",   // 本仓库真实的写法
            "node --test && bun test",
            "vitest run && bun test",
            "npm ci && bun test",
        ]) {
            expect(detectIn([`package.json:{"scripts":{"test":${JSON.stringify(script)}}}`]),
                `脚本是 ${script} 却认不出 bun`).toContain("bun");
        }
    });

    test("★ 原有的五种框架仍然认得出", () => {
        // 加 bun 那一条不许把别的挤掉。
        for (const [file, want] of [
            ["jest.config.js", "jest"],
            ["vitest.config.ts", "vitest"],
            [".rspec", "rspec"],
            ["pytest.ini", "pytest"],
            ["go.mod", "go-test"],
        ] as const) {
            expect(detectIn([file]), `有 ${file} 却认不出 ${want}`).toContain(want);
        }
    });

    test("★ 什么都没有时报 unknown，不许瞎猜一个", () => {
        // 空目录必须是 unknown。若探测把某个框架当默认值，子代理会照着一个
        // 这个项目根本没有的框架去写测试桩。
        expect(detectIn([]), "空目录被认成了某种框架").toBe("unknown");
    });

    test("★ 探测结果真的被插进了子代理的提示词", () => {
        // 探测对了但没人用，等于没有。
        // **只查那句"要传给子代理"的指示不够** —— 那是说明文字，删掉真正的插值
        // （`Test framework: {TEST_FW}`）它照样绿。两样都要在。
        for (const rel of SOURCES) {
            const t = readFileSync(join(ROOT, rel), "utf8");
            expect(t, `${rel}: 少了"把 TEST_FW 传给子代理"那条指示`)
                .toMatch(/Pass STACK, TEST_FW[^\n]*into each subagent/);
            expect(t, `${rel}: 子代理的提示词里没有 TEST_FW 的插值 —— 指示还在，值没进去`)
                .toMatch(/Test framework: \{TEST_FW\}/);
            expect(t, `${rel}: 生成测试桩那一步不再提 TEST_FW —— 探测结果没被用在最要紧的地方`)
                .toMatch(/test_stub[\s\S]{0,120}TEST_FW/);
        }
    });
});
