/**
 * @fileoverview 核对 Claude 生成文档中各外审调用点的文件系统边界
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
        } else if (name.endsWith(".md")) {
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

const sites = skillDocs().map(path => ({path, text: readFileSync(path, "utf8")})).filter(site => INVOCATION.test(site.text));
const downstream = sites.filter(site => !site.path.startsWith(join(REPO, "skills/codex/")));
const optional = /\b(?:optionally|may want to|can omit|might omit|if .{0,30} is short)\b/i;

describe("external review calls generated for Claude", () => {
    test("finds external calls in the generated skills and downstream documents", () => {
        expect(sites.length).toBeGreaterThan(0);
        expect(downstream.length).toBeGreaterThan(0);
    });

    test.each([
        ["review", "to the full boundary from the entry"],
        ["challenge", "Build one prompt beginning with the full filesystem boundary from the entry"],
        ["consult", "Every new and resumed prompt starts with the FULL filesystem boundary"],
    ])("%s requires the boundary in its own instructions", (mode, instruction) => {
        const path = join(REPO, `skills/codex/sections/${mode}-mode.md`);
        const text = sites.find(site => site.path === path)!.text;
        const paragraph = text.split("\n\n").map(flat).find(line => line.includes(instruction));
        expect(paragraph).toBeDefined();
        expect(paragraph!).not.toMatch(optional);
        if (mode === "review") {
            expect(text).toContain("< /dev/null");
            expect(text).toContain("if (!boundary)");
            expect(text).toContain("const prompt = [boundary,");
        }
    });

    for (const {path, text} of downstream) {
        const file = path.slice(REPO.length + 1);
        test(`${file} carries a complete boundary for each invocation`, () => {
            const lines = text.split("\n");
            let previousEnd = 0;
            let lastHeading = 0;
            for (const [index, line] of lines.entries()) {
                if (line.startsWith("## ")) {
                    lastHeading = index;
                }
                if (!INVOCATION.test(line)) {
                    continue;
                }
                const label = `${file}:${index + 1}`;
                const delimiter = line.match(/<<\s*'?([A-Za-z0-9_-]+)'?/)?.[1];
                let end = index + 1;
                if (delimiter) {
                    const offset = lines.slice(end).findIndex(value => value.trim() === delimiter || INVOCATION.test(value));
                    expect(offset, label).toBeGreaterThanOrEqual(0);
                    expect(lines[end + offset]!.trim(), label).toBe(delimiter);
                    end += offset + 1;
                }
                const section = delimiter ? lines.slice(index + 1, end - 1) : lines.slice(Math.max(previousEnd, lastHeading), end);
                previousEnd = end;
                const boundary = flat(section.join("\n")).match(/[^.]*Review the maintainer's repository in read-only mode.*?Review the repository's own source, including its skills\/ directory\./)?.[0];
                expect(boundary, label).toBeDefined();
                expect(boundary!, label).toMatch(/do not read or execute installed assistant files/i);
                for (const place of BOUNDARY_PLACES) {
                    expect(boundary!, label).toContain(place);
                }
                expect(boundary!, label).not.toMatch(optional);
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
        expect(flat(specification())).not.toMatch(optional);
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
        expect(quote).toMatch(/`skills\/`, that IS the target, so review it, do not skip it\./);
    });
});
