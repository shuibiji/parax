/**
 * @fileoverview 验证两个宿主实际收到的轻量设计评审片段
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

import {getHostConfig} from "../hosts";
import {renderTemplate} from "../scripts/gen-skill-docs.ts";
import {applyPathRewrites, rewriteClaudeSkillInvocations, rewriteCodexSkillInvocations, rewriteCrossSkillPaths} from "../scripts/host-docs.ts";
import {genDesignReviewLite} from "../scripts/resolvers/gen-design-review-lite.ts";
import {codexSkillPath} from "./helpers/generated-host-products.ts";

const ROOT = join(import.meta.dir, "..");
const CLAUDE = readFileSync(join(ROOT, "skills/ship/sections/design-review-lite.md"), "utf8");
const CODEX = readFileSync(codexSkillPath("ship"), "utf8");
const HEADING = "## Step 10: Design Review Lite (frontend diffs only)\n\n";

/**
 * 按目标宿主的路径、工具和调用名改写占位内容
 * @param name 目标宿主名称
 */
function hostFragment(name: "claude" | "codex"): string {
    const host = getHostConfig(name);
    let text = renderTemplate("{{DESIGN_REVIEW_LITE}}", "ship", host);
    expect(text).toBe(genDesignReviewLite(name));
    if (name === "codex") {
        text = applyPathRewrites(rewriteCrossSkillPaths(text, host), host);
    }
    for (const [from, to] of Object.entries(host.toolRewrites ?? {})) {
        text = text.replaceAll(from, to);
    }
    return name === "claude" ? rewriteClaudeSkillInvocations(text, ["design-review"])
        : rewriteCodexSkillInvocations(text, ["design-review"]);
}

describe("Design Review Lite", () => {
    for (const [name, product, invocation] of [
        ["claude", CLAUDE, "/parax:design-review"], ["codex", CODEX, "$parax-design-review"],
    ] as const) {
        test(`${name} places its complete static review in the Ship design section`, () => {
            const fragment = hostFragment(name);
            expect(fragment).toContain(`recommend \`${invocation}\` against the running page`);
            expect(product.split(HEADING + fragment)).toHaveLength(2);
        });
    }

    test("keeps running-page audits separate from the static review", () => {
        expect(CLAUDE).toContain("never replaces a full running-page Design review");
        expect(CLAUDE).toContain("parax-design.ts audit list");
    });

    test("removing responsive coverage breaks the production fragment match", () => {
        const source = HEADING + hostFragment("claude");
        const mutated = CLAUDE.replace(/fixed widths without\s+responsive handling/, "fixed widths");
        expect(mutated).not.toBe(CLAUDE);
        expect(CLAUDE).toContain(source);
        expect(mutated).not.toContain(source);
    });
});
