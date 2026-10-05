/**
 * @fileoverview 验证发布前静态设计检查的触发条件、规范读取和记录
 */
import {describe, expect, test} from "bun:test";

import {genDesignReviewLite} from "../scripts/resolvers/gen-design-review-lite.ts";

const OUTPUT = genDesignReviewLite();

describe("genDesignReviewLite", () => {
    test("skips diffs without frontend changes and writes nothing", () => {
        expect(OUTPUT).toContain("Backend-only, docs-only, test-only, and generated metadata diffs skip it without a ledger row.");
    });

    test("handles the three design system check results", () => {
        expect(OUTPUT).toContain("Run `bun ${PARAX_ROOT}/bin/parax-design.ts system check`");
        expect(OUTPUT).toContain("`status:\"missing\"` means there is no optional root Design\nconstraint.");
        expect(OUTPUT).toContain("Any nonzero result means the root candidate is malformed or unreadable: STOP instead of\ntreating it as absent.");
        expect(OUTPUT).toContain("Do not read the returned `target` or root `DESIGN.md` directly.");
    });

    test("sends provable defects into Fix-First", () => {
        expect(OUTPUT).toContain("Send mechanically provable defects into Ship's normal Fix-First loop");
    });

    test("keeps visual preferences as recommendations", () => {
        expect(OUTPUT).toContain("Do not call a visual preference a defect from source alone.");
        expect(OUTPUT).toContain("`/design-review` against a running page.");
    });

    test("writes one branch-scoped row without a plan field", () => {
        expect(OUTPUT).toContain("'{\"type\":\"design-review-lite\",\"status\":\"<clean|issues_found>\",\"frontend_files\":N,\"mechanical_issues\":N,\"unresolved_visual_recommendations\":N}' | bun ${PARAX_ROOT}/bin/parax-review-log.ts write");
        expect(OUTPUT).toContain("The row must omit `plan`");
    });
});
