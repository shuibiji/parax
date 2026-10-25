/**
 * @fileoverview 通过隔离变异验证 TODOS 规则的真实产物接线
 */
import {afterAll, describe, expect, test} from "bun:test";
import {cpSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname, join} from "node:path";

// 仓库根目录与隔离变异目录
const ROOT = join(import.meta.dir, "..");
const sandbox = mkdtempSync(join(tmpdir(), "parax-todos-mutation-"));

/**
 * 复制变异测试所需的仓库路径
 * @param relative 仓库内相对路径
 */
function copy(relative: string): void {
    const source = join(ROOT, relative);
    const target = join(sandbox, relative);
    mkdirSync(dirname(target), {recursive: true});
    cpSync(source, target, {recursive: true});
}

for (const relative of [
    "bin",
    "docs",
    "hosts",
    "lib",
    "model-overlays",
    "scripts",
    "skills",
    "test",
    "package.json",
    "tsconfig.json",
    "eslint.config.mjs",
    "llms.txt",
]) {
    copy(relative);
}

/**
 * 在隔离目录中执行命令
 * @param args 命令及参数
 * @param env 环境变量覆盖值
 * @returns 退出码和完整输出
 */
function run(args: string[], env: Record<string, string> = {}): {code: number; output: string} {
    const result = Bun.spawnSync(args, {
        cwd: sandbox,
        stdout: "pipe",
        stderr: "pipe",
        env: {...process.env, ...env},
    });
    return {
        code: result.exitCode ?? -1,
        output: `${result.stdout.toString()}\n${result.stderr.toString()}`,
    };
}

/**
 * 应用并回读一处源码变异
 * @param relative 目标相对路径
 * @param anchor 唯一替换锚点
 * @param replacement 替换正文
 * @returns 变异前的原始正文
 */
function mutate(relative: string, anchor: string, replacement: string): string {
    const path = join(sandbox, relative);
    const original = readFileSync(path, "utf8");
    expect(original.split(anchor)).toHaveLength(2);
    const changed = original.replace(anchor, replacement);
    expect(changed).not.toBe(original);
    writeFileSync(path, changed);
    expect(readFileSync(path, "utf8")).toBe(changed);
    return original;
}

/**
 * 恢复并回读一份变异文件
 * @param relative 目标相对路径
 * @param original 原始正文
 */
function restore(relative: string, original: string): void {
    writeFileSync(join(sandbox, relative), original);
    expect(readFileSync(join(sandbox, relative), "utf8")).toBe(original);
}

/**
 * 为两个宿主重建 Skill 产物
 */
function buildBoth(): void {
    const claude = run(["bun", "scripts/gen-skill-docs.ts"], {PARAX_HOST: "claude"});
    expect(claude.code, claude.output).toBe(0);
    const codex = run(["bun", "scripts/gen-skill-docs.ts"], {PARAX_HOST: "codex", PARAX_GENERATED_ROOT: sandbox});
    expect(codex.code, codex.output).toBe(0);
}

buildBoth();

afterAll(() => rmSync(sandbox, {recursive: true, force: true}));

describe("TODOS mutation guards", () => {
    test("removing any load-bearing branch makes its real guard fail", () => {
        const baseline = run([
            "bun", "test",
            "test/todos-policy.test.ts",
            "test/todos-artifact.test.ts",
            "test/todos-skill-matrix.test.ts",
            "test/todos-prose-commands.test.ts",
        ]);
        expect(baseline.code, baseline.output).toBe(0);

        const policyFile = "scripts/resolvers/gen-todos-policy.ts";
        const addAnchor = "Then run:\n\n\\`\\`\\`bash\nbun \\${PARAX_ROOT}/bin/parax-todos.ts add \"$TODO_INPUT\"\n\\`\\`\\`";
        const originalPolicy = mutate(
            policyFile,
            addAnchor,
            "Then run:\n\n\\`\\`\\`bash\ntrue # canonical add branch removed\n\\`\\`\\`",
        );
        buildBoth();
        const mutatedClaude = readFileSync(join(sandbox, "skills/autoplan/SKILL.md"), "utf8");
        const mutatedCodex = readFileSync(join(sandbox, ".agents/skills/parax-autoplan/SKILL.md"), "utf8");
        expect(mutatedClaude).not.toContain('parax-todos.ts add "$TODO_INPUT"');
        expect(mutatedCodex).not.toContain('parax-todos.ts add "$TODO_INPUT"');
        const missingAdd = run(["bun", "test", "test/todos-policy.test.ts", "test/todos-prose-commands.test.ts"]);
        expect(missingAdd.code, missingAdd.output).not.toBe(0);
        restore(policyFile, originalPolicy);
        buildBoth();

        const uncertainAnchor = "uncertain items stay open.";
        const originalUncertain = mutate(policyFile, uncertainAnchor, "uncertain items are completed automatically.");
        const missingUncertain = run(["bun", "test", "test/todos-policy.test.ts"]);
        expect(missingUncertain.code, missingUncertain.output).not.toBe(0);
        restore(policyFile, originalUncertain);

        const artifactFile = "lib/todos-artifact.ts";
        const dedupAnchor = "const existing = parsed.items.find((item) => item.id === id);";
        const originalArtifact = mutate(artifactFile, dedupAnchor, "const existing = undefined;");
        const missingDedup = run(["bun", "test", "test/todos-artifact.test.ts"]);
        expect(missingDedup.code, missingDedup.output).not.toBe(0);
        restore(artifactFile, originalArtifact);

        const consumerTemplate = "skills/autoplan/SKILL.md.tmpl";
        const wiringAnchor = "{{TODOS_POLICY:add}}";
        const originalTemplate = mutate(consumerTemplate, wiringAnchor, "TODO policy wiring removed");
        buildBoth();
        expect(readFileSync(join(sandbox, "skills/autoplan/SKILL.md"), "utf8"))
            .not.toContain('parax-todos.ts add "$TODO_INPUT"');
        expect(readFileSync(join(sandbox, ".agents/skills/parax-autoplan/SKILL.md"), "utf8"))
            .not.toContain('parax-todos.ts add "$TODO_INPUT"');
        const missingWiring = run(["bun", "test", "test/todos-skill-matrix.test.ts", "test/todos-prose-commands.test.ts"]);
        expect(missingWiring.code, missingWiring.output).not.toBe(0);
        restore(consumerTemplate, originalTemplate);
        buildBoth();

        const recovered = run([
            "bun", "test",
            "test/todos-policy.test.ts",
            "test/todos-artifact.test.ts",
            "test/todos-skill-matrix.test.ts",
            "test/todos-prose-commands.test.ts",
        ]);
        expect(recovered.code, recovered.output).toBe(0);
    }, 60_000);
});
