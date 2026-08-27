/**
 * @fileoverview 验证连续构建生成字节一致且产物保持新鲜
 */
import {afterAll, describe, expect, test} from "bun:test";
import {cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const sandboxes: string[] = [];

afterAll(() => {
    for (const directory of sandboxes) {
        rmSync(directory, {recursive: true, force: true});
    }
});

/**
 * 创建可独立构建的仓库骨架
 * @returns 隔离仓库根目录
 */
function sandbox(): string {
    const root = mkdtempSync(join(tmpdir(), "parax-build-idem-"));
    sandboxes.push(root);
    for (const directory of ["scripts", "hosts", "skills", "model-overlays", "lib"]) {
        cpSync(join(ROOT, directory), join(root, directory), {recursive: true});
    }
    return root;
}

/**
 * 在隔离仓库中运行生产构建器
 * @param root 隔离仓库根目录
 */
function runBuild(root: string): void {
    const result = Bun.spawnSync(["bun", join(root, "scripts", "gen-skill-docs.ts")], {
        cwd: root,
        env: {...process.env, PARAX_ROOT: "/tmp/unrelated-plugin"},
        stdout: "pipe",
        stderr: "pipe",
    });
    expect(result.exitCode, result.stderr.toString()).toBe(0);
}

/**
 * 读取全部生成产物
 * @param root 隔离仓库根目录
 * @returns 相对路径和正文映射
 */
function snapshot(root: string): Map<string, string> {
    const files = new Set<string>();
    for (const template of new Bun.Glob("skills/**/*.md.tmpl").scanSync({cwd: root})) {
        files.add(template.slice(0, -".tmpl".length));
    }
    const output = new Map<string, string>();
    for (const file of [...files].sort()) {
        output.set(file, readFileSync(join(root, file), "utf8"));
    }
    return output;
}

describe("build idempotency", () => {
    test("produces identical bytes across consecutive builds", () => {
        const root = sandbox();
        runBuild(root);
        const first = snapshot(root);
        expect(first.size).toBeGreaterThanOrEqual(29);
        runBuild(root);
        const second = snapshot(root);
        expect(second).toEqual(first);
        for (const content of second.values()) {
            expect(content).toContain("AUTO-GENERATED");
            expect(content).not.toContain("/tmp/unrelated-plugin");
        }
    }, 120_000);

    test("matches products in the real checkout", () => {
        const root = sandbox();
        runBuild(root);
        const drift = [...snapshot(root)]
            .filter(([file, content]) => readFileSync(join(ROOT, file), "utf8") !== content)
            .map(([file]) => file);
        expect(drift).toEqual([]);
    }, 120_000);

    test("places the generated marker after valid frontmatter", () => {
        const root = sandbox();
        const directory = join(root, "skills", "zz-idem-frontmatter");
        cpSync(join(ROOT, "skills", "bdd"), directory, {recursive: true});
        writeFileSync(
            join(directory, "SKILL.md.tmpl"),
            "---\nname: zz-idem-frontmatter\ndescription: |\n  First line --- second line.\nallowed-tools:\n  - Read\npreamble-tier: 1\n---\n\n{{PREAMBLE}}\n",
        );
        runBuild(root);
        const output = readFileSync(join(directory, "SKILL.md"), "utf8");
        const [, frontmatter] = output.split(/^---[ \t]*$/m, 2);
        expect(frontmatter).toContain("allowed-tools");
        expect(frontmatter).not.toContain("AUTO-GENERATED");
        expect(output.indexOf("AUTO-GENERATED"))
            .toBeGreaterThan(output.indexOf("allowed-tools"));
    }, 120_000);
});
