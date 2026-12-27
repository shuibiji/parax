/**
 * @fileoverview 验证每个 Codex 调用都携带完整的文件系统边界
 */
import {claudeProductRoot} from "./helpers/autoplan-dual-voice.ts";
import {describe, expect, test} from "bun:test";
import {readFileSync, readdirSync, statSync} from "node:fs";
import {join} from "node:path";

const INVOCATION = /parax-agent\.ts["']?\s+--host\s+\w+\s+(?:run|review|consult|resume)\b/;
const REPO = claudeProductRoot();

// 展平正文后识别文件系统边界的稳定开头
const BOUNDARY_HEAD = /authorized read-only review of the maintainer's own repository|Review the maintainer's repository in read-only mode/;
// 边界必须覆盖的已安装指令位置
const BOUNDARY_PLACES = ["~/.claude/", "~/.agents/", "~/.gemini/", ".claude/skills/", "agents/openai.yaml"] as const;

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
        INVOCATION.test(readFileSync(path, "utf8")));
}

describe("Codex call-site boundary coverage", () => {
    for (const path of callSites()) {
        const relativePath = path.slice(REPO.length + 1);
        test(`${relativePath} carries a mandatory complete boundary`, () => {
            const entry = path.startsWith(join(REPO, "skills/codex/sections/"))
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

describe("downstream invocation boundary coverage", () => {
    for (const path of callSites().filter((site) => !site.startsWith(join(REPO, "skills/codex/")))) {
        const file = path.slice(REPO.length + 1);
        test(`${file} carries a boundary for each invocation`, () => {
            const text = readFileSync(path, "utf8");
            const lines = text.split("\n");
            const positions: number[] = [];
            lines.forEach((line, index) => {
                if (INVOCATION.test(line)) {
                    positions.push(index);
                }
            });
            for (const index of positions) {
                const previous = positions.filter((value) => value < index).pop() ?? -1;
                const next = positions.find((value) => value > index) ?? lines.length;
                const delimiter = lines[index]!.match(/<<\s*'?([A-Za-z0-9_-]+)'?/)?.[1];
                let end = index + 1;
                if (delimiter) {
                    const offset = lines.slice(end, next).findIndex((line) => line.trim() === delimiter);
                    expect(offset, `${file}:${index + 1} lacks ${delimiter}`).toBeGreaterThanOrEqual(0);
                    end += offset + 1;
                }
                const ownSection = flat(lines.slice(previous + 1, end).join("\n"));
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

    test("requires the boundary at the start of every prompt", () => {
        expect(flat(specification())).toMatch(/Every prompt [^.]*MUST begin/);
    });

    test("keeps repository skills in scope and excludes installed harness files from read-only review", () => {
        const quote = flat(
            specification().split("\n").filter((line) => /^\s*>/.test(line)).join("\n"),
        );
        expect(quote).toMatch(BOUNDARY_HEAD);
        expect(quote).toMatch(/Do NOT read or execute INSTALLED harness files/i);
        expect(quote).not.toMatch(/\b(?:feel free|you may consult|go ahead and read|including)\b/i);
        for (const place of BOUNDARY_PLACES) {
            expect(quote, `Boundary omits location: ${place}`).toContain(place);
        }
        expect(quote).toMatch(/`skills\/`, that IS the target/);
    });
});
