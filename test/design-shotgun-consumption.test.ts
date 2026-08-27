/**
 * @fileoverview 验证 Design Shotgun 的输入和设计产物消费合同
 *
 * Tier: gate. Cost: free. Method: generated standalone workflow and exact artifact-consumer contract.
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {genDesignRuntime} from "../scripts/resolvers/gen-design-runtime.ts";
import type {BuildContext} from "../scripts/resolvers";

// 仓库根目录
const ROOT = join(import.meta.dir, "..");

/**
 * 读取 Design Shotgun 主产物
 * @returns 主产物正文
 */
const main = (): string => readFileSync(join(ROOT, "skills/design-shotgun/SKILL.md"), "utf8");

/**
 * 读取 Design Shotgun 反馈与批准分段
 * @returns 分段正文
 */
const feedback = (): string => readFileSync(
    join(ROOT, "skills/design-shotgun/sections/feedback-and-approval.md"),
    "utf8",
);

// Design Shotgun 的 Claude 构建上下文
const CONTEXT: BuildContext = {
    skillName: "design-shotgun",
    tier: 2,
    runtimeRootVar: "${PARAX_ROOT}",
    binDir: "${PARAX_ROOT}/bin/",
    model: "claude",
    hostName: "claude",
};

describe("Design Shotgun artifact consumption", () => {
    test("uses an exact standalone input and the shared approval-to-Taste path", () => {
        const text = `${main()}\n${feedback()}`;
        expect(main()).toContain(genDesignRuntime(CONTEXT, "shotgun"));
        expect(text).toContain('DESIGN_KIND="shotgun"');
        expect(text).toContain('DESIGN_INPUT_TYPE="<approved-run|image|prototype|description>"');
        expect(text).toContain('DESIGN_INPUT_VALUE="<exact-input-identity>"');
        expect(text).toContain("parax-design.ts run approve");
        expect(text).toContain("DESIGN_TASTE_EVIDENCE");
        expect(text).toContain("fonts");
        expect(text).toContain("colors");
        expect(text).toContain("layouts");
        expect(text).toContain("aesthetics");
        expect(text).toContain("parax-design.ts taste show");
        expect(text).toContain("never raw-read `taste-profile.json`");
    });

    test("keeps optional Plan writeback separate and never chooses newest", () => {
        const text = `${main()}\n${feedback()}`;
        expect(text).toContain("ask a separate writeback question after approval");
        expect(text).toContain("parax-plan-artifact.ts mockups-replace");
        expect(text).toContain("does not create or replace Proposed DESIGN.md");
        expect(text).toContain("never choose the newest file");
        expect(text).toContain("never edits application code");
        expect(text).toContain("never edit");
        expect(text).toContain("the configured `TODOS.md` artifact");
    });

    test("the approval and Taste guard disappear together under mutation", () => {
        const source = main();
        const mutated = source.replace("DESIGN_TASTE_EVIDENCE", "DESIGN_APPROVAL_NOTE");
        expect(mutated).not.toBe(source);
        /**
         * 判断 Design 审批证据是否完整
         * @param text Design 产物正文
         * @returns 审批证据是否完整
         */
        const complete = (text: string): boolean => {
            return text.includes("parax-design.ts run approve") &&
                text.includes("DESIGN_TASTE_EVIDENCE");
        };
        expect(complete(source)).toBe(true);
        expect(complete(mutated)).toBe(false);
    });
});
