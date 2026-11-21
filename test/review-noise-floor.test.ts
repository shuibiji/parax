/**
 * @fileoverview 验证评审抑制规则与信心校准共同过滤未核实发现
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {genConfidenceCalibration} from "../scripts/resolvers/gen-confidence-calibration.ts";
import {genReviewSuppressions} from "../scripts/resolvers/gen-review-suppressions.ts";

const ROOT = join(import.meta.dir, "..");
const suppressions = genReviewSuppressions();
const calibration = genConfidenceCalibration();

interface Band {
    lo: number;
    hi: number;
    // 表格最后一列定义显示规则
    rule: string;
}

/**
 * 读取仓库内的文本文件
 * @param relativePath 仓库相对路径
 * @returns 文件正文
 */
function read(relativePath: string): string {
    return readFileSync(join(ROOT, relativePath), "utf8");
}

/**
 * 解析信心校准表中的分数区间和展示规则
 * @param text 信心校准正文
 * @returns 校准档位
 */
function parseBands(text: string): Band[] {
    return [...text.matchAll(/^\|\s*(\d+)-(\d+)\s*\|(.+)\|\s*$/gm)].map((match) => {
        const columns = match[3]!.split("|").map((column) => column.trim());
        return {
            lo: Number(match[1]),
            hi: Number(match[2]),
            rule: columns[columns.length - 1]!,
        };
    });
}

describe("confidence-band coverage", () => {
    test("maps every score from 1 through 10 to exactly one band", () => {
        const bands = parseBands(calibration);
        for (let score = 1; score <= 10; score += 1) {
            const matches = bands.filter((band) => score >= band.lo && score <= band.hi);
            expect(matches.length, `Score ${score} matched ${matches.length} bands instead of one`).toBe(1);
        }
    });

    test("keeps each band in ascending order", () => {
        for (const band of parseBands(calibration)) {
            expect(band.lo, `Band ${band.lo}-${band.hi} is reversed`).toBeLessThanOrEqual(band.hi);
        }
    });

    test("contains a band suppressed from the main report", () => {
        expect(
            parseBands(calibration).some((band) => /Suppress from main report/i.test(band.rule)),
            "No confidence band suppresses findings from the main report",
        ).toBe(true);
    });
});

describe("confidence calibration verification steps", () => {
    test("requires the motivating source line", () => {
        expect(calibration).toMatch(/Quote the specific source line/);
        expect(calibration.replace(/\s+/g, " ")).toContain("If the finding depends on several passages, quote each one. For a race condition, quote both operations.");
        expect(calibration, "Code review source format is missing").toMatch(/file:line \+ verbatim code/);
    });

    test("supports plan review source citations", () => {
        expect(calibration).toMatch(/plan\.md section \+ verbatim\s+sentence/);
        expect(calibration).toMatch(/plan\.md:Premises L3/);
    });

    test("prohibits speculative high confidence", () => {
        expect(calibration).toMatch(/Do not work around this by inventing speculative confidence 7\+/);
    });

    test("requires reading generated-symbol sources instead of grep absence", () => {
        expect(calibration).toMatch(/I read the source that\s*creates this symbol/);
        expect(calibration, "Grep absence is not rejected as evidence")
            .toMatch(/not "I grep'd for the name and didn't find it/);
    });
});

describe("conditional review suppressions", () => {
    test("lists the known non-finding classes", () => {
        for (const item of [
            "Redundancy that is harmless and aids readability",
            "This assertion could be tighter",
            "Consistency-only changes",
            "Harmless no-ops",
        ]) {
            expect(suppressions, `Suppression item is missing: ${item}`).toContain(item);
        }
    });

    test("suppresses issues already addressed later in the diff", () => {
        expect(suppressions).toMatch(/Anything the diff already addresses/);
        expect(suppressions, "Full-diff read requirement is missing")
            .toMatch(/Read the FULL diff before writing a finding/);
    });

    test("keeps a condition on every suppression", () => {
        for (const [item, condition] of [
            ["harmless redundancy", "harmless"],
            ["tighter assertion", "already covers the behaviour"],
            ["consistency-only change", "no behavioural difference"],
            ["unreachable edge", "cannot occur"],
            ["harmless no-op", "removing it changes nothing observable"],
        ] as const) {
            expect(suppressions, `Suppression condition is missing for ${item}`).toContain(condition);
        }
    });

    test("reports an item when its suppression condition is false", () => {
        expect(suppressions, "Conditional-suppression declaration is missing")
            .toMatch(/Each item above carries its own condition/);
        expect(suppressions).toMatch(/it is not a suppression: report it/);
        expect(suppressions).toMatch(/say what makes this\s*instance different/);
        expect(suppressions, "Conditional counterexample is missing")
            .toMatch(/the redundancy hides a real bug|the edge case IS\s*reachable/);
    });

    test("explains the verdict cost of review noise", () => {
        expect(suppressions).toMatch(/findings drive the verdict/);
        expect(suppressions).toMatch(/turn a clean diff into a blocked one/);
    });
});

describe("suppression and calibration ordering", () => {
    const HEADING = "**Suppressions — these are NOT findings. Do not report them.**";

    test("review orders suppressions and calibration before Fix-First", () => {
        const text = read("skills/review/SKILL.md");
        const suppression = text.indexOf(HEADING);
        const confidence = text.indexOf("## Confidence Calibration");
        const fixFirst = text.indexOf("### 2.5 Fix-First Review");
        for (const [name, index] of [
            ["suppressions", suppression],
            ["confidence calibration", confidence],
            ["Fix-First", fixFirst],
        ] as const) {
            expect(index, `Missing review section: ${name}`).toBeGreaterThan(-1);
        }
        expect(suppression, "Suppressions follow confidence calibration").toBeLessThan(confidence);
        expect(confidence, "Confidence calibration follows Fix-First").toBeLessThan(fixFirst);
    });

    test("ship orders suppressions and calibration before Fix-First", () => {
        const text = read("skills/ship/sections/pre-merge-review.md");
        const suppression = text.indexOf(HEADING);
        const confidence = text.indexOf("## Confidence Calibration");
        const fixFirst = text.indexOf("before they enter Fix-First");
        for (const [name, index] of [
            ["suppressions", suppression],
            ["confidence calibration", confidence],
            ["Fix-First entry", fixFirst],
        ] as const) {
            expect(index, `Missing ship section: ${name}`).toBeGreaterThan(-1);
        }
        expect(suppression).toBeLessThan(confidence);
        expect(confidence).toBeLessThan(fixFirst);
    });

    test("includes suppressions only in finding-producing workflows", () => {
        expect(read("skills/review/SKILL.md")).toContain(HEADING);
        expect(read("skills/ship/sections/pre-merge-review.md")).toContain(HEADING);
        expect(read("skills/implement/SKILL.md"), "Implement must not contain review suppressions")
            .not.toContain(HEADING);
    });
});

describe("generated rule consistency", () => {
    const SUPPRESSION_SITES = [
        "skills/review/SKILL.md",
        "skills/ship/sections/pre-merge-review.md",
    ];
    const CALIBRATION_SITES = [
        "skills/review/SKILL.md",
        "skills/ship/sections/pre-merge-review.md",
        "skills/plan-review/sections/review-sections.md",
        "skills/plan-eng-review/sections/review-sections.md",
    ];

    test("matches suppression products byte-for-byte", () => {
        for (const relativePath of SUPPRESSION_SITES) {
            expect(read(relativePath), `Suppression product differs: ${relativePath}`)
                .toContain(suppressions);
        }
    });

    test("includes the complete calibration block in each product", () => {
        for (const relativePath of CALIBRATION_SITES) {
            expect(read(relativePath), `Calibration product differs: ${relativePath}`)
                .toContain(calibration);
        }
    });

    test("documents suppression consumers and the Implement exclusion", () => {
        const suppressionSource = read("scripts/resolvers/gen-review-suppressions.ts");
        for (const name of ["review", "ship"]) {
            expect(suppressionSource, `Suppression consumer is missing: ${name}`)
                .toMatch(new RegExp(`- ${name}\\b`));
        }
        expect(suppressionSource, "Implement exclusion rationale is missing")
            .toMatch(/implement.*不带|不带.*implement/s);
    });
});

describe("threshold rationale requests stay suppressed", () => {
    test("still suppresses requests for threshold rationale comments", () => {
        expect(suppressions.replace(/\s+/g, " "))
            .toContain("Add a comment explaining why this threshold/constant was chosen");
    });
});
