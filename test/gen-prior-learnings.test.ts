/**
 * @fileoverview 验证经验读取、应用判定和跨项目搜索设置
 */
import {describe, expect, test} from "bun:test";

import {genPriorLearnings} from "../scripts/resolvers/gen-prior-learnings.ts";

const OUTPUT = genPriorLearnings();

describe("genPriorLearnings", () => {
    test("reports a learning as applied only with an observable effect", () => {
        expect(OUTPUT).toContain("bun ${PARAX_ROOT}/bin/parax-learning.ts search --limit 10");
        expect(OUTPUT).toContain("Do not print `Prior learning applied` for a record that was merely returned or read");
    });

    test("stops when the search fails", () => {
        expect(OUTPUT).toContain("A non-zero exit means the persisted ledger failed strict parsing: STOP");
    });

    test("uses is-set to decide whether to ask about cross-project search", () => {
        expect(OUTPUT).toContain("bun ${PARAX_ROOT}/bin/parax-config.ts is-set cross_project_learnings");
        expect(OUTPUT).toContain("Use `is-set`, NOT `get`");
    });

    test("adds the cross-project flag from the stored value", () => {
        expect(OUTPUT).toContain("`true` → add `--cross-project` to the search command above");
    });

    test("skips the question in unattended sessions", () => {
        expect(OUTPUT).toContain("Skip this whole paragraph when\n`SESSION_KIND` is `spawned` or `headless`");
    });
});
