/**
 * @fileoverview 验证 Review 质量分公式、范围声明和双消费方接线
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {setupSkillFixture} from "./helpers/e2e-fixture.ts";
import {genReviewParallelChecklists} from "../scripts/resolvers/gen-review-parallel-checklists.ts";

const ROOT = join(import.meta.dir, "..");

/**
 * 读取仓库文件
 * @param relativePath 仓库相对路径
 * @returns 文件内容
 */
const read = (relativePath: string): string => {
    return readFileSync(join(ROOT, relativePath), "utf8");
};

const reviewProse = genReviewParallelChecklists("review");
const shipProse = genReviewParallelChecklists("ship");

interface Formula {
    floor: number;
    base: number;
    criticalWeight: number;
    infoWeight: number;
}

const FORMULA_RE =
    /quality_score = max\((\d+(?:\.\d+)?), (\d+(?:\.\d+)?) - \(critical_count \* (\d+(?:\.\d+)?) \+ informational_count \* (\d+(?:\.\d+)?)\)\)/;

/**
 * 从评审散文中解析质量分公式
 * @param text 评审散文
 * @returns 公式常数或未匹配状态
 */
function parseFormula(text: string): Formula | undefined {
    const match = FORMULA_RE.exec(text);
    return match === null ? undefined : {
        floor: Number(match[1]),
        base: Number(match[2]),
        criticalWeight: Number(match[3]),
        infoWeight: Number(match[4]),
    };
}

describe("quality-score formula constants", () => {
    test("uses base 10, weights 2 and 0.5, and floor 0", () => {
        const formula = parseFormula(reviewProse)!;
        expect(formula, "Quality-score formula is missing or malformed").toBeDefined();
        expect(formula.base, "Score base changed").toBe(10);
        expect(formula.criticalWeight, "CRITICAL weight changed").toBe(2);
        expect(formula.infoWeight, "INFORMATIONAL weight changed").toBe(0.5);
        expect(formula.floor, "Score floor changed").toBe(0);
    });

    test("keeps prose explanation aligned with formula constants", () => {
        const formula = parseFormula(reviewProse)!;
        expect(reviewProse).toContain(`Each CRITICAL subtracts ${formula.criticalWeight}`);
        expect(reviewProse).toContain(`each INFORMATIONAL subtracts ${formula.infoWeight}`);
        expect(reviewProse).toContain(`Cap at ${formula.base}`);
    });
});

describe("quality-score declared range", () => {
    test("the strict writer accepts both formula endpoints and rejects scores outside them", () => {
        const {floor, base} = parseFormula(reviewProse)!;
        const fx = setupSkillFixture({repoRoot: ROOT, skillName: "review"});
        try {
            for (const value of [floor - 0.5, floor, base, base + 0.5]) {
                const receipt = Bun.spawnSync([process.execPath, join(ROOT, "bin/parax-review-log.ts"), "write"], {
                    cwd: fx.root, env: {...process.env, HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax")},
                    stdin: Buffer.from(JSON.stringify({type: "review", plan: "none", status: "clean", issues_found: 0,
                        critical: 0, informational: 0, quality_score: value})), stdout: "pipe", stderr: "pipe",
                });
                if (value < floor || value > base) {
                    expect(receipt.exitCode).not.toBe(0);
                    expect(receipt.stderr.toString()).toContain("quality_score must be a number in [0, 10]");
                } else {
                    expect(receipt.exitCode, receipt.stderr.toString()).toBe(0);
                    expect(JSON.parse(receipt.stdout.toString()).records).toMatchObject([{quality_score: value}]);
                }
            }
        } finally {
            fx.cleanup();
        }
    });
});

describe("quality-score finding scope", () => {
    test("excludes findings from other review sources", () => {
        expect(reviewProse).toMatch(/from THIS checklist round's merged non-advisory findings ONLY/);
        expect(reviewProse).toMatch(/they feed Fix-First and the verdict gate, never\s*this score/);
        expect(reviewProse).toMatch(/The critical pass, gap sweep, completion-audit, and adversarial review\s+are separate sources/);
    });

    test("uses 10.0 when no checklist round ran", () => {
        expect(reviewProse).toMatch(/\*\*No checklist round ran\*\*/);
        expect(reviewProse).toMatch(/→ `quality_score = 10\.0`/);
    });

    test("records the result in the review ledger", () => {
        expect(reviewProse)
            .toMatch(/Record this in the review ledger record's `quality_score` field/);
    });
});

describe("quality-score consumers", () => {
    test("uses identical constants in Review and Ship", () => {
        const review = parseFormula(reviewProse)!;
        const ship = parseFormula(shipProse);
        expect(ship, "Ship quality-score formula is missing").toBeDefined();
        expect(ship, "Review and Ship formula constants differ").toEqual(review);
    });

    test("includes the formula in both generated products", () => {
        for (const relativePath of [
            "skills/review/sections/quality-checks.md",
            "skills/ship/sections/pre-merge-review.md",
        ]) {
            expect(parseFormula(read(relativePath)), `${relativePath} is missing the quality-score formula`)
                .toEqual({floor: 0, base: 10, criticalWeight: 2, infoWeight: 0.5});
        }
    });

    test("Review takes the checklist score and Ship records it in the ledger", () => {
        const review = read("skills/review/SKILL.md");
        expect(review).toContain("Use `quality_score` from the checklist round only");
        expect(read("skills/ship/sections/pre-merge-review.md")).toMatch(/"quality_score":SCORE.*parax-review-log\.ts"? write/);
    });
});
