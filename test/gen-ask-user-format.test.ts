/**
 * @fileoverview 验证提问格式引用的两份说明文档存在
 */
import {describe, expect, test} from "bun:test";
import {existsSync} from "node:fs";
import {join} from "node:path";

import {genAskUserFormat} from "../scripts/resolvers/preamble/gen-ask-user-format.ts";

const ROOT = join(import.meta.dir, "..");

describe("genAskUserFormat", () => {
    test.each(["claude", "codex", "agy"])("%s references both installed guides", (host) => {
        const output = genAskUserFormat(host);
        for (const doc of ["askuserquestion-split.md", "askuserquestion-cjk.md"]) {
            expect(output).toContain(`\${PARAX_ROOT}/docs/${doc}`);
            expect(existsSync(join(ROOT, "docs", doc))).toBe(true);
        }
    });
});
