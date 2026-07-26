/**
 * @fileoverview 守卫的守卫:证明命令契约检查真的会咬人。
 *
 * 正面那份证明"真的 skill 全对得上";这份证明"写错了会红"。少了这份,
 * checkCommandContracts 里写反一个条件就会一路绿灯、什么都不挡。
 *
 * 做法:检查函数吃 (root, files),所以这里造临时样例文档喂给**真的**检查函数,
 * 不测包装层。每组前面有控制组,先证明样例本身是好的——否则某条红了分不清是
 * 我注入的缺陷还是样例写坏了。
 *
 * 有一类反面这里造不出来,是真空白不是漏写:"生产闭集变了、skill 散文没跟上"。
 * 要造它得改生产代码再跑,属于变异测试的范畴,不是单元反面用例。这条由
 * "闭集从生产 import"这个结构本身担着——测试侧没有副本,就不存在副本过期。
 */
import {describe, test, expect, beforeAll, afterAll} from "bun:test";
import {mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {
    extractInvocations,
    checkCommandContracts,
    discoverSkillDocs,
} from "./helpers/skill-command-checks.ts";

let root = "";
const REPO = join(import.meta.dir, "..");

/** 造一份样例文档,返回它的绝对路径。 */
function doc(name: string, body: string): string[] {
    const p = join(root, "skills", "sample", name);
    writeFileSync(p, body);
    return [p];
}

beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), "parax-cmd-neg-"));
    mkdirSync(join(root, "skills", "sample"), {recursive: true});
    // 检查要按 root/bin/<cmd>.ts 判命令存不存在。指向真 bin/ 即可,不必复制。
    symlinkSync(join(REPO, "bin"), join(root, "bin"));
});
afterAll(() => {
    rmSync(root, {recursive: true, force: true});
});

describe("契约检查会咬人", () => {
    test("控制组:全部写对的样例不报错", () => {
        const files = doc("ok.md", [
            "```bash",
            "bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-config.ts get codex_reviews",
            "bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-config.ts set explain_level terse",
            "bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-config.ts is-set explain_level",
            "bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-codex.ts run review high",
            "bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-review-log.ts read",
            "```",
        ].join("\n"));
        expect(checkCommandContracts(root, files)).toEqual([]);
    });

    test("子命令 CLI 不收 → 报出来", () => {
        const files = doc("badsub.md",
            "```bash\nbun ${CLAUDE_PLUGIN_ROOT}/bin/parax-config.ts reset explain_level\n```");
        const f = checkCommandContracts(root, files);
        expect(f.some((x) => x.includes("unknown subcommand") && x.includes("reset"))).toBe(true);
    });

    test("config 未知 key → 报出来(判据来自生产的 isKnownKey)", () => {
        const files = doc("badkey.md",
            "```bash\nbun ${CLAUDE_PLUGIN_ROOT}/bin/parax-config.ts get nonexistent_key\n```");
        const f = checkCommandContracts(root, files);
        expect(f.some((x) => x.includes('unknown key "nonexistent_key"'))).toBe(true);
    });

    test("config 非法 value → 报出来(判据来自生产的 validateSet)", () => {
        const files = doc("badval.md",
            "```bash\nbun ${CLAUDE_PLUGIN_ROOT}/bin/parax-config.ts set explain_level verbose\n```");
        const f = checkCommandContracts(root, files);
        expect(f.some((x) => x.includes("illegal value") && x.includes("verbose"))).toBe(true);
    });

    test("codex 推理档位不在生产闭集 → 报出来", () => {
        const files = doc("badeffort.md",
            "```bash\nbun ${CLAUDE_PLUGIN_ROOT}/bin/parax-codex.ts run review turbo\n```");
        const f = checkCommandContracts(root, files);
        expect(f.some((x) => x.includes("invalid reasoning effort") && x.includes("turbo"))).toBe(true);
    });

    test("调了不存在的命令 → 报出来", () => {
        const files = doc("ghost.md",
            "```bash\nbun ${CLAUDE_PLUGIN_ROOT}/bin/parax-nosuchthing.ts run\n```");
        const f = checkCommandContracts(root, files);
        expect(f.some((x) => x.includes("调了不存在的命令"))).toBe(true);
    });

    test("bash 块里裸调用必须带子命令的命令 → 报出来", () => {
        const files = doc("bare.md",
            "```bash\nbun ${CLAUDE_PLUGIN_ROOT}/bin/parax-config.ts\n```");
        const f = checkCommandContracts(root, files);
        expect(f.some((x) => x.includes("unknown subcommand"))).toBe(true);
    });
});

describe("刻意不报的几种情况(防守卫过度敏感)", () => {
    test("散文里裸提及命令名不算调用", () => {
        const files = doc("prose.md",
            "Every Codex call goes through `bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-codex.ts` — never invoke it directly.");
        expect(checkCommandContracts(root, files)).toEqual([]);
    });

    test("question-preference 裸调用合法(生产的 case \"\" 明确支持)", () => {
        const files = doc("qpbare.md",
            "```bash\nbun ${CLAUDE_PLUGIN_ROOT}/bin/parax-question-preference.ts\n```");
        expect(checkCommandContracts(root, files)).toEqual([]);
    });

    test("占位符参数不判(运行时才代入,静态无从判)", () => {
        const files = doc("ph.md", [
            "```bash",
            "bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-config.ts get ${SOME_KEY}",
            "bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-codex.ts resume <session_id>",
            "```",
        ].join("\n"));
        expect(checkCommandContracts(root, files)).toEqual([]);
    });

    test("行内代码后面接散文不会被当成参数", () => {
        // 这是实测踩过的坑:`… get codex_reviews`. If `disabled` → …
        // 闭合反引号之后是散文,不截断的话句号会粘进 key、后半句会被当成档位。
        const files = doc("inline.md",
            "**Master switch first.** `bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-config.ts get codex_reviews`. If `disabled` → skip.");
        expect(checkCommandContracts(root, files)).toEqual([]);
    });

    test("行尾重定向与逻辑或不会被当成参数", () => {
        const files = doc("redir.md",
            '```bash\nX=$(bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-config.ts get routing_declined 2>/dev/null || echo "false")\n```');
        expect(checkCommandContracts(root, files)).toEqual([]);
    });
});

describe("抽取本身", () => {
    test("同一行两处调用都抽得到", () => {
        const files = doc("two.md",
            "```bash\nbun bin/parax-config.ts get explain_level; bun bin/parax-config.ts list\n```");
        expect(extractInvocations(root, files).length).toBe(2);
    });

    test("赋值里的命令替换也抽得到", () => {
        const files = doc("substitution.md",
            "```bash\nVALUE=$(bun bin/parax-config.ts get explain_level)\n```");
        expect(extractInvocations(root, files).map((i) => i.args)).toEqual([["get", "explain_level"]]);
    });

    test("成对引号保留单个参数;续行明确不拼接", () => {
        const files = doc("quotes.md", [
            "```bash",
            "bun bin/parax-learning.ts search --query 'two words'",
            "bun bin/parax-learning.ts search --query \\",
            "  'next line'",
            "```",
        ].join("\n"));
        expect(extractInvocations(root, files).map((i) => i.args)).toEqual([
            ["search", "--query", "two words"],
            ["search", "--query"],
        ]);
    });

    test("bash 块内外都抽,但块内标记为 inBash", () => {
        const files = doc("fence.md", [
            "prose `bun bin/parax-config.ts list` here",
            "```bash",
            "bun bin/parax-config.ts list",
            "```",
        ].join("\n"));
        const inv = extractInvocations(root, files);
        expect(inv.map((i) => i.inBash)).toEqual([false, true]);
    });

    test("非 bash 围栏里的调用不算 inBash", () => {
        const files = doc("json.md", [
            "```json",
            "bun bin/parax-config.ts list",
            "```",
        ].join("\n"));
        expect(extractInvocations(root, files).map((i) => i.inBash)).toEqual([false]);
    });

    test("扫盘器只收 SKILL.md 与 sections/*.md", () => {
        const d = join(root, "skills", "sample");
        writeFileSync(join(d, "SKILL.md"), "x");
        writeFileSync(join(d, "SKILL.md.tmpl"), "x");
        mkdirSync(join(d, "sections"), {recursive: true});
        writeFileSync(join(d, "sections", "a.md"), "x");
        writeFileSync(join(d, "sections", "a.md.tmpl"), "x");
        const found = discoverSkillDocs(root).map((p) => p.replace(`${root}/`, ""));
        expect(found).toEqual(["skills/sample/SKILL.md", "skills/sample/sections/a.md"]);
    });
});
