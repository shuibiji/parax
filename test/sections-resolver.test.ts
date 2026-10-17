/**
 * @fileoverview 验证宿主感知的 Skill 分段指针、内联和清单校验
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

// 仓库根目录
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
    hostName: options.host,
});

// 生产分段清单中的真实登记项
const REAL = {
    skill: "ship",
    id: "tests",
    file: "tests.md",
    trigger: "running the test suites (Steps 4-5)",
};

// 临时清单使用的最小有效形状
const VALID_MANIFEST = {
    skill: "broken",
    sections: [{
        id: "tests",
        file: "tests.md",
        title: "Tests",
        trigger: "running tests",
    }],
};

/**
 * 使用临时清单运行生产分段解析器
 *
 * 生产源码复制到隔离目录后通过动态导入执行，坏清单不会写入真实仓库
 * @param raw 清单原始正文
 * @param mutateSource 可选生产源码变异
 * @returns 分段索引正文
 */
async function renderIndexWithManifest(
    raw: string,
    mutateSource?: (source: string) => string,
): Promise<string> {
    const root = mkdtempSync(join(tmpdir(), "parax-sections-manifest-"));
    sandboxes.push(root);
    const resolverDir = join(root, "scripts", "resolvers");
    const sectionsDir = join(root, "skills", "broken", "sections");
    const resolverPath = join(resolverDir, "gen-sections.ts");
    mkdirSync(resolverDir, {recursive: true});
    mkdirSync(sectionsDir, {recursive: true});
    cpSync(join(ROOT, "scripts", "resolvers", "gen-sections.ts"), resolverPath);
    if (mutateSource) {
        const source = readFileSync(resolverPath, "utf8");
        const mutated = mutateSource(source);
        if (mutated === source) {
            throw new Error("section manifest source mutation did not apply");
        }
        writeFileSync(resolverPath, mutated);
    }
    writeFileSync(join(sectionsDir, "manifest.json"), raw);
    writeFileSync(join(sectionsDir, "tests.md.tmpl"), "Test section.\n");
    writeFileSync(join(sectionsDir, "other.md.tmpl"), "Other section.\n");
    const production = await import(pathToFileURL(resolverPath).href) as {
        genSectionIndex(context: BuildContext, skillArg?: string): string;
    };
    return production.genSectionIndex(context({skill: "broken"}));
}

describe("Claude host emits section pointers", () => {
    test("pointer includes STOP trigger and full section path", () => {
        const output = genSection(context(), REAL.id);
        expect(output).toContain("**STOP.**");
        expect(output).toContain(REAL.trigger);
        expect(output).toContain(`\${PARAX_ROOT}/skills/${REAL.skill}/sections/${REAL.file}`);
    });

    test("pointer forbids working from memory", () => {
        expect(genSection(context(), REAL.id)).toContain("Do not work from memory");
    });

    test("missing hostName defaults to Claude", () => {
        const noHost = genSection({...context(), hostName: undefined}, REAL.id);
        const claude = genSection(context({host: "claude"}), REAL.id);
        expect(noHost).toBe(claude);
    });

    test("pointer does not contain section body", () => {
        const output = genSection(context(), REAL.id);
        const body = readFileSync(
            join(ROOT, "skills", REAL.skill, "sections", `${REAL.file}.tmpl`),
            "utf8",
        );
        const firstRealLine = body.split("\n")
            .find((line) => line.trim().length > 20 && !line.startsWith("<!--"))!;
        expect(output).not.toContain(firstRealLine.trim());
    });
});

describe("non-Claude hosts inline section bodies", () => {
    test("section template content is inlined", () => {
        const output = genSection(context({host: "codex"}), REAL.id);
        const body = readFileSync(
            join(ROOT, "skills", REAL.skill, "sections", `${REAL.file}.tmpl`),
            "utf8",
        );
        const firstRealLine = body.split("\n")
            .find((line) => line.trim().length > 20 && !line.startsWith("<!--"))!;
        expect(output).toContain(firstRealLine.trim());
    });

    test("inlined content has no STOP pointer", () => {
        const output = genSection(context({host: "codex"}), REAL.id);
        expect(output).not.toContain("**STOP.** Before");
    });

    test("inlined content has no section file path", () => {
        const output = genSection(context({host: "codex"}), REAL.id);
        expect(output).not.toContain(`sections/${REAL.file}\``);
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
        writeFileSync(template, "Section body.\n");
        expect(production.genSection(claude, "tests")).toContain("**STOP.**");
        expect(production.genSection(codex, "tests")).toBe("Section body.");
        expect(production.genSectionIndex(claude)).toContain("sections/tests.md");
        rmSync(template);
        mkdirSync(template);
        expect(() => production.genSection(claude, "tests")).toThrow();
        expect(() => production.genSectionIndex(claude)).toThrow();
        rmSync(join(sectionsDir, "manifest.json"));
        expect(production.genSectionIndex(codex)).toBe("");
    });

    test("missing section id is rejected", () => {
        expect(() => genSection(context(), undefined)).toThrow(/requires a section id/);
    });

    test("unregistered section id is rejected", () => {
        expect(() => genSection(context(), "no-such-section"))
            .toThrow(/no section "no-such-section"/);
    });

    test("a Skill without a manifest cannot use SECTION", () => {
        expect(() => genSection(context({skill: "review"}), "tests"))
            .toThrow(/manifest\.json is missing/);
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
        const output = genSectionIndex(context());
        expect(manifest.sections.length).toBeGreaterThan(3);
        for (const section of manifest.sections) {
            expect(output, `Index is missing ${section.file}`).toContain(`sections/${section.file}`);
            expect(output, `${section.file} is missing its trigger`).toContain(section.trigger);
        }
    });

    test("index includes its table header", () => {
        const output = genSectionIndex(context());
        expect(output).toContain("## Section index");
        expect(output).toContain("| When | Read this section |");
        expect(output).toContain("do not work from memory");
    });

    test("the optional argument selects another Skill manifest", () => {
        const output = genSectionIndex(context({skill: "ship"}), "plan-review");
        expect(output).toContain("sections/review-sections.md");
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
        await expectManifestError("{", /broken\/sections\/manifest\.json.*valid JSON/i);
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

    test("duplicate-id mutation reaches the production parser", async () => {
        const first = VALID_MANIFEST.sections[0];
        const duplicate = JSON.stringify({
            ...VALID_MANIFEST,
            sections: [first, {...first, file: "other.md"}],
        });
        const branch = `        if (ids.has(entry.id)) {\n            throw new Error(\`invalid section manifest \${p}: duplicate id "\${entry.id}"\`);\n        }\n`;
        const output = await renderIndexWithManifest(duplicate, (source) => {
            expect(source.split(branch)).toHaveLength(2);
            const mutated = source.replace(branch, "");
            expect(mutated).not.toContain('duplicate id "${entry.id}"');
            return mutated;
        });
        expect(output).toContain("sections/tests.md");
        expect(output).toContain("sections/other.md");
    });
});
