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

/**
 * 按解析出的常数计算质量分
 * @param formula 公式常数
 * @param critical CRITICAL 数量
 * @param info INFORMATIONAL 数量
 * @returns 质量分
 */
function score(formula: Formula, critical: number, info: number): number {
    return Math.max(
        formula.floor,
        formula.base - (critical * formula.criticalWeight + info * formula.infoWeight),
    );
}

describe("quality-score formula constants", () => {
    test("parses the formula", () => {
        expect(parseFormula(reviewProse), "Quality-score formula is missing or malformed")
            .toBeDefined();
    });

    test("uses base 10, weights 2 and 0.5, and floor 0", () => {
        const formula = parseFormula(reviewProse)!;
        expect(formula.base, "Score base changed").toBe(10);
        expect(formula.criticalWeight, "CRITICAL weight changed").toBe(2);
        expect(formula.infoWeight, "INFORMATIONAL weight changed").toBe(0.5);
        expect(formula.floor, "Score floor changed").toBe(0);
    });

    test("penalizes CRITICAL more than INFORMATIONAL", () => {
        const formula = parseFormula(reviewProse)!;
        expect(formula.criticalWeight).toBeGreaterThan(formula.infoWeight);
    });

    test("keeps prose explanation aligned with formula constants", () => {
        const formula = parseFormula(reviewProse)!;
        expect(reviewProse).toContain(`Each CRITICAL subtracts ${formula.criticalWeight}`);
        expect(reviewProse).toContain(`each INFORMATIONAL subtracts ${formula.infoWeight}`);
        expect(reviewProse).toContain(`Cap at ${formula.base}`);
    });
});

describe("quality-score calculations", () => {
    /**
     * 读取 Review 公式
     * @returns 公式常数
     */
    const formula = (): Formula => {
        return parseFormula(reviewProse)!;
    };

    test("returns full score with no findings", () => {
        expect(score(formula(), 0, 0)).toBe(10);
    });

    test("applies individual finding weights", () => {
        expect(score(formula(), 1, 0)).toBe(8);
        expect(score(formula(), 0, 2)).toBe(9);
    });

    test("combines CRITICAL and INFORMATIONAL penalties", () => {
        expect(score(formula(), 1, 2)).toBe(7);
    });

    test("clamps scores at the floor", () => {
        expect(score(formula(), 5, 0)).toBe(0);
        expect(score(formula(), 20, 0)).toBe(0);
    });

    test("never exceeds the base score", () => {
        for (let critical = 0; critical <= 6; critical += 1) {
            for (let info = 0; info <= 6; info += 1) {
                expect(score(formula(), critical, info)).toBeLessThanOrEqual(formula().base);
            }
        }
    });
});

describe("quality-score declared range", () => {
    test("the strict writer accepts both formula endpoints and rejects scores outside them", () => {
        const fx = setupSkillFixture({repoRoot: ROOT, skillName: "review"});
        const {floor, base} = parseFormula(reviewProse)!;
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

    test("contains every computed score", () => {
        const formula = parseFormula(reviewProse)!;
        const [low, high] = [0, 10];
        for (let critical = 0; critical <= 10; critical += 1) {
            for (let info = 0; info <= 10; info += 1) {
                const value = score(formula, critical, info);
                expect(
                    value,
                    `${critical} CRITICAL + ${info} INFORMATIONAL = ${value}, outside ${low}-${high}`,
                ).toBeGreaterThanOrEqual(low);
                expect(value).toBeLessThanOrEqual(high);
            }
        }
    });
});

describe("quality-score finding scope", () => {
    test("excludes findings from other review sources", () => {
        expect(reviewProse).toMatch(/from THIS checklist round's merged non-advisory findings ONLY/);
        for (const source of [
            "critical pass",
            "gap sweep",
            "completion-audit",
            "adversarial",
        ]) {
            expect(reviewProse, `Independent source is not named: ${source}`).toContain(source);
        }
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
            expect(read(relativePath), `${relativePath} is missing the quality-score formula`)
                .toMatch(FORMULA_RE);
        }
    });

    test("writes quality_score in both ledger records", () => {
        const review = read("skills/review/SKILL.md");
        expect(review).toContain("Use `quality_score` from the checklist round only");
        expect(review).toContain('"$REVIEW_RECORD" | bun "${PARAX_ROOT}/bin/parax-review-log.ts" write');
        expect(read("skills/ship/sections/pre-merge-review.md")).toMatch(/"quality_score":SCORE.*parax-review-log\.ts"? write/);
    });
});
