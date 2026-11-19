/**
 * @fileoverview 验证 llms.txt 的生成形状、完整性和发布新鲜度
 */
import {describe, expect, test} from "bun:test";
import {copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname, join} from "node:path";

import {generateLlmsTxt} from "../scripts/gen-llms-txt.ts";

const ROOT = join(import.meta.dir, "..");

/**
 * 建一个只含命令行依赖和两个 Skill 模板的隔离目录
 * @returns 隔离目录路径
 */
function isolatedTree(): string {
    const root = mkdtempSync(join(tmpdir(), "parax-llms-cli-"));
    for (const file of ["scripts/gen-llms-txt.ts", "scripts/host-docs.ts", "lib/file-transaction.ts"]) {
        mkdirSync(dirname(join(root, file)), {recursive: true});
        copyFileSync(join(ROOT, file), join(root, file));
    }
    for (const name of ["alpha", "beta"]) {
        mkdirSync(join(root, "skills", name), {recursive: true});
        writeFileSync(
            join(root, "skills", name, "SKILL.md.tmpl"),
            `---\nname: ${name}\ndescription: Runs the ${name} workflow for this test.\n---\n`,
        );
    }
    return root;
}

/**
 * 在隔离目录里运行 llms.txt 命令行
 * @param root 隔离目录
 * @param args 命令行参数
 * @returns 退出码和输出
 */
function runIsolatedCli(root: string, args: string[]): {exitCode: number; stderr: string} {
    const result = Bun.spawnSync([process.execPath, join(root, "scripts", "gen-llms-txt.ts"), ...args], {
        cwd: root,
        stdout: "pipe",
        stderr: "pipe",
    });
    return {exitCode: result.exitCode, stderr: result.stderr.toString()};
}

/**
 * 发现带模板的 Skill 名称
 * @param root 仓库最上层目录
 * @returns 排序后的 Skill 名称
 */
function templateNames(root: string): string[] {
    return readdirSync(join(root, "skills"), {withFileTypes: true})
        .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
        .filter((entry) => !["node_modules", ".git", "dist"].includes(entry.name))
        .filter((entry) => existsSync(join(root, "skills", entry.name, "SKILL.md.tmpl")))
        .map((entry) => entry.name)
        .sort((a, b) => a.localeCompare(b));
}

describe("gen-llms-txt — shape and completeness", () => {
    const generated = generateLlmsTxt({root: ROOT, strict: true});

    test("emits the parax capability index without Browse or Design command sections", () => {
        expect(generated.content.startsWith("# parax\n\n> ")).toBe(true);
        expect(generated.content.endsWith("\n")).toBe(true);
        expect(generated.content.endsWith("\n\n")).toBe(false);
        expect(generated.content.includes("\r")).toBe(false);
        expect(generated.content.match(/^# parax$/gm)).toHaveLength(1);
        expect(generated.content.match(/^## Skills$/gm)).toHaveLength(1);
        expect(generated.content.match(/^## More$/gm)).toHaveLength(1);
        expect(generated.content.indexOf("Conventions:")).toBeLessThan(
            generated.content.indexOf("## Skills"),
        );
        expect(generated.content.indexOf("## Skills")).toBeLessThan(
            generated.content.indexOf("## More"),
        );
        expect(generated.content).toContain("- Invoke a skill with `/parax:<name>` in Claude Code or `$parax-<name>` in Codex (Codex has no codex skill).");
        expect(generated.content).toContain("- Read the project instructions before using a skill: `CLAUDE.md` in Claude Code, `AGENTS.md` in Codex.");
        expect(generated.content).toContain("auto-generated");
        expect(generated.content).not.toContain("## Browse Commands");
        expect(generated.content).not.toContain("## Design Commands");
    });

    test("links to every template directory once in display-name order", () => {
        const names = generated.skills.map((skill) => skill.name);
        const links = [...generated.content.matchAll(/^- \[([^\]]+)\]\(skills\/([^/\n]+)\/SKILL\.md\): /gm)];
        expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
        expect(links.map((link) => link[1])).toEqual(names);
        expect(links.map((link) => link[2]!).sort((a, b) => a.localeCompare(b))).toEqual(templateNames(ROOT));
    });

    test("uses the template directory when the display name differs", () => {
        const root = isolatedTree();
        try {
            writeFileSync(join(root, "skills/alpha/SKILL.md.tmpl"), "---\nname: zeta\ndescription: Does one thing. More detail.\n---\n");
            const result = generateLlmsTxt({root, strict: true});
            expect(result.skills).toEqual([
                {name: "beta", description: "Runs the beta workflow for this test."},
                {name: "zeta", description: "Does one thing. More detail."},
            ]);
            expect(result.content).toContain("- [beta](skills/beta/SKILL.md): Runs the beta workflow for this test.\n- [zeta](skills/alpha/SKILL.md): Does one thing.\n");
        } finally {
            rmSync(root, {recursive: true, force: true});
        }
    });

    test("ignores excluded directories even when they contain templates", () => {
        const root = isolatedTree();
        try {
            for (const name of [".hidden", ".git", "node_modules", "dist"]) {
                const directory = join(root, "skills", name);
                mkdirSync(directory);
                writeFileSync(join(directory, "SKILL.md.tmpl"), `---\nname: ${name}\ndescription: Ignored capability.\n---\n`);
            }
            expect(generateLlmsTxt({root, strict: true}).skills.map((skill) => skill.name)).toEqual(["alpha", "beta"]);
            expect(templateNames(root)).toEqual(["alpha", "beta"]);
        } finally {
            rmSync(root, {recursive: true, force: true});
        }
    });

    test("skill descriptions stay on one bullet line", () => {
        const skillsSection = generated.content.split("## Skills")[1]!.split("## More")[0]!;
        const lines = skillsSection.split("\n").filter(Boolean);
        expect(lines).toHaveLength(generated.skills.length);
        for (const line of lines) {
            expect(line).toMatch(/^- \[.+\]\(.+\): \S/);
        }
    });
});

describe("gen-llms-txt — strict mode", () => {
    test.each(["missing", '"   "', "|", "|-", ">", ">-"])("rejects an empty or missing description (%s)", (marker) => {
        const root = mkdtempSync(join(tmpdir(), "parax-llms-txt-"));
        try {
            const skillDir = join(root, "skills", "badskill");
            mkdirSync(skillDir, {recursive: true});
            const description = marker === "missing" ? "" : `description: ${marker}\n`;
            writeFileSync(join(skillDir, "SKILL.md.tmpl"), `---\nname: badskill\n${description}---\nbody\n`);
            expect(() => generateLlmsTxt({root, strict: true}))
                .toThrow(/missing name or description/);
            const generated = generateLlmsTxt({root});
            expect(generated.skills).toEqual([]);
            expect(generated.warnings).toEqual(["skill skills/badskill/SKILL.md.tmpl: missing name or description in frontmatter"]);
        } finally {
            rmSync(root, {recursive: true, force: true});
        }
    });

    test.each(["EISDIR", "Unexpected EOF"])("reports the template path and preserves valid peers in non-strict mode (%s)", (reason) => {
        const root = isolatedTree();
        try {
            const relative = "skills/alpha/SKILL.md.tmpl";
            const template = join(root, relative);
            if (reason === "EISDIR") {
                rmSync(template);
                mkdirSync(template);
            } else {
                writeFileSync(template, '---\nname: alpha\ndescription: "An unfinished description.\n---\n');
            }
            const result = generateLlmsTxt({root});
            expect(result.skills.map((entry) => entry.name)).toEqual(["beta"]);
            expect(result.warnings).toHaveLength(1);
            expect(result.warnings[0]).toContain(relative);
            expect(result.warnings[0]).toContain(reason);
            expect(() => generateLlmsTxt({root, strict: true})).toThrow(new RegExp(`skills/alpha/SKILL\\.md\\.tmpl.*${reason}`));
        } finally {
            rmSync(root, {recursive: true, force: true});
        }
    });

    test("an empty name does not take the next frontmatter line", () => {
        const root = mkdtempSync(join(tmpdir(), "parax-llms-txt-"));
        try {
            const skillDir = join(root, "skills", "badskill");
            mkdirSync(skillDir, {recursive: true});
            writeFileSync(join(skillDir, "SKILL.md.tmpl"), "---\nname:\ndescription: A useful capability.\n---\nbody\n");
            expect(() => generateLlmsTxt({root, strict: true})).toThrow(/missing name or description/);
            const generated = generateLlmsTxt({root});
            expect(generated.warnings).toEqual(["skill skills/badskill/SKILL.md.tmpl: missing name or description in frontmatter"]);
            expect(generated.skills).toEqual([]);
        } finally {
            rmSync(root, {recursive: true, force: true});
        }
    });

    test.each(["inline", "|", "|-", ">", ">-"])("non-strict mode reads %s descriptions and skips an invalid skill", (marker) => {
        const root = mkdtempSync(join(tmpdir(), "parax-llms-txt-"));
        try {
            const badDir = join(root, "skills", "badskill");
            const goodDir = join(root, "skills", "goodskill");
            mkdirSync(badDir, {recursive: true});
            mkdirSync(goodDir, {recursive: true});
            writeFileSync(join(badDir, "SKILL.md.tmpl"), "---\nname: badskill\n---\nbody\n");
            const description = marker === "inline" ? "Does one thing. More detail." : `${marker}\n  Does one thing.\n  More detail.`;
            writeFileSync(join(goodDir, "SKILL.md.tmpl"), `---\nname: goodskill\ndescription: ${description}\n---\n`);
            const generated = generateLlmsTxt({root});
            expect(generated.warnings).toEqual(["skill skills/badskill/SKILL.md.tmpl: missing name or description in frontmatter"]);
            expect(generated.skills.map((skill) => skill.name)).toEqual(["goodskill"]);
            expect(generated.content).toContain("- [goodskill](skills/goodskill/SKILL.md): Does one thing.\n");
        } finally {
            rmSync(root, {recursive: true, force: true});
        }
    });
});

describe("gen-llms-txt — published output", () => {
    test("command-line write replaces llms.txt atomically with the generated bytes", () => {
        const root = isolatedTree();
        const target = join(root, "llms.txt");
        try {
            writeFileSync(target, "stale\n");
            const before = statSync(target).ino;
            const result = runIsolatedCli(root, ["--strict"]);
            expect(result.exitCode, result.stderr).toBe(0);
            expect(readFileSync(target, "utf8")).toBe(generateLlmsTxt({root, strict: true}).content);
            expect(statSync(target).ino).not.toBe(before);
            expect(readdirSync(root).sort()).toEqual(["lib", "llms.txt", "scripts", "skills"]);
        } finally {
            rmSync(root, {recursive: true, force: true});
        }
    });

    test("prints template warnings before a failed index write", () => {
        const root = isolatedTree();
        try {
            writeFileSync(join(root, "skills/alpha/SKILL.md.tmpl"), '---\nname: alpha\ndescription: "Unfinished.\n---\n');
            mkdirSync(join(root, "llms.txt"));
            const result = runIsolatedCli(root, []);
            expect(result.exitCode).toBe(1);
            expect(result.stderr).toMatch(/\[gen-llms-txt\] WARN: skill skills\/alpha\/SKILL\.md\.tmpl: [^\n]*Unexpected EOF[\s\S]*rename/);
        } finally {
            rmSync(root, {recursive: true, force: true});
        }
    });

    test("command-line dry run reports the committed file as current", () => {
        const result = Bun.spawnSync([process.execPath, join(ROOT, "scripts", "gen-llms-txt.ts"), "--dry-run", "--strict"], {
            cwd: ROOT,
            stdout: "pipe",
            stderr: "pipe",
        });
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        expect(result.stdout.toString()).toContain("[gen-llms-txt] up to date");
    });

    test("committed llms.txt matches the current templates", () => {
        const generated = generateLlmsTxt({root: ROOT, strict: true});
        expect(readFileSync(join(ROOT, "llms.txt"), "utf8")).toBe(generated.content);
    });

    test("npm package includes llms.txt", () => {
        const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {files?: unknown};
        expect(pkg.files).toBeArray();
        expect(pkg.files as unknown[]).toContain("llms.txt");
    });
});


describe("llms CLI dry-run isolation", () => {
    test.each(["missing", "stale"])("rejects %s output without writing it", (state) => {
        const root = isolatedTree();
        try {
            const output = join(root, "llms.txt");
            if (state === "stale") {
                writeFileSync(output, "stale\n");
            }
            const result = runIsolatedCli(root, ["--dry-run", "--strict"]);
            expect(result.exitCode).toBe(1);
            expect(result.stderr).toContain("OUT OF DATE");
            if (state === "stale") {
                expect(readFileSync(output, "utf8")).toBe("stale\n");
            } else {
                expect(existsSync(output)).toBe(false);
            }
        } finally {
            rmSync(root, {recursive: true, force: true});
        }
    });
});
