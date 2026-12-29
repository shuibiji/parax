/**
 * @fileoverview 验证提问格式引用的两份说明文档存在
 */
import {describe, expect, test} from "bun:test";
import {existsSync} from "node:fs";
import {join} from "node:path";

import {genAskUserFormat} from "../scripts/resolvers/preamble/gen-ask-user-format.ts";

const ROOT = join(import.meta.dir, "..");

describe("genAskUserFormat", () => {
    test.each(["askuserquestion-split.md", "askuserquestion-cjk.md"])("all hosts reference the source guide %s", (doc) => {
        expect(existsSync(join(ROOT, "docs", doc))).toBe(true);
        for (const host of ["claude", "codex", "agy"]) {
            expect(genAskUserFormat(host)).toContain(`\${PARAX_ROOT}/docs/${doc}`);
        }
    });
});
