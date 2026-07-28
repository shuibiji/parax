/**
 * @fileoverview 真实模板 × 宿主的渲染矩阵。
 *
 * 只断言"渲染不空、没有残留占位符"是不够的：那样把 Codex 的段落剥离清空、或者把路径
 * 改写去掉，矩阵照样全绿。所以这里额外钉两件事，判据都从生产配置推导：
 *   1. 被 host 声明抑制的 resolver，它的真实产出必须在 Claude 版里出现、在该宿主版里消失；
 *   2. 外宿主的完整链路（渲染 + 路径改写）之后，不许再留 ${CLAUDE_PLUGIN_ROOT}。
 */
import {describe, test, expect} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {getHostConfig} from "../hosts/index.ts";
import {renderTemplate} from "../scripts/gen-skill-docs.ts";
import {applyPathRewrites} from "../scripts/host-docs.ts";
import {RESOLVERS, type BuildContext} from "../scripts/resolvers/index.ts";

const ROOT = join(import.meta.dir, "..");
const templates = [...new Bun.Glob("skills/**/*.md.tmpl").scanSync({cwd: ROOT})].sort();
const source = (rel: string): string => readFileSync(join(ROOT, rel), "utf8");
const skillOf = (rel: string): string => rel.split("/")[1]!;

/** 该 token 出现在哪些模板里（含分段模板——被抑制的 resolver 的消费者全在分段里）。 */
function consumers(token: string): string[] {
    const re = new RegExp(`\\{\\{${token}\\}\\}`);
    return templates.filter((rel) => re.test(source(rel)));
}

/** 从生产 resolver 的真实产出取一句足够独特的锚。硬编码散文会随文案漂移。 */
function outputMarker(token: string, skill: string): string {
    const ctx: BuildContext = {
        skillName: skill,
        tier: 2,
        pluginRootVar: "${CLAUDE_PLUGIN_ROOT}",
        binDir: "${CLAUDE_PLUGIN_ROOT}/bin/",
        model: "claude",
        hostName: "claude",
    };
    const rendered = RESOLVERS[token]!(ctx);
    const line = rendered.split("\n").map((l) => l.trim())
        .find((l) => l.length > 30 && !l.startsWith("#") && !l.startsWith("|"));
    if (!line) { throw new Error(`no usable marker in ${token} output`); }
    return line;
}

describe("真实模板 × 宿主渲染矩阵", () => {
    test("矩阵不是空的，包含主文件和分段模板", () => {
        expect(templates.length).toBeGreaterThan(19);
        expect(templates.some((rel) => rel.includes("/sections/"))).toBe(true);
    });

    for (const hostName of ["claude", "codex"] as const) {
        test(`${hostName}:全部模板可渲染且无占位符残留`, () => {
            for (const rel of templates) {
                const rendered = renderTemplate(source(rel), skillOf(rel), getHostConfig(hostName));
                expect(rendered, `${hostName}:${rel} 渲染为空`).not.toBe("");
                expect(rendered, `${hostName}:${rel} 有占位符残留`).not.toMatch(/\{\{[A-Z_]+(?::[\w-]+)?\}\}/);
            }
        });
    }
});

describe("宿主抑制真的把段落剥掉了", () => {
    const codex = getHostConfig("codex");
    const suppressed = codex.suppressedResolvers ?? [];

    test("codex 声明了要抑制的 resolver，且每个都有真实消费者", () => {
        expect(suppressed.length).toBeGreaterThan(0);
        for (const token of suppressed) {
            expect(consumers(token).length, `${token} 没有任何模板消费者`).toBeGreaterThan(0);
        }
    });

    for (const token of suppressed) {
        test(`${token}:Claude 版有它的产出，codex 版没有`, () => {
            const files = consumers(token);
            const marker = outputMarker(token, skillOf(files[0]!));
            for (const rel of files) {
                const skill = skillOf(rel);
                const claude = renderTemplate(source(rel), skill, getHostConfig("claude"));
                const stripped = renderTemplate(source(rel), skill, codex);
                expect(claude, `${rel}: Claude 版缺少 ${token} 的产出`).toContain(marker);
                expect(stripped, `${rel}: codex 版仍留着 ${token} 的产出`).not.toContain(marker);
            }
        });
    }
});

describe("外宿主完整链路后不留 Claude 路径变量", () => {
    test("codex:渲染 + 路径改写之后，${CLAUDE_PLUGIN_ROOT} 全部消失且换成 PARAX_ROOT", () => {
        const codex = getHostConfig("codex");
        let rewritten = 0;
        for (const rel of templates) {
            const rendered = renderTemplate(source(rel), skillOf(rel), codex);
            const final = applyPathRewrites(rendered, codex);
            expect(final, `${rel} 改写后仍含 CLAUDE_PLUGIN_ROOT`).not.toContain("${CLAUDE_PLUGIN_ROOT}");
            if (rendered.includes("${CLAUDE_PLUGIN_ROOT}")) {
                rewritten++;
                expect(final, `${rel} 改写后没有 PARAX_ROOT`).toContain("PARAX_ROOT");
            }
        }
        // 防空过：必须真有一批模板走过改写，否则这条断言什么都没证明。
        expect(rewritten).toBeGreaterThan(10);
    });
});
