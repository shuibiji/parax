/**
 * @fileoverview 验证按宿主区分的 Skill 分段指针、内联和清单校验
 */
import {afterAll, describe, expect, test} from "bun:test";
import {
    cpSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {genSection, genSectionIndex} from "../scripts/resolvers/gen-sections.ts";
import type {BuildContext} from "../scripts/resolvers";

// 仓库最上层目录
const ROOT = join(import.meta.dir, "..");
// 当前测试创建的临时目录
const sandboxes: string[] = [];

afterAll(() => {
    for (const dir of sandboxes) {
        rmSync(dir, {recursive: true, force: true});
    }
});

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
    explainLevel: "default",
    hostName: options.host,
});

// 生产分段清单中的真实登记项
const REAL = {
    skill: "ship",
    id: "tests",
    file: "tests.md",
};

// 临时清单使用的最小有效形状
const VALID_MANIFEST = {
    skill: "broken",
    sections: [{
        id: "tests",
        file: "tests.md",
        title: "Tests",
        trigger: "running `bun test | tee test.log`",
    }],
};

/**
 * 使用临时清单运行生产分段解析器
 *
 * 生产源码复制到隔离目录后通过动态导入执行，坏清单不会写入真实仓库
 * @param raw 清单原始正文
 * @returns 分段索引正文
 */
async function renderIndexWithManifest(raw: string): Promise<string> {
    const root = mkdtempSync(join(tmpdir(), "parax-sections-manifest-"));
    sandboxes.push(root);
    const resolverDir = join(root, "scripts", "resolvers");
    const sectionsDir = join(root, "skills", "broken", "sections");
    const resolverPath = join(resolverDir, "gen-sections.ts");
    mkdirSync(resolverDir, {recursive: true});
    mkdirSync(sectionsDir, {recursive: true});
    cpSync(join(ROOT, "scripts", "resolvers", "gen-sections.ts"), resolverPath);
    writeFileSync(join(sectionsDir, "manifest.json"), raw);
    writeFileSync(join(sectionsDir, "tests.md.tmpl"), "Test section.\n");
    writeFileSync(join(sectionsDir, "other.md.tmpl"), "Other section.\n");
    const production = await import(pathToFileURL(resolverPath).href) as {
        genSectionIndex(context: BuildContext, skillArg?: string): string;
    };
    return production.genSectionIndex(context({skill: "broken"}));
}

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

describe("non-Claude hosts inline section bodies", () => {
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
    test("all referenced templates must exist while non-Claude indexes remain empty", async () => {
        const root = mkdtempSync(join(tmpdir(), "parax-section-template-"));
        sandboxes.push(root);
        const resolverDir = join(root, "scripts", "resolvers");
        const sectionsDir = join(root, "skills", "broken", "sections");
        mkdirSync(resolverDir, {recursive: true});
        mkdirSync(sectionsDir, {recursive: true});
        const resolver = join(resolverDir, "gen-sections.ts");
        cpSync(join(ROOT, "scripts", "resolvers", "gen-sections.ts"), resolver);
        writeFileSync(join(sectionsDir, "manifest.json"), JSON.stringify(VALID_MANIFEST));
        const production = await import(pathToFileURL(resolver).href) as typeof import("../scripts/resolvers/gen-sections.ts");
        const claude = context({skill: "broken", host: "claude"});
        const codex = context({skill: "broken", host: "codex"});
        expect(() => production.genSection(claude, "tests")).toThrow(/tests\.md\.tmpl/);
        expect(() => production.genSection(codex, "tests")).toThrow(/tests\.md\.tmpl/);
        expect(() => production.genSectionIndex(claude)).toThrow(/tests\.md\.tmpl/);
        expect(production.genSectionIndex(codex)).toBe("");
        const template = join(sectionsDir, "tests.md.tmpl");
        writeFileSync(template, "Section body.\n\n{{BASE_BRANCH_DETECT}}\nLast line.\n\n");
        const pointer = production.genSection(claude, "tests");
        expect(pointer).toContain(`**STOP.** Before ${VALID_MANIFEST.sections[0]!.trigger}, Read`);
        expect(pointer).not.toContain("Section body.");
        expect(production.genSection(codex, "tests")).toBe("Section body.\n\n{{BASE_BRANCH_DETECT}}\nLast line.");
        expect(Bun.markdown.html(production.genSectionIndex(claude))).toContain(
            "<tr><td>running <code>bun test | tee test.log</code></td><td><code>sections/tests.md</code></td></tr>",
        );
        rmSync(template);
        mkdirSync(template);
        expect(() => production.genSection(claude, "tests")).toThrow();
        expect(() => production.genSectionIndex(claude)).toThrow();
        rmSync(join(sectionsDir, "manifest.json"));
        expect(() => production.genSection(claude, "tests"))
            .toThrow(/ENOENT.*broken\/sections\/manifest\.json/);
        expect(production.genSectionIndex(codex)).toBe("");
        mkdirSync(join(sectionsDir, "manifest.json"));
        expect(() => production.genSectionIndex(claude)).toThrow(/broken\/sections\/manifest\.json.*EISDIR/);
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
    test("non-Claude hosts receive an empty index", () => {
        expect(genSectionIndex(context({host: "codex"}))).toBe("");
    });

    test("Claude index includes every registered section", () => {
        const manifest = JSON.parse(
            readFileSync(join(ROOT, "skills", REAL.skill, "sections", "manifest.json"), "utf8"),
        ) as {sections: {file: string; trigger: string}[]};
        const lines = genSectionIndex(context()).replaceAll("\\|", "|").split("\n");
        for (const section of manifest.sections) {
            expect(lines, `Index row for ${section.file}`).toContain(`| ${section.trigger} | \`sections/${section.file}\` |`);
        }
    });

    test("index includes its table header", () => {
        const output = genSectionIndex(context());
        expect(output).toContain("## Section index");
        expect(output).toContain("| When | Read this section |");
        expect(output).toContain("Read a section in full before doing its step; do not work from memory.");
    });

    test("the optional argument selects another Skill manifest", () => {
        const output = genSectionIndex(context({skill: "ship"}), "plan-review");
        expect(output).toContain("`${PARAX_ROOT}/skills/plan-review/sections/review-sections.md`");
    });
});

/**
 * 确认生产解析器拒绝指定坏清单
 * @param raw 清单原始正文
 * @param pattern 预期错误格式
 */
async function expectManifestError(raw: string, pattern: RegExp): Promise<void> {
    try {
        await renderIndexWithManifest(raw);
        throw new Error("malformed manifest was accepted");
    } catch (error) {
        expect(error).toBeInstanceOf(Error);
        expect((error as Error).message).toMatch(pattern);
    }
}

describe("production resolver rejects invalid section manifests", () => {
    test("invalid JSON reports manifest path context", async () => {
        await expectManifestError('{"sections": }', /broken\/sections\/manifest\.json.*unexpected token.*\}/i);
    });

    test("manifest root must be an object", async () => {
        for (const value of [null, []]) {
            await expectManifestError(JSON.stringify(value), /manifest.*root.*object/i);
        }
    });

    test("manifest skill matches its directory", async () => {
        await expectManifestError(
            JSON.stringify({...VALID_MANIFEST, skill: "ship"}),
            /manifest.*skill.*broken/i,
        );
    });

    test("sections must be an array", async () => {
        await expectManifestError(
            JSON.stringify({...VALID_MANIFEST, sections: {}}),
            /manifest.*sections.*array/i,
        );
    });

    test("each section row must be an object", async () => {
        await expectManifestError(
            JSON.stringify({...VALID_MANIFEST, sections: [null]}),
            /manifest.*row 0.*object/i,
        );
    });

    test("id file title and trigger must be non-empty strings", async () => {
        for (const field of ["id", "file", "title", "trigger"] as const) {
            for (const value of [undefined, "", 7]) {
                const row: Record<string, unknown> = {...VALID_MANIFEST.sections[0]};
                if (value === undefined) {
                    delete row[field];
                } else {
                    row[field] = value;
                }
                await expectManifestError(
                    JSON.stringify({...VALID_MANIFEST, sections: [row]}),
                    new RegExp(`manifest.*row 0.*${field}.*non-empty string`, "i"),
                );
            }
        }
    });

    test("duplicate ids and files are rejected independently", async () => {
        const first = VALID_MANIFEST.sections[0];
        await expectManifestError(
            JSON.stringify({
                ...VALID_MANIFEST,
                sections: [first, {...first, file: "other.md"}],
            }),
            /manifest.*duplicate id.*tests/i,
        );
        await expectManifestError(
            JSON.stringify({
                ...VALID_MANIFEST,
                sections: [first, {...first, id: "other"}],
            }),
            /manifest.*duplicate file.*tests\.md/i,
        );
    });

    test("machine predicate fields are rejected", async () => {
        for (const field of ["applies_when", "required_for"]) {
            await expectManifestError(
                JSON.stringify({
                    ...VALID_MANIFEST,
                    sections: [{...VALID_MANIFEST.sections[0], [field]: "always"}],
                }),
                new RegExp(`manifest.*row 0.*machine predicate.*${field}.*passive`, "i"),
            );
        }
    });
});
