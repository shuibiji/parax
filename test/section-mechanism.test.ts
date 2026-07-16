/**
 * @fileoverview 分段机制契约:{{SECTION:id}}/{{SECTION_INDEX}} 的宿主感知行为。
 * 钉死的行为:claude 出 STOP-Read 指针 + manifest 驱动的索引表;非 claude 宿主
 * 内联分段模板内容(内层占位符被多趟解析继续展开)且索引为空;未知 id / 缺
 * manifest 构建期报错;带参正则不影响既有无参占位符。
 * 用临时技能目录测,不碰真实 skills(构建器按目录名找 sections/,故临时目录
 * 直接建在 skills/ 下,afterAll 删除)。
 */
import {describe, test, expect, beforeAll, afterAll} from "bun:test";
import {mkdirSync, writeFileSync, rmSync} from "node:fs";
import {join} from "node:path";
import {renderTemplate} from "../scripts/build-skills.ts";
import {getHostConfig} from "../scripts/host-config.ts";

const SKILLS_DIR = join(import.meta.dir, "..", "skills");
const SKILL = "zz-test-sections";
const DIR = join(SKILLS_DIR, SKILL);

const TMPL = `---
name: ${SKILL}
preamble-tier: 2
---
Intro prose.

{{SECTION_INDEX:${SKILL}}}

{{SECTION:alpha}}

Outro prose.
`;

beforeAll(() => {
    mkdirSync(join(DIR, "sections"), {recursive: true});
    writeFileSync(join(DIR, "SKILL.md.tmpl"), TMPL);
    writeFileSync(
        join(DIR, "sections", "manifest.json"),
        JSON.stringify({
            skill: SKILL,
            sections: [{id: "alpha", file: "alpha.md", title: "Alpha step", trigger: "doing the alpha step"}],
        }),
    );
    // 分段模板带一个内层占位符,验证内联后被多趟解析展开
    writeFileSync(join(DIR, "sections", "alpha.md.tmpl"), "## Alpha body\n\n{{TEST_FAILURE_TRIAGE}}\n");
});

afterAll(() => {
    rmSync(DIR, {recursive: true, force: true});
});

describe("SECTION 宿主感知", () => {
    test("claude:SECTION 出 STOP-Read 指针,指向插件内分段文件路径", () => {
        const out = renderTemplate(TMPL, SKILL, getHostConfig("claude"));
        expect(out).toContain("**STOP.** Before doing the alpha step, Read");
        expect(out).toContain(`/skills/${SKILL}/sections/alpha.md`);
        // 指针形态下不内联正文
        expect(out).not.toContain("## Alpha body");
    });

    test("claude:SECTION_INDEX 出 manifest 驱动的索引表", () => {
        const out = renderTemplate(TMPL, SKILL, getHostConfig("claude"));
        expect(out).toContain("## Section index");
        expect(out).toContain("| doing the alpha step | `sections/alpha.md` |");
    });

    test("codex:SECTION 内联分段内容,内层占位符被多趟解析展开", () => {
        const out = renderTemplate(TMPL, SKILL, getHostConfig("codex"));
        expect(out).toContain("## Alpha body");
        expect(out).not.toContain("**STOP.** Before doing the alpha step");
        // 内层 {{TEST_FAILURE_TRIAGE}} 已展开(不残留占位符;renderTemplate 残留即抛,这里显式钉)
        expect(out).not.toContain("{{TEST_FAILURE_TRIAGE}}");
    });

    test("codex:SECTION_INDEX 为空(全内联,索引是噪音)", () => {
        const out = renderTemplate(TMPL, SKILL, getHostConfig("codex"));
        expect(out).not.toContain("## Section index");
    });

    test("未知 section id 构建期报错", () => {
        const bad = TMPL.replace("{{SECTION:alpha}}", "{{SECTION:nope}}");
        expect(() => renderTemplate(bad, SKILL, getHostConfig("claude"))).toThrow(/no section "nope"/);
    });

    test("无 manifest 的技能用 SECTION 构建期报错", () => {
        expect(() => renderTemplate("---\npreamble-tier: 2\n---\n{{SECTION:x}}", "learn", getHostConfig("claude"))).toThrow(/missing/);
    });

    test("既有无参占位符不受带参正则影响", () => {
        const out = renderTemplate("---\npreamble-tier: 2\n---\n{{TEST_FAILURE_TRIAGE}}", SKILL, getHostConfig("claude"));
        expect(out.length).toBeGreaterThan(50);
        expect(out).not.toContain("{{");
    });
});
