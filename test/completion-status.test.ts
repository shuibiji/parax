/**
 * @fileoverview 验证完成度命令的读数、明细和汇总
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {spawnSync} from "node:child_process";
import {copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const cli = "scripts/completion-status.ts";
const registry = "test/helpers/resolver-coverage-registry.ts";
const trackedScript = `scripts/${["test", "select"].join("-")}.ts`;

/**
 * 运行指定仓库的看板并读取标准输出
 * @param root 仓库根目录
 * @param args 看板命令参数
 */
function runBoard(root: string, ...args: string[]): string {
    const result = spawnSync(process.execPath, [join(root, cli), ...args], {cwd: root, encoding: "utf8"});
    expect(result.status, result.stderr).toBe(0);
    expect(result.stderr).toBe("");
    return result.stdout;
}

describe("completion status with fixture inputs", () => {
    let root: string;

    beforeEach(() => {
        root = mkdtempSync(join(tmpdir(), "parax-completion-"));
        for (const dir of ["scripts", "test/helpers", "skills"]) {
            mkdirSync(join(root, dir), {recursive: true});
        }
        for (const file of [cli, "test/helpers/completion-board.ts"]) {
            copyFileSync(join(ROOT, file), join(root, file));
        }
        writeFileSync(join(root, registry), "export const RESOLVER_COVERAGE = [];\n");
    });

    afterEach(() => {
        rmSync(root, {recursive: true, force: true});
    });

    /**
     * 写入看板统计的用例、Skill 和脚本引用
     * @param cases 付费用例数量
     * @param skills 有说明文件的 Skill 数量
     * @param guarded 测试是否引用待查脚本
     */
    function seed(cases: number, skills: number, guarded = true): void {
        writeFileSync(join(root, "test/skill-e2e-sample.test.ts"), 'test("sample", () => {});\n'.repeat(cases));
        for (let index = 0; index < skills; index++) {
            const dir = join(root, "skills", `sample-${index}`);
            mkdirSync(dir);
            writeFileSync(join(dir, "SKILL.md"), "# Sample\n");
        }
        if (guarded) {
            writeFileSync(join(root, "test/script.test.ts"), `const script = "${trackedScript}";\n`);
        }
    }

    test.each([
        [149, 54, "✔", "2.76", "All dimensions complete."],
        [0, 1, "·", "0.00", "Paid-case density is below target."],
        [1, 2, "·", "0.50", "Paid-case density is below target."],
        [80, 29, "·", "2.76", "Paid-case density is below target."],
        [81, 29, "✔", "2.79", "All dimensions complete."],
    ] as const)("reports paid-case density for a case count of %i and a Skill count of %i", (cases, skills, mark, value, summary) => {
        seed(cases, skills);
        const lines = runBoard(root).trimEnd().split("\n");
        expect(lines.filter((line) => /^[✔·] /.test(line)).map((line) => line.replace(/\s+/g, " "))).toEqual([
            "✔ Resolvers without guards 0 → 0",
            "✔ Resolvers without an upstream comparison 0 → 0",
            "✔ Scripts without guards 0 → 0",
            `${mark} Paid cases per Skill ${value} ≥ 2.76`,
        ]);
        const caseUnit = cases === 1 ? "case" : "cases";
        const skillUnit = skills === 1 ? "Skill" : "Skills";
        expect(lines).toContain(`  ${cases} ${caseUnit} in test/skill-e2e-*.test.ts divided by ${skills} ${skillUnit}`);
        expect(lines.at(-1)).toBe(summary);
    });

    test("counts one remaining item and shows its path only with --items", () => {
        seed(3, 1, false);
        const overview = runBoard(root);
        expect(overview.trimEnd().split("\n").at(-1)).toBe("1 item remaining (use --items for details)");
        expect(overview).not.toContain(trackedScript);
        const details = runBoard(root, "--items");
        expect(details.split("\n")).toContain(`    ${trackedScript}`);
        expect(details.trimEnd().split("\n").at(-1)).toBe("1 item remaining");
    });

    test("counts only listed items when the density and all three backlogs miss their targets", () => {
        seed(0, 1, false);
        writeFileSync(
            join(root, registry),
            `export const RESOLVER_COVERAGE = [
                {file: "unguarded.ts", guards: [], upstream: "compared"},
                {file: "uncompared.ts", guards: ["test/guard.test.ts"], upstream: "unknown"},
            ];\n`,
        );
        const output = runBoard(root, "--items");
        const details = output.split("\n").filter((line) => /^(?:· |    )/.test(line));
        expect(details.map((line) => line.trim().replace(/\s+/g, " "))).toEqual([
            "· Resolvers without guards 1 → 0", "unguarded.ts",
            "· Resolvers without an upstream comparison 1 → 0", "uncompared.ts",
            "· Scripts without guards 1 → 0", trackedScript,
            "· Paid cases per Skill 0.00 ≥ 2.76",
        ]);
        expect(output.trimEnd().split("\n").at(-1)).toBe("3 items remaining");
    });
});

test("prints the completion board for the real repository", () => {
    const output = runBoard(ROOT);
    expect(output).toContain("\nCompletion board\n");
    expect(output).toMatch(/^[✔·] Paid cases per Skill\s+\d+\.\d{2}\s+≥ 2\.76$/m);
});
