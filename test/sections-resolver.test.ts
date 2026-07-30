/**
 * @fileoverview 分段机制的两个占位符:{{SECTION:id}} 与 {{SECTION_INDEX:skill}}。
 *
 * 同一份模板要出给不同宿主,这两个占位符因此是宿主感知的(gen-sections.ts:4-14):
 * claude 上出"STOP,先 Read 分段文件"的指针、分段文件另行渲染;其他宿主上把分段
 * 模板整段内联进主文件,保持单体。走错分支的后果不对称——claude 少了指针只是丢一段
 * 提示,其他宿主拿到指针就是**指向一个不存在的文件**,那一步的正文彻底没了。
 *
 * 三个硬失败(:43 / :51 / :59)是这机制的关键:分段登记表缺失、id 没登记、忘了写 id,
 * 都必须在**构建期**炸。静默出一段空内容的话,产物看起来是好的,只是少了一步。
 *
 * **这里证明不了什么**:分段文件的内容对不对、代理跑到那步真的会去读,单测看不出来。
 * 这里只证明指针指对了地方、内联真的把内容搬进来了、该炸的时候炸。
 */
import {describe, test, expect} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {genSection, genSectionIndex} from "../scripts/resolvers/gen-sections.ts";
import type {BuildContext} from "../scripts/resolvers/index.ts";

const ROOT = join(import.meta.dir, "..");

const ctx = (opts: {skill?: string; host?: string} = {}): BuildContext => ({
    skillName: opts.skill ?? "ship",
    tier: 2,
    pluginRootVar: "${CLAUDE_PLUGIN_ROOT}",
    binDir: "${CLAUDE_PLUGIN_ROOT}/bin/",
    hostName: opts.host,
});

/** 真实登记表里的一条,不造假数据。 */
const REAL = {skill: "ship", id: "tests", file: "tests.md", trigger: "running the test suites (Steps 4-5)"};

describe("claude 宿主:出指针,不内联", () => {
    test("指针含 STOP、触发时机、分段文件的完整路径", () => {
        const out = genSection(ctx(), REAL.id);
        expect(out).toContain("**STOP.**");
        expect(out).toContain(REAL.trigger);
        expect(out).toContain(`\${CLAUDE_PLUGIN_ROOT}/skills/${REAL.skill}/sections/${REAL.file}`);
    });

    test("指针明说不许凭记忆做", () => {
        // 少了这句,代理会拿主文件里的一行摘要当整段来做。
        expect(genSection(ctx(), REAL.id)).toContain("Do not work from memory");
    });

    test("hostName 没传时按 claude 处理", () => {
        // 直调 renderTemplate 的场景 hostName 是 undefined(见 BuildContext 的注释)。
        // 若默认落到"非 claude",claude 产物会变成内联,分段文件白渲染了。
        const noHost = genSection({...ctx(), hostName: undefined}, REAL.id);
        const claude = genSection(ctx({host: "claude"}), REAL.id);
        expect(noHost).toBe(claude);
    });

    test("指针里不含分段正文", () => {
        const out = genSection(ctx(), REAL.id);
        const body = readFileSync(join(ROOT, "skills", REAL.skill, "sections", `${REAL.file}.tmpl`), "utf8");
        const firstRealLine = body.split("\n").find((l) => l.trim().length > 20 && !l.startsWith("<!--"))!;
        expect(out).not.toContain(firstRealLine.trim());
    });
});

describe("非 claude 宿主:内联正文,不出指针", () => {
    test("把分段模板的内容搬进来了", () => {
        const out = genSection(ctx({host: "codex"}), REAL.id);
        const body = readFileSync(join(ROOT, "skills", REAL.skill, "sections", `${REAL.file}.tmpl`), "utf8");
        const firstRealLine = body.split("\n").find((l) => l.trim().length > 20 && !l.startsWith("<!--"))!;
        expect(out).toContain(firstRealLine.trim());
    });

    test("内联的内容里没有 STOP 指针", () => {
        // 两条路必须互斥:同时出现意味着既叫它去读文件、又把正文塞给它。
        const out = genSection(ctx({host: "codex"}), REAL.id);
        expect(out).not.toContain("**STOP.** Before");
    });

    test("内联结果不含分段文件路径", () => {
        // 非 claude 宿主没有 sections/ 目录,产物里出现那个路径就是死链。
        const out = genSection(ctx({host: "codex"}), REAL.id);
        expect(out).not.toContain(`sections/${REAL.file}\``);
    });
});

describe("三个硬失败都必须在构建期炸", () => {
    test("忘了写 id", () => {
        expect(() => genSection(ctx(), undefined)).toThrow(/requires a section id/);
    });

    test("id 没在登记表里", () => {
        expect(() => genSection(ctx(), "no-such-section")).toThrow(/no section "no-such-section"/);
    });

    test("技能没有登记表却用了 {{SECTION}}", () => {
        // review 不分段(实查 skills/*/sections/manifest.json 只有 4 个技能有)。
        expect(() => genSection(ctx({skill: "review"}), "tests")).toThrow(/manifest\.json is missing/);
    });
});

describe("SECTION_INDEX:claude 出索引表,其他宿主是空串", () => {
    test("非 claude 宿主返回空串", () => {
        // 全内联之后索引就是噪音,而且表里的路径在那些宿主上不存在。
        expect(genSectionIndex(ctx({host: "codex"}))).toBe("");
    });

    test("claude 索引表里每个登记的分段都有一行", () => {
        const manifest = JSON.parse(
            readFileSync(join(ROOT, "skills", REAL.skill, "sections", "manifest.json"), "utf8"),
        ) as {sections: {file: string; trigger: string}[]};
        const out = genSectionIndex(ctx());
        expect(manifest.sections.length).toBeGreaterThan(3);
        for (const s of manifest.sections) {
            expect(out, `索引表漏了 ${s.file}`).toContain(`sections/${s.file}`);
            expect(out, `${s.file} 缺触发时机`).toContain(s.trigger);
        }
    });

    test("索引表带表头,不是裸行", () => {
        const out = genSectionIndex(ctx());
        expect(out).toContain("## Section index");
        expect(out).toContain("| When | Read this section |");
        expect(out).toContain("do not work from memory");
    });

    test("可以按参数取别的技能的索引", () => {
        // {{SECTION_INDEX:skill}} 的冒号参数——用于一个技能内联另一个技能的索引。
        const out = genSectionIndex(ctx({skill: "ship"}), "plan");
        expect(out).toContain("sections/plan-writing.md");
    });
});
