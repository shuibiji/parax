/**
 * @fileoverview 验证三个宿主实际使用的待办规则片段
 */
import {expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join, resolve} from "node:path";

import {getHostConfig} from "../hosts";
import {renderTemplate} from "../scripts/gen-skill-docs.ts";
import {applyPathRewrites} from "../scripts/host-docs.ts";
import {genTodosFormat} from "../scripts/resolvers/gen-todos-policy.ts";
import {agySkillsRoot, agySkillText, codexOutputRoot, codexSkillPath} from "./helpers/generated-host-products.ts";

const root = join(import.meta.dir, "..");
// 直接占位用模式名定位，嵌入其他规则的片段另列外层占位
const bindings: [string, string, string, string?, number?][] = [
    ["autoplan", "SKILL", "read"],
    ["autoplan", "SKILL", "add"],
    ["plan", "SKILL", "read"],
    ["plan-review", "SKILL", "read"],
    ["plan-review", "sections/review-sections", "add"],
    ["plan-design-review", "SKILL", "read"],
    ["plan-design-review", "sections/review-sections", "add"],
    ["plan-case-review", "SKILL", "read"],
    ["plan-case-review", "sections/review-sections", "add"],
    ["plan-eng-review", "SKILL", "read"],
    ["plan-eng-review", "sections/review-sections", "add"],
    ["qa", "sections/intake", "read"],
    ["qa-only", "sections/intake", "read"],
    ["qa", "sections/report-and-todos", "review"],
    ["review", "SKILL", "review"],
    ["ship", "sections/todos", "ship"],
    ["implement", "SKILL", "failure", "TEST_FAILURE_TRIAGE"],
    ["review", "SKILL", "failure", "TEST_FAILURE_TRIAGE"],
    ["ship", "sections/tests", "failure", "TEST_FAILURE_TRIAGE"],
    ["review", "sections/plan-completion", "add", "REVIEW_COMPLETION_AUDIT", 2],
    ["ship", "sections/plan-completion", "add", "SHIP_COMPLETION_GATE"],
];

test.each(["claude", "codex", "agy"] as const)("%s delivers the registered TODO fragments and format reference", (name) => {
    const host = getHostConfig(name);
    for (const [skill, file, mode, owner, inlineCount = 1] of bindings) {
        const tag = `TODOS_POLICY:${mode}`;
        const path = join(root, "skills", skill, `${file}.md`);
        expect(readFileSync(`${path}.tmpl`, "utf8"), path).toContain(`{{${owner ?? tag}}}`);
        const rendered = renderTemplate(`{{${tag}}}`, skill, host);
        const fragment = name === "claude" ? rendered : applyPathRewrites(rendered, host);
        const product = name === "agy" ? agySkillText(skill) : readFileSync(name === "codex" ? codexSkillPath(skill) : path, "utf8");
        expect(product.split(fragment).length - 1, `${name}: ${skill}/${file} ${mode}`).toBe(name === "claude" ? 1 : inlineCount);
    }
    const outputRoot = name === "agy" ? resolve(agySkillsRoot(), "../../../../..") : name === "codex" ? codexOutputRoot() : root;
    expect(readFileSync(join(outputRoot, "docs", "TODOS-format.md"), "utf8")).toBe(genTodosFormat());
});
