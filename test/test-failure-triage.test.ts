/**
 * @fileoverview 验证测试失败的归属分类和处置顺序
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {genTestFailureTriage} from "../scripts/resolvers/gen-test-failure-triage.ts";

const ROOT = join(import.meta.dir, "..");
const output = genTestFailureTriage();

describe("test failure triage order", () => {
    test("classifies failures before handling either category", () => {
        const t1 = output.indexOf("T1 — Classify each failure");
        const t2 = output.indexOf("T2 — Handle in-branch failures");
        const t3 = output.indexOf("T3 — Handle pre-existing failures");
        for (const [name, index] of [["T1", t1], ["T2", t2], ["T3", t3]] as const) {
            expect(index, `${name} section is missing`).toBeGreaterThan(-1);
        }
        expect(t1).toBeLessThan(t2);
        expect(t2).toBeLessThan(t3);
    });
});

describe("uncertain failures remain in branch scope", () => {
    test("requires confidence before classifying a failure as pre-existing", () => {
        expect(output).toMatch(/Only classify as pre-existing when you are confident/);
    });

    test("explains the asymmetric cost of a loose classification", () => {
        expect(output, "Asymmetric failure cost is missing").toMatch(/a broken test ship/);
    });
});

describe("an unknown file list differs from an empty file list", () => {
    test("falls back from the remote base to the local base", () => {
        expect(output).toMatch(/merge-base origin\/<base> HEAD/);
        expect(output, "Local base fallback is missing").toMatch(/merge-base <base> HEAD/);
    });

    test("uses BASE_UNRESOLVED only after both base lookups fail", () => {
        expect(output).toContain("BASE_UNRESOLVED");
    });

    test("classifies every failure as in-branch when the file list is unknown", () => {
        expect(output).toMatch(/unknown list clears nothing/);
        expect(output).toMatch(/classify every failure as in-branch/);
    });

    test("prohibits a git diff HEAD fallback and explains why", () => {
        const source = readFileSync(
            join(ROOT, "scripts/resolvers/gen-test-failure-triage.ts"),
            "utf8",
        );
        // 这些中文字符串专门验证生成器中的中文源码注释
        expect(source, "HEAD fallback warning comment is missing").toContain("不能再退一层去比");
        expect(source, "HEAD fallback rationale is missing").toContain("我有什么还没提交");
        expect(source).toMatch(/"未知"和"空"必须分开/);
    });
});

describe("failure category handling", () => {
    test("stops for in-branch failures", () => {
        const t2 = output.slice(
            output.indexOf("T2 — Handle in-branch failures"),
            output.indexOf("T3 — Handle pre-existing failures"),
        );
        expect(t2).toContain("**STOP.**");
        expect(t2).toMatch(/do not proceed/);
    });

    test("offers three choices for pre-existing failures", () => {
        const t3 = output.slice(output.indexOf("T3 — Handle pre-existing failures"));
        expect(t3).toMatch(/pre-existing test failures — not from your changes/);
        expect(t3, "Fix option is missing").toMatch(/fix/i);
        expect(t3, "TODO option is missing").toMatch(/TODO/);
        expect(t3, "Continue option is missing").toMatch(/non-blocking|continue/i);
    });

    test("does not block release for a pre-existing failure", () => {
        expect(output).toMatch(/treat the pre-existing failure as non-blocking/);
    });
});

describe("triage consumers share one generated contract", () => {
    const sites = [
        ["implement", "skills/implement/SKILL.md"],
        ["review", "skills/review/SKILL.md"],
        ["ship", "skills/ship/sections/tests.md"],
    ] as const;

    test("includes all three steps in every product", () => {
        for (const [name, relativePath] of sites) {
            const text = readFileSync(join(ROOT, relativePath), "utf8");
            for (const anchor of [
                "T1 — Classify each failure",
                "T2 — Handle in-branch failures",
                "T3 — Handle pre-existing failures",
            ]) {
                expect(text, `${name} lacks ${anchor}`).toContain(anchor);
            }
        }
    });

    test("keeps the three products byte-identical", () => {
        const sections = sites.map(([, relativePath]) => {
            const text = readFileSync(join(ROOT, relativePath), "utf8");
            const from = text.indexOf("T1 — Classify each failure");
            const to = text.indexOf("T3 — Handle pre-existing failures");
            return text.slice(from, to);
        });
        expect(sections[1], "Review triage differs from Implement").toBe(sections[0]!);
        expect(sections[2], "Ship triage differs from Implement").toBe(sections[0]!);
    });

    test("keeps the generator consumer list aligned with wiring", () => {
        const source = readFileSync(
            join(ROOT, "scripts/resolvers/gen-test-failure-triage.ts"),
            "utf8",
        );
        for (const [name] of sites) {
            expect(source, `Generator consumer list lacks ${name}`)
                .toMatch(new RegExp(`- ${name}\\b`));
        }
    });
});
