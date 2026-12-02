/**
 * @fileoverview 验证全部 Skill 模板在各宿主上的渲染合同
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {getHostConfig} from "../hosts";
import {SKILL_PREAMBLE_TIERS, renderTemplate} from "../scripts/gen-skill-docs.ts";
import {applyPathRewrites} from "../scripts/host-docs.ts";
import {RESOLVERS, type BuildContext} from "../scripts/resolvers";

// 仓库根目录
const ROOT = join(import.meta.dir, "..");
// 全部 Skill 主模板和分段模板
const templates = [...new Bun.Glob("skills/**/*.md.tmpl").scanSync({cwd: ROOT})].sort();

/**
 * 读取模板正文
 * @param rel 仓库相对路径
 * @returns 模板正文
 */
const source = (rel: string): string => readFileSync(join(ROOT, rel), "utf8");

/**
 * 从模板路径提取 Skill 名称
 * @param rel 模板相对路径
 * @returns Skill 名称
 */
const skillOf = (rel: string): string => rel.split("/")[1]!;

/**
 * 查找指定占位符的模板消费者
 * @param token 占位符名称
 * @returns 消费模板路径
 */
function consumers(token: string): string[] {
    const pattern = new RegExp(`\\{\\{${token}\\}\\}`);
    return templates.filter((rel) => pattern.test(source(rel)));
}

/**
 * 从动态构建结果中提取稳定正文标记
 * @param token 占位符名称
 * @param skill Skill 名称
 * @returns 可用于宿主对比的正文标记
 */
function outputMarker(token: string, skill: string): string {
    const context: BuildContext = {
        skillName: skill,
        tier: 2,
        runtimeRootVar: "${PARAX_ROOT}",
        binDir: "${PARAX_ROOT}/bin/",
        model: "claude",
        hostName: "claude",
    };
    const rendered = RESOLVERS[token]!(context);
    const line = rendered.split("\n").map((value) => value.trim())
        .find((value) => value.length > 30 && !value.startsWith("#") && !value.startsWith("|"));
    if (!line) {
        throw new Error(`no usable marker in ${token} output`);
    }
    return line;
}

/**
 * 按正式构建规则读取模板所属 Skill 的前言层级
 * @param rel 模板相对路径
 * @returns 分段模板取所属主模板层级，主模板由 renderTemplate 自行读取
 */
function tierOf(rel: string): number | null | undefined {
    if (!rel.includes("/sections/")) {
        return undefined;
    }
    const skill = skillOf(rel) as keyof typeof SKILL_PREAMBLE_TIERS;
    return SKILL_PREAMBLE_TIERS[skill];
}

describe("template and host render matrix", () => {
    test("the matrix contains main and section templates", () => {
        expect(templates.length).toBeGreaterThan(19);
        expect(templates.some((rel) => rel.includes("/sections/"))).toBe(true);
    });

    for (const hostName of ["claude", "codex"] as const) {
        test(`${hostName} renders every template without unresolved placeholders`, () => {
            for (const rel of templates) {
                const rendered = renderTemplate(source(rel), skillOf(rel), getHostConfig(hostName), tierOf(rel));
                expect(rendered, `${hostName}:${rel} rendered an empty product`).not.toBe("");
                expect(rendered, `${hostName}:${rel} retained a placeholder`)
                    .not.toMatch(/\{\{[A-Z_]+(?::[\w-]+)?\}\}/);
            }
        });
    }
});

describe("host resolver suppression removes complete sections", () => {
    const codex = getHostConfig("codex");
    const suppressed = codex.suppressedResolvers ?? [];

    test("every suppressed resolver has a real template consumer", () => {
        expect(suppressed.length).toBeGreaterThan(0);
        for (const token of suppressed) {
            expect(consumers(token).length, `${token} has no template consumer`).toBeGreaterThan(0);
        }
    });

    for (const token of suppressed) {
        test(`${token} appears in Claude products and not in Codex products`, () => {
            const files = consumers(token);
            const marker = outputMarker(token, skillOf(files[0]!));
            for (const rel of files) {
                const skill = skillOf(rel);
                const text = source(rel);
                const tier = tierOf(rel);
                const claude = renderTemplate(text, skill, getHostConfig("claude"), tier);
                const stripped = renderTemplate(text, skill, codex, tier);
                expect(claude, `${rel} Claude product is missing ${token}`).toContain(marker);
                expect(stripped, `${rel} Codex product still contains ${token}`).not.toContain(marker);
            }
        });
    }
});

describe("external-host rendering removes Claude runtime variables", () => {
    test("Codex path rewriting replaces every PARAX_ROOT placeholder", () => {
        const codex = getHostConfig("codex");
        let rewritten = 0;
        for (const rel of templates) {
            const rendered = renderTemplate(source(rel), skillOf(rel), codex, tierOf(rel));
            const final = applyPathRewrites(rendered, codex);
            expect(final, `${rel} retained a PARAX_ROOT placeholder`).not.toContain("${PARAX_ROOT}");
            if (rendered.includes("${PARAX_ROOT}")) {
                rewritten += 1;
                expect(final, `${rel} has no rewritten PARAX_ROOT expression`).toContain("PARAX_ROOT");
            }
        }
        // 至少一批模板必须真实经过路径改写
        expect(rewritten).toBeGreaterThan(10);
    });
});
