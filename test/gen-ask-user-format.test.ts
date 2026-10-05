/**
 * @fileoverview 验证提问格式引用的说明文档和决定记录取值
 */
import {describe, expect, test} from "bun:test";
import {existsSync} from "node:fs";
import {join} from "node:path";

import {genAskUserFormat} from "../scripts/resolvers/preamble/gen-ask-user-format.ts";

const ROOT = join(import.meta.dir, "..");
const OUTPUT = genAskUserFormat();

describe("genAskUserFormat", () => {
    test("the on-demand guides it points to exist", () => {
        for (const doc of ["askuserquestion-split.md", "askuserquestion-cjk.md"]) {
            expect(OUTPUT).toContain(`\${PARAX_ROOT}/docs/${doc}`);
            expect(existsSync(join(ROOT, "docs", doc))).toBe(true);
        }
    });

    test("records an accepted shortcut with accepted decision values", () => {
        expect(OUTPUT).toContain("| bun ${PARAX_ROOT}/bin/parax-decision.ts write");
        expect(OUTPUT).toContain("\"scope\":\"repo\",\"source\":\"user\"");
    });
});
