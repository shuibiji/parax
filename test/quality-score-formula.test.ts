/**
 * @fileoverview 验证评审质量分公式、范围与消费方一致性
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {genReviewParallelChecklists} from "../scripts/resolvers/gen-review-parallel-checklists.ts";

const ROOT = join(import.meta.dir, "..");
const read = (relativePath: string): string => readFileSync(join(ROOT, relativePath), "utf8");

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

/**
 * 按解析出的常数计算质量分
 * @param formula 质量分公式
 * @param critical 严重发现数量
 * @param info 提示发现数量
 */
function score(formula: Formula, critical: number, info: number): number {
    return Math.max(
        formula.floor,
        formula.base - (critical * formula.criticalWeight + info * formula.infoWeight),
    );
}

describe("quality-score formula constants", () => {
    test("the formula can be parsed", () => {
        expect(parseFormula(reviewProse), "Quality-score formula is missing or malformed").toBeDefined();
    });

    test("base, weights, and floor retain their values", () => {
        const formula = parseFormula(reviewProse)!;
        expect(formula.base, "Full-score base changed").toBe(10);
        expect(formula.criticalWeight, "Critical finding weight changed").toBe(2);
        expect(formula.infoWeight, "Informational finding weight changed").toBe(0.5);
        expect(formula.floor, "Score floor changed").toBe(0);
    });

    test("critical findings deduct more than informational findings", () => {
        const formula = parseFormula(reviewProse)!;
        expect(formula.criticalWeight).toBeGreaterThan(formula.infoWeight);
    });

    test("the prose explanation matches the formula constants", () => {
        const formula = parseFormula(reviewProse)!;
        expect(reviewProse).toContain(`Each CRITICAL subtracts ${formula.criticalWeight}`);
        expect(reviewProse).toContain(`each INFORMATIONAL subtracts ${formula.infoWeight}`);
        expect(reviewProse).toContain(`Cap at ${formula.base}`);
    });
});

describe("quality-score calculations", () => {
    const formula = (): Formula => parseFormula(reviewProse)!;

    test("zero findings receive full score", () => {
        expect(score(formula(), 0, 0)).toBe(10);
    });

    test("one critical and two informational findings use their weights", () => {
        expect(score(formula(), 1, 0)).toBe(8);
        expect(score(formula(), 0, 2)).toBe(9);
    });

    test("mixed findings combine their deductions", () => {
        expect(score(formula(), 1, 2)).toBe(7);
    });

    test("scores stop at the floor", () => {
        expect(score(formula(), 5, 0)).toBe(0);
        expect(score(formula(), 20, 0)).toBe(0);
    });

    test("scores never exceed the base", () => {
        for (let critical = 0; critical <= 6; critical += 1) {
            for (let info = 0; info <= 6; info += 1) {
                expect(score(formula(), critical, info)).toBeLessThanOrEqual(formula().base);
            }
        }
    });
});

describe("declared score range", () => {
    test("the ledger range can be parsed", () => {
        const match = /`quality_score` is the PR quality score \((\d+)-(\d+)\)/.exec(read("skills/review/SKILL.md"));
        expect(match, "Ledger score range is missing").not.toBeNull();
    });

    test("declared endpoints match the formula", () => {
        const formula = parseFormula(reviewProse)!;
        const match = /`quality_score` is the PR quality score \((\d+)-(\d+)\)/.exec(read("skills/review/SKILL.md"))!;
        expect(
            Number(match[1]),
            `Declared floor ${match[1]} differs from the score ${score(formula, 5, 0)} produced by five critical findings`,
        ).toBe(formula.floor);
        expect(Number(match[2]), "Declared ceiling differs from the formula base").toBe(formula.base);
    });

    test("every calculated score stays inside the declared range", () => {
        const formula = parseFormula(reviewProse)!;
        const match = /`quality_score` is the PR quality score \((\d+)-(\d+)\)/.exec(read("skills/review/SKILL.md"))!;
        const [low, high] = [Number(match[1]), Number(match[2])];
        for (let critical = 0; critical <= 10; critical += 1) {
            for (let info = 0; info <= 10; info += 1) {
                const result = score(formula, critical, info);
                expect(
                    result,
                    `${critical} critical + ${info} informational = ${result}, outside ${low}-${high}`,
                ).toBeGreaterThanOrEqual(low);
                expect(result).toBeLessThanOrEqual(high);
            }
        }
    });
});

describe("score input scope", () => {
    test("findings from other sources do not enter the score", () => {
        expect(reviewProse).toMatch(/from THIS checklist round's merged findings ONLY/);
        for (const source of ["critical pass", "gap sweep", "scope-drift", "completion-audit", "adversarial"]) {
            expect(reviewProse, `Independent source is not named: ${source}`).toContain(source);
        }
        expect(reviewProse).toMatch(/they feed Fix-First and the verdict gate, never\s*this score/);
    });

    test("a skipped checklist round receives 10.0", () => {
        expect(reviewProse).toMatch(/\*\*No checklist round ran\*\*/);
        expect(reviewProse).toMatch(/→ `quality_score = 10\.0`/);
    });

    test("the calculated score is written to the ledger", () => {
        expect(reviewProse).toMatch(/Record this in the review ledger record's `quality_score` field/);
    });
});

describe("review and ship consumers", () => {
    test("review and ship use the same formula constants", () => {
        const reviewFormula = parseFormula(reviewProse)!;
        const shipFormula = parseFormula(shipProse);
        expect(shipFormula, "Ship quality-score formula is missing").toBeDefined();
        expect(shipFormula, "Review and ship use different formula constants").toEqual(reviewFormula);
    });

    test("both generated artifacts contain the formula", () => {
        for (const relativePath of ["skills/review/SKILL.md", "skills/ship/sections/pre-merge-review.md"]) {
            expect(read(relativePath), `${relativePath} has no quality-score formula`).toMatch(FORMULA_RE);
        }
    });

    test("both ledger writes include quality_score", () => {
        for (const relativePath of ["skills/review/SKILL.md", "skills/ship/sections/pre-merge-review.md"]) {
            expect(read(relativePath), `${relativePath} ledger JSON has no quality_score`).toMatch(/"quality_score":/);
        }
    });

    test("the report displays the stored score", () => {
        expect(read("scripts/resolvers/gen-plan-file-review-report.ts"))
            .toMatch(/quality \{quality_score\}\/10/);
    });
});
