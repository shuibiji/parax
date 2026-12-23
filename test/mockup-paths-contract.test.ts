/**
 * @fileoverview 核对各入口保留批准图原键，并按原行使用解析后的图片路径
 */
import {expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {genDesignReviewPolicy} from "../scripts/resolvers/gen-design-review-policy.ts";
import {genQaMethodology} from "../scripts/resolvers/gen-qa-methodology.ts";

const consumers = [
    ["qa/sections/intake", "another approved group"],
    ["qa-only/sections/intake", "formal comparison"],
    ["ship/SKILL", "audit report-read"],
    ["case-review/SKILL", "association check"],
    ["design-consultation/sections/intake-and-system", "background image"],
    ["design-review/sections/intake-and-browser", "corresponding live page"],
] as const;

/**
 * 只检查实际开图或提交比对的段落
 * @param text 入口正文或生成规则
 * @param marker 消费动作所在段的标志
 */
function checkMapping(text: string, marker: string) {
    const paragraph = text.split(/\n\s*\n/).find(part => part.includes(marker))?.replace(/\s+/g, " ");
    expect(paragraph).toContain("mockupPaths(paraxStateRoot(), slug, approvedMockups.map(row => row.path))");
    expect(paragraph).toMatch(/original `path` as (?:its|the) CASE key/i);
    expect(paragraph).toMatch(/open the resolved PNG at the same row index/i);
    return paragraph;
}

for (const [file, marker] of consumers) {
    test(`${file} opens approved images by original row index`, () => {
        checkMapping(readFileSync(join(import.meta.dir, "../skills", `${file}.md.tmpl`), "utf8"), marker);
    });
}

test("running-page policy compares the resolved Plan image", () => {
    checkMapping(genDesignReviewPolicy("claude"), "Approved Mockups");
});

test.each(["baseline", "ship"])("%s visual mapping submits the resolved path for the CASE key", mode => {
    expect(checkMapping(genQaMethodology(mode), "each CASE marker")).toMatch(/resolved path as `sourcePath`/);
});
