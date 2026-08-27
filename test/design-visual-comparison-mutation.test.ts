/**
 * @fileoverview 验证视觉比较边界的反向变异守卫
 */
// Tier: gate · Cost: free · Method: mutate a copied production module and run the real comparison tests against it.
import {afterEach, describe, expect, test} from "bun:test";
import {copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const roots: string[] = [];

afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

/**
 * 运行一份视觉比较源码变异
 * @param anchor 原始源码锚点
 * @param replacement 变异后的源码
 * @returns 失败测试的完整输出
 */
function mutatedTest(anchor: string, replacement: string): string {
    const root = mkdtempSync(join(tmpdir(), "parax-visual-mutation-"));
    roots.push(root);
    cpSync(join(ROOT, "lib"), join(root, "lib"), {recursive: true});
    mkdirSync(join(root, "test"));
    copyFileSync(
        join(ROOT, "test", "design-visual-comparison.test.ts"),
        join(root, "test", "design-visual-comparison.test.ts"),
    );
    const sourcePath = join(root, "lib", "design-visual-comparison.ts");
    const source = readFileSync(sourcePath, "utf8");
    expect(source.split(anchor)).toHaveLength(2);
    const mutated = source.replace(anchor, replacement);
    expect(mutated).not.toBe(source);
    expect(mutated).toContain(replacement);
    writeFileSync(sourcePath, mutated);
    const result = Bun.spawnSync([process.execPath, "test", join(root, "test", "design-visual-comparison.test.ts")], {
        stdout: "pipe",
        stderr: "pipe",
    });
    expect(result.exitCode).not.toBe(0);
    return `${result.stdout?.toString() ?? ""}\n${result.stderr?.toString() ?? ""}`;
}

describe("visual comparison mutation guards", () => {
    test("the score boundary test bites when 69 is allowed to pass", () => {
        const output = mutatedTest(
            "analysis.matchScore >= 70",
            "analysis.matchScore >= 0",
        );
        expect(output).toContain("FAIL");
    });

    test("the high-severity test bites when high differences stop blocking", () => {
        const output = mutatedTest(
            "const hasBlockingDifference = analysis.differences.some(",
            "const hasBlockingDifference = false && analysis.differences.some(",
        );
        expect(output).toContain("FAIL");
    });

    test("the target-integrity test bites when the target hash comparison is removed", () => {
        const output = mutatedTest(
            "metadata.sha256 !== item.targetSha256",
            "false",
        );
        expect(output).toMatch(/throw|tamper|fail/i);
    });
});
