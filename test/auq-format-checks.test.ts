/**
 * @fileoverview 验证 AskUserQuestion 决策简报的格式评分规则
 */
import {describe, expect, test} from "bun:test";
import {genAskUserFormat} from "../scripts/resolvers/preamble/gen-ask-user-format.ts";
import {
    AUQ_FORMAT_ELEMENTS,
    gradeRecommendation,
    scoreAuqFormat,
} from "./helpers/auq-capture.ts";

describe("AskUserQuestion format checks", () => {
    test("the scorer's element list matches the generated contract", () => {
        const spec = genAskUserFormat();
        for (const element of AUQ_FORMAT_ELEMENTS) {
            const re = element.specRe ?? element.re;
            expect(re.test(spec), `generated contract is missing ${element.field}`).toBe(true);
        }
        expect(AUQ_FORMAT_ELEMENTS.length).toBeGreaterThan(8);
    });

    test("the scorer distinguishes a complete brief from a bare question", () => {
        const good = [
            "D1 — 选哪种缓存",
            "Project/branch/task: main 分支，给 CLI 加缓存",
            "ELI10: 每次查询都去问服务器，同样的问题问两遍要等两遍。",
            "Stakes if we pick wrong: 选错会导致返回过期数据，用户看到错的结果。",
            "Recommendation: A because 内存缓存改动最小且可回退。",
            "Completeness: A=8/10, B=10/10",
            "Pros / cons:",
            "A) 内存缓存 (recommended)",
            "  ✅ 改动最小，进程内即可完成，不引入任何新依赖或运维负担",
            "  ❌ 进程重启即失效，多实例之间不共享，命中率会明显偏低",
            "Net: 拿命中率换实现成本。",
        ].join("\n");
        expect(scoreAuqFormat(good).missing).toEqual([]);

        const score = scoreAuqFormat("要不要加缓存？A) 加 B) 不加");
        expect(score.present).toBeLessThan(3);
        expect(score.missing).toContain("ELI10:");
        expect(score.missing).toContain("Net:");
    });

    test("the recommendation grader requires a because reason", () => {
        expect(gradeRecommendation("Recommendation: A because 改动最小").literalBecause).toBe(true);
        const dash = gradeRecommendation("Recommendation: A — 改动最小");
        expect(dash.present).toBe(true);
        expect(dash.literalBecause).toBe(false);
        expect(gradeRecommendation("要不要加缓存？").present).toBe(false);
    });
});
