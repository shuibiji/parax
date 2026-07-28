/**
 * @fileoverview 构建幂等：连续构建两次，所有正式 Claude 产物必须逐字节相同。
 *
 * 构建器把产物写回它自己所在仓库的 skills/。因此这里先把 scripts/hosts/skills 拷进
 * 临时目录再在那里构建：测试不写真实工作区，也不会覆盖别人正在编辑的产物。
 */
import {afterAll, describe, test, expect} from "bun:test";
import {cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const sandboxes: string[] = [];

afterAll(() => {
    for (const dir of sandboxes) { rmSync(dir, {recursive: true, force: true}); }
});

/** 拷一份可独立构建的仓库骨架。构建器用 import.meta.dir 定位 skills/，所以拷贝即隔离。 */
function sandbox(): string {
    const root = mkdtempSync(join(tmpdir(), "parax-build-idem-"));
    sandboxes.push(root);
    // model-overlays 也要拷：gen-model-overlay 从仓根读它，缺了 13 个带开场白的技能会渲染成另一份产物。
    for (const dir of ["scripts", "hosts", "skills", "model-overlays"]) {
        cpSync(join(ROOT, dir), join(root, dir), {recursive: true});
    }
    return root;
}

function runBuild(root: string): void {
    const result = Bun.spawnSync(["bun", join(root, "scripts", "gen-skill-docs.ts")], {
        cwd: root,
        env: {...process.env, CLAUDE_PLUGIN_ROOT: "/tmp/unrelated-plugin"},
        stdout: "pipe",
        stderr: "pipe",
    });
    expect(result.exitCode, result.stderr.toString()).toBe(0);
}

/** 全部生成产物：19 份骨架 + 每个分段目录下的渲染文件。 */
function snapshot(root: string): Map<string, string> {
    const files = new Set<string>();
    for (const template of new Bun.Glob("skills/**/*.md.tmpl").scanSync({cwd: root})) {
        files.add(template.slice(0, -".tmpl".length));
    }
    const out = new Map<string, string>();
    for (const file of [...files].sort()) {
        out.set(file, readFileSync(join(root, file), "utf8"));
    }
    return out;
}

describe("构建幂等", () => {
    test("连续两次构建字节一致，且不烤入当前插件会话路径", () => {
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

    test("产物与真实工作区一致，说明提交的是当前模板重建出来的", () => {
        const root = sandbox();
        runBuild(root);
        const drift = [...snapshot(root)]
            .filter(([file, content]) => readFileSync(join(ROOT, file), "utf8") !== content)
            .map(([file]) => file);
        expect(drift).toEqual([]);
    }, 120_000);

    test("frontmatter 里合法出现 --- 时生成头不会插进 YAML 中间", () => {
        const root = sandbox();
        const dir = join(root, "skills", "zz-idem-frontmatter");
        cpSync(join(ROOT, "skills", "bdd"), dir, {recursive: true});
        writeFileSync(join(dir, "SKILL.md.tmpl"),
            "---\nname: zz-idem-frontmatter\ndescription: |\n  First line --- second line.\nallowed-tools:\n  - Read\npreamble-tier: 1\n---\n\n{{PREAMBLE}}\n");
        runBuild(root);
        const out = readFileSync(join(dir, "SKILL.md"), "utf8");
        const [, frontmatter] = out.split(/^---[ \t]*$/m, 2);
        expect(frontmatter).toContain("allowed-tools");
        expect(frontmatter).not.toContain("AUTO-GENERATED");
        expect(out.indexOf("AUTO-GENERATED")).toBeGreaterThan(out.indexOf("allowed-tools"));
    }, 120_000);
});
