/**
 * @fileoverview 台账写入契约。
 *
 * 扫的是**最终产物**（skills 下渲染完的 .md），不是模板：一部分写入点由 resolver
 * 注入（对抗评审、外部意见），只扫 .tmpl 会整类漏掉，还会让"独立模式那份记录"
 * 从来不被检查。字段要求按真实消费者定：仪表盘 gen-review-dashboard 规定
 * 分支级记录不带 plan、没有 via 就是独立运行；去重 gen-review-cross-dedup 规定
 * findings 每项要有 action/fingerprint/file/confidence。
 */
import {describe, test, expect} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");

interface WriteSite {
    file: string;
    line: number;
    type: string;
    keys: Set<string>;
    payload: string;
}

function writeSites(): WriteSite[] {
    const sites: WriteSite[] = [];
    for (const rel of [...new Bun.Glob("skills/**/*.md").scanSync({cwd: ROOT})].sort()) {
        readFileSync(join(ROOT, rel), "utf8").split("\n").forEach((line, index) => {
            if (!line.includes("parax-review-log.ts write")) { return; }
            const payload = line.match(/echo\s+'(\{.*?\})'/)?.[1];
            if (!payload) { return; }
            const type = payload.match(/"type"\s*:\s*"([^"]+)"/)?.[1];
            if (!type) { return; }
            const keys = new Set([...payload.matchAll(/"([A-Za-z_][A-Za-z0-9_]*)"\s*:/g)].map((m) => m[1]!));
            sites.push({file: rel, line: index + 1, type, keys, payload});
        });
    }
    return sites;
}

const sites = writeSites();
const forType = (type: string): WriteSite[] => sites.filter((s) => s.type === type);

function expectFields(site: WriteSite, required: string[]): void {
    for (const field of required) {
        expect(site.keys.has(field), `${site.file}:${site.line} 缺字段 ${field}`).toBe(true);
    }
}

describe("台账写入点", () => {
    test("扫描器覆盖全部类型，含 resolver 注入的分支级记录", () => {
        expect(sites.length).toBeGreaterThanOrEqual(14);
        expect(new Set(sites.map((s) => s.type))).toEqual(new Set([
            "plan-review",
            "plan-eng-review",
            "autoplan-voices",
            "outside-voice",
            "adversarial-review",
            "codex-review",
            "review",
            "ship",
        ]));
    });

    test("每条记录都有 type、ts、status、commit", () => {
        for (const site of sites) { expectFields(site, ["type", "ts", "status", "commit"]); }
    });

    test("计划评审记录按 plan 归属，且独立/编排两种来源都存在", () => {
        for (const type of ["plan-review", "plan-eng-review"]) {
            const matching = forType(type);
            expect(matching.length).toBeGreaterThanOrEqual(2);
            for (const site of matching) { expectFields(site, ["plan", "issues_found", "unresolved"]); }
            // via 是可选的：仪表盘把"没有 via"读作独立运行。两种都必须真实存在，
            // 否则要么独立那份没被写、要么编排来源没被标注。
            expect(matching.some((s) => s.payload.includes('"via":"autoplan"')), `${type} 缺 autoplan 来源`).toBe(true);
            expect(matching.some((s) => !s.keys.has("via")), `${type} 缺独立运行那份`).toBe(true);
        }
    });

    test("分支级记录不带 plan 字段（仪表盘按此决定不做计划过滤）", () => {
        for (const type of ["adversarial-review", "outside-voice"]) {
            const matching = forType(type);
            expect(matching.length).toBeGreaterThan(0);
            for (const site of matching) {
                expectFields(site, ["source"]);
                expect(site.keys.has("plan"), `${site.file}:${site.line} 分支级记录不该带 plan`).toBe(false);
            }
        }
    });

    test("autoplan 双声记录带 phase/source/共识计数", () => {
        const matching = forType("autoplan-voices");
        expect(matching.length).toBe(2);
        for (const site of matching) {
            expectFields(site, ["source", "phase", "via", "consensus_confirmed", "consensus_disagree"]);
        }
    });

    test("review 记录字段齐全；ship 内那份明写 via", () => {
        const reviews = forType("review");
        expect(reviews.length).toBe(2);
        for (const site of reviews) {
            expectFields(site, ["plan", "issues_found", "critical", "informational", "quality_score", "findings", "checklists"]);
        }
        const shipReview = reviews.find((s) => s.file.includes("ship/sections/"));
        expect(shipReview).toBeDefined();
        expect(shipReview!.payload).toContain('"via":"ship"');
    });

    test("ship 记录保留覆盖、计划完成和验证结果", () => {
        const matching = forType("ship");
        expect(matching.length).toBe(1);
        expectFields(matching[0]!, [
            "plan", "version", "coverage_pct", "plan_items_total", "plan_items_done", "verification_result",
        ]);
    });

    test("写 findings 的技能同时给出去重要用的四个条目字段", () => {
        // 去重靠 action / fingerprint / file / confidence；写 findings 的产物里必须讲清楚怎么写，
        // 否则下一轮抑制拿不到判据。
        for (const rel of ["skills/review/SKILL.md", "skills/ship/sections/pre-merge-review.md"]) {
            const text = readFileSync(join(ROOT, rel), "utf8");
            for (const field of ["action", "fingerprint", "file", "confidence"]) {
                expect(text, `${rel} 没有说明 findings 的 ${field}`).toContain(`\`${field}\``);
            }
        }
    });
});
