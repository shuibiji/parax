/**
 * @fileoverview 验证重复执行与安全边界守卫在被移除后会触发真实测试失败
 */
import {afterAll, beforeAll, describe, expect, test} from "bun:test";
import {
    cpSync,
    existsSync,
    mkdtempSync,
    mkdirSync,
    readFileSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {dirname, join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const sandbox = mkdtempSync(join(tmpdir(), "parax-repeatability-mutation-"));

const COPY_PATHS = [
    "assets",
    "bin",
    "docs",
    "hosts",
    "hooks",
    "lib",
    "model-overlays",
    "scripts",
    "skills",
    "test",
    "CHANGELOG.md",
    "VERSION",
    "eslint.config.mjs",
    "llms.txt",
    "package.json",
    "setup.ts",
    "tsconfig.json",
] as const;

/**
 * 复制测试运行所需的仓库文件
 */
function copyFixture(): void {
    for (const relative of COPY_PATHS) {
        const source = join(ROOT, relative);
        const target = join(sandbox, relative);
        mkdirSync(dirname(target), {recursive: true});
        cpSync(source, target, {recursive: true});
    }
    const dependencies = join(ROOT, "node_modules");
    if (existsSync(dependencies)) {
        symlinkSync(dependencies, join(sandbox, "node_modules"), "dir");
    }
}

/**
 * 在隔离仓库运行指定测试
 * @param files 测试文件列表
 * @returns 退出码和完整输出
 */
function runTests(files: readonly string[]): {exitCode: number; output: string} {
    const result = Bun.spawnSync(["bun", "test", ...files], {
        cwd: sandbox,
        env: {
            ...process.env,
            HOME: join(sandbox, "home"),
            PARAX_STATE_ROOT: join(sandbox, "state"),
        },
        stdout: "pipe",
        stderr: "pipe",
    });
    return {
        exitCode: result.exitCode,
        output: `${result.stdout.toString()}\n${result.stderr.toString()}`,
    };
}

/**
 * 应用一次唯一源码变异并确认目标测试失败
 * @param relative 源码相对路径
 * @param anchor 唯一原始片段
 * @param replacement 变异片段
 * @param tests 可观测该变异的测试
 */
function expectMutationFailure(
    relative: string,
    anchor: string,
    replacement: string,
    tests: readonly string[],
): void {
    const path = join(sandbox, relative);
    const original = readFileSync(path, "utf8");
    expect(original.split(anchor), `${relative} mutation anchor`).toHaveLength(2);
    const changed = original.replace(anchor, replacement);
    expect(changed).not.toBe(original);
    writeFileSync(path, changed);
    expect(readFileSync(path, "utf8")).toBe(changed);
    try {
        const result = runTests(tests);
        expect(result.exitCode, result.output).not.toBe(0);
    } finally {
        writeFileSync(path, original);
        expect(readFileSync(path, "utf8")).toBe(original);
    }
}

beforeAll(copyFixture);
afterAll(() => rmSync(sandbox, {recursive: true, force: true}));

describe("repeatability mutation guards", () => {
    test("each load-bearing guard reaches a failing production test", () => {
        const baseline = runTests([
            "test/routing-probe.test.ts",
            "test/routing-write.test.ts",
            "test/branch-policy.test.ts",
            "test/setup-cli-profiles.test.ts",
            "test/qa-artifact.test.ts",
            "test/design-artifact.test.ts",
            "test/design-finalized.test.ts",
        ]);
        expect(baseline.exitCode, baseline.output).toBe(0);

        expectMutationFailure(
            "bin/parax-preamble-start.ts",
            'result.effective ? "yes" : "no"',
            'result.effective ? "yes" : "yes"',
            ["test/routing-probe.test.ts"],
        );
        expectMutationFailure(
            "lib/routing-write.ts",
            "    if (existing !== null && existing.includes(ROUTING_HEADING)) {",
            "        if (false) {",
            ["test/routing-write.test.ts"],
        );
        expectMutationFailure(
            "lib/branch-policy.ts",
            "    return branch === base || patterns.some((pattern) => branchMatchesPattern(branch, pattern));",
            "    return branch === base;",
            ["test/branch-policy.test.ts"],
        );
        expectMutationFailure(
            "setup.ts",
            "        if (newer) {",
            "        if (false) {",
            ["test/setup-cli-profiles.test.ts"],
        );
        expectMutationFailure(
            "lib/qa-artifact.ts",
            "        if (JSON.stringify(existing) === JSON.stringify(record)) {\n            return run;\n        }",
            "        if (false) {\n            return run;\n        }",
            ["test/qa-artifact.test.ts"],
        );
        expectMutationFailure(
            "lib/design-artifact.ts",
            "        writeFileAtomic(path, `${JSON.stringify(approval, null, 2)}\\n`);",
            "        if (!lstatSync(path, {throwIfNoEntry: false})) writeFileAtomic(path, `${JSON.stringify(approval, null, 2)}\\n`);",
            ["test/design-artifact.test.ts"],
        );
        expectMutationFailure(
            "lib/design-finalized.ts",
            "        writeFileAtomic(htmlFile, content);\n        writeFileAtomic(path, `${JSON.stringify(metadata, null, 2)}\\n`);",
            "        if (!lstatSync(path, {throwIfNoEntry: false})) {\n            writeFileAtomic(htmlFile, content);\n            writeFileAtomic(path, `${JSON.stringify(metadata, null, 2)}\\n`);\n        }",
            ["test/design-finalized.test.ts"],
        );
    }, 120_000);
});
