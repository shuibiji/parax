/**
 * @fileoverview 验证不同宿主的分段指针、内联正文和索引
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {genSection, genSectionIndex} from "../scripts/resolvers/gen-sections.ts";
import type {BuildContext} from "../scripts/resolvers";

// 仓库最上层目录
const ROOT = join(import.meta.dir, "..");

/**
 * 构建分段动态解析上下文
 * @param options Skill 和宿主覆盖值
 * @returns 构建上下文
 */
const context = (options: {skill?: string; host?: string} = {}): BuildContext => ({
    skillName: options.skill ?? "ship",
    tier: 2,
    runtimeRootVar: "${PARAX_ROOT}",
    binDir: "${PARAX_ROOT}/bin/",
    hostName: options.host,
});

// 生产分段清单中的真实登记项
const REAL = {
    skill: "ship",
    id: "tests",
    file: "tests.md",
};

describe("Claude host emits section pointers", () => {
    test("pointers use the selected manifest entry's trigger and install path", () => {
        for (const [skill, ids] of [
            [REAL.skill, [REAL.id]],
            ["codex", ["review-mode", "challenge-mode", "consult-mode"]],
        ] as const) {
            const ctx = context({skill});
            const {sections} = JSON.parse(
                readFileSync(join(ROOT, "skills", skill, "sections", "manifest.json"), "utf8"),
            ) as {sections: {id: string; file: string; trigger: string}[]};
            for (const id of ids) {
                const output = genSection(ctx, id).replace(/\s*\n>\s*/g, " ");
                const entry = sections.find((section) => section.id === id)!;
                const path = `${ctx.runtimeRootVar}/skills/${skill}/sections/${entry.file}`;
                expect(output, `${skill}/${id}`).toContain(
                    `**STOP.** Before ${entry.trigger}, Read \`${path}\` and execute it in full.`,
                );
            }
        }
    });

    test("pointer forbids working from memory", () => {
        expect(genSection(context(), REAL.id)).toContain("Do not work from memory");
    });

    test("missing hostName defaults to Claude", () => {
        const noHost = genSection({...context(), hostName: undefined}, REAL.id);
        const claude = genSection(context({host: "claude"}), REAL.id);
        expect(noHost).toBe(claude);
    });
});

describe("Codex inlines section bodies", () => {
    test("section template content is inlined", () => {
        const output = genSection(context({host: "codex"}), REAL.id);
        const body = readFileSync(
            join(ROOT, "skills", REAL.skill, "sections", `${REAL.file}.tmpl`),
            "utf8",
        );
        expect(output).toBe(body.trimEnd());
    });
});

describe("invalid section references fail during generation", () => {
    test("missing manifest reports ENOENT with the requested path", () => {
        expect(() => genSection(context({skill: "learn"}), "tests"))
            .toThrow(/ENOENT.*[/\\]skills[/\\]learn[/\\]sections[/\\]manifest\.json/);
    });

    test("missing section id is rejected", () => {
        expect(() => genSection(context(), undefined)).toThrow(/requires a section id/);
    });

    test("unregistered section id is rejected", () => {
        expect(() => genSection(context(), "no-such-section"))
            .toThrow(/no section "no-such-section"/);
    });
});

describe("SECTION_INDEX follows the target host", () => {
    test("Codex receives an empty index", () => {
        expect(genSectionIndex(context({skill: "learn", host: "codex"}))).toBe("");
    });

    test("missing hostName defaults to the Claude index", () => {
        expect(genSectionIndex(context())).toBe(genSectionIndex(context({host: "claude"})));
    });

    test("Claude lists exactly the manifest rows in order", () => {
        const manifest = JSON.parse(
            readFileSync(join(ROOT, "skills", REAL.skill, "sections", "manifest.json"), "utf8"),
        ) as {sections: {file: string; trigger: string}[]};
        const lines = genSectionIndex(context()).split("\n");
        const divider = lines.indexOf("|------|-------------------|");
        expect(divider).toBeGreaterThan(0);
        expect(lines.slice(divider + 1)).toEqual(manifest.sections.map(section =>
            `| ${section.trigger} | \`sections/${section.file}\` |`));
    });

    test("index includes its table header", () => {
        const output = genSectionIndex(context());
        expect(output).toContain("## Section index");
        expect(output).toContain("| When | Read this section |");
        expect(output).toContain("Read a section in full before doing its step; do not work from memory.");
    });

    test("the optional argument selects another Skill manifest", () => {
        const output = genSectionIndex(context({skill: "ship"}), "plan-review");
        expect(output).toContain("`sections/review-sections.md`");
    });
});
