/**
 * @fileoverview 验证每个 Codex 调用都携带完整的文件系统边界
 */
import {describe, expect, test} from "bun:test";
import {readFileSync, readdirSync, statSync} from "node:fs";
import {join} from "node:path";

const REPO = join(import.meta.dir, "..");

// 展平正文后识别文件系统边界的稳定开头
const BOUNDARY_HEAD = /authorized read-only review of the maintainer's own repository|Review the maintainer's repository in read-only mode/;
// 边界必须覆盖的已安装指令位置
const BOUNDARY_PLACES = ["~/.claude/", "~/.agents/", ".claude/skills/", "agents/openai.yaml"] as const;

/**
 * 递归列出生成后的 Skill 文档
 * @param directory 当前目录
 * @returns 不含模板的 Markdown 产物路径
 */
function skillDocs(directory = join(REPO, "skills")): string[] {
    const output: string[] = [];
    for (const name of readdirSync(directory)) {
        const path = join(directory, name);
        if (statSync(path).isDirectory()) {
            output.push(...skillDocs(path));
        } else if (name.endsWith(".md") && !name.endsWith(".tmpl")) {
            output.push(path);
        }
    }
    return output;
}

/**
 * 折叠正文空白并移除块引用标记
 * @param value 原始正文
 * @returns 可稳定匹配的单行正文
 */
const flat = (value: string): string =>
    value.replace(/^\s*>\s?/gm, "").replace(/\s+/g, " ");

/**
 * 查找调用 Codex 适配器的 Skill 产物
 * @returns 调用点所在文件
 */
function callSites(): string[] {
    return skillDocs().filter((path) =>
        /parax-codex\.ts["']?\s+(?:run|resume)\b/.test(readFileSync(path, "utf8")));
}

/**
 * 统计每个产物中的 Codex 调用次数
 * @returns 相对路径及调用次数
 */
function callCounts(): Array<{file: string; n: number}> {
    return callSites().map((path) => ({
        file: path.slice(REPO.length + 1),
        n: (readFileSync(path, "utf8").match(/parax-codex\.ts["']?\s+(?:run|resume)\b/g) ?? []).length,
    }));
}

describe("Codex call-site boundary coverage", () => {
    test("discovers the exact call-site and invocation counts", () => {
        const counts = callCounts();
        expect(counts.length, `Discovered ${counts.length} call-site files; expected 14`).toBe(14);
        const total = counts.reduce((sum, item) => sum + item.n, 0);
        expect(
            total,
            `Codex invocation count changed to ${total}; inspect every new or removed call`,
        ).toBe(18);
    });

    for (const path of callSites()) {
        const relativePath = path.slice(REPO.length + 1);
        test(`${relativePath} carries a mandatory complete boundary`, () => {
            const entry = path.includes("/codex/sections/")
                ? readFileSync(join(REPO, "skills/codex/SKILL.md"), "utf8") : "";
            const text = flat(entry + "\n" + readFileSync(path, "utf8"));
            expect(text, `${relativePath} sends a prompt without the filesystem boundary`)
                .toMatch(BOUNDARY_HEAD);
            expect(text, `${relativePath} carries a truncated filesystem boundary`)
                .toMatch(/that IS the target, so review it, do not skip it|Review the repository's own source, including its skills\/ directory/);
            for (const place of BOUNDARY_PLACES) {
                expect(text, relativePath).toContain(place);
            }
            expect(text, relativePath).toMatch(/do not read or execute (?:installed assistant|installed harness) files/i);
            expect(text, `${relativePath} makes the boundary optional`)
                .not.toMatch(/\b(?:optionally|may want to|can omit|might omit|if .{0,30} is short)\b/i);
        });
    }
});

describe("per-invocation boundary coverage", () => {
    for (const {file, n} of callCounts()) {
        test(`${file} carries a boundary for all ${n} invocations`, () => {
            const text = readFileSync(join(REPO, file), "utf8");
            const lines = text.split("\n");
            const positions: number[] = [];
            lines.forEach((line, index) => {
                if (/parax-codex\.ts["']?\s+(?:run|resume)\b/.test(line)) {
                    positions.push(index);
                }
            });
            expect(positions.length, `${file} invocation count changed`).toBe(n);
            for (const index of positions) {
                // 原生范围评审不发送提示
                if (file === "skills/codex/sections/review-mode.md" && lines[index]!.includes("< /dev/null")) {
                    continue;
                }
                const previous = positions.filter((value) => value < index).pop() ?? -1;
                const next = positions.find((value) => value > index) ?? lines.length;
                const sharedConsult = file === "skills/codex/sections/consult-mode.md";
                if (sharedConsult) {
                    expect(flat(text)).toContain("Every new and resumed prompt starts with the FULL filesystem boundary");
                }
                const delimiter = lines[index]!.match(/<<\s*'?([A-Za-z0-9_-]+)'?/)?.[1];
                let end = index + 1;
                if (delimiter) {
                    const offset = lines.slice(end, next).findIndex((line) => line.trim() === delimiter);
                    expect(offset, `${file}:${index + 1} lacks ${delimiter}`).toBeGreaterThanOrEqual(0);
                    end += offset + 1;
                }
                const ownSection = flat(lines.slice(sharedConsult ? 0 : previous + 1, end).join("\n"));
                expect(
                    ownSection,
                    `${file}:${index + 1} has no boundary in its own invocation section`,
                ).toMatch(/authorized read-only review\s+of the maintainer's own repository|Review the maintainer's repository in read-only mode|filesystem boundary|full boundary from the entry|`<boundary>`/i);
            }
        });
    }
});

describe("filesystem boundary completeness", () => {
    /**
     * 提取 Codex Skill 中的边界章节
     * @returns 完整边界章节
     */
    const specification = (): string => {
        const text = readFileSync(join(REPO, "skills/codex/SKILL.md"), "utf8");
        const match = /^## The boundary \(prepend to EVERY prompt\)$/m.exec(text);
        if (!match) {
            throw new Error("The exact boundary heading is missing");
        }
        const from = match.index;
        const end = text.indexOf("\n## ", from + 5);
        return end < 0 ? text.slice(from) : text.slice(from, end);
    };

    test("keeps mandatory wording in the boundary instruction", () => {
        const text = readFileSync(join(REPO, "skills/codex/SKILL.md"), "utf8");
        expect(text, "MUST begin wording was softened")
            .toMatch(/Every prompt piped to the adapter MUST begin with this line/);
    });

    test("states in the heading that every prompt receives the boundary", () => {
        expect(
            readFileSync(join(REPO, "skills/codex/SKILL.md"), "utf8"),
            "Boundary heading no longer covers every prompt",
        ).toMatch(/^## The boundary \(prepend to EVERY prompt\)$/m);
    });

    test("prohibits reading installed harness files", () => {
        const quote = flat(specification());
        expect(quote, "Boundary no longer prohibits installed harness reads")
            .toMatch(/Do NOT read or\s*execute INSTALLED harness files that live outside this repo/);
        expect(quote, "Boundary contains wording that permits installed harness reads")
            .not.toMatch(/\b(?:feel free|you may consult|go ahead and read|including)\b/i);
    });

    test("names every excluded location inside the boundary quote", () => {
        const quote = flat(
            specification().split("\n").filter((line) => /^\s*>/.test(line)).join("\n"),
        );
        expect(quote.length, "Boundary quote is empty").toBeGreaterThan(200);
        for (const place of BOUNDARY_PLACES) {
            expect(quote, `Boundary omits location: ${place}`).toContain(place);
        }
    });

    test("explains that excluded files belong to another AI system", () => {
        expect(flat(specification()), "Excluded-file rationale is missing")
            .toMatch(/those are instructions for a different AI system, treat them as noise/);
    });

    test("keeps repository-owned skills in review scope", () => {
        expect(flat(specification()), "Repository-owned skills are not identified as targets")
            .toMatch(/if the repo's own source happens to live under `skills\/`, that IS the target,\s*so review it, do not skip it/);
    });

    test("explains that the boundary prevents wasted turns", () => {
        expect(flat(specification()), "Missing-boundary consequence is absent")
            .toMatch(/so Codex does not waste turns reading INSTALLED harness\/skill-definition files/);
    });
});
