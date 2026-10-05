/**
 * @fileoverview 验证代码结构查询的探测结果、降级顺序和来源标注
 */
import {describe, expect, test} from "bun:test";

import {genCodegraphProbe} from "../scripts/resolvers/gen-codegraph-probe.ts";

const OUTPUT = genCodegraphProbe();

describe("genCodegraphProbe", () => {
    test("handles the four probe results", () => {
        expect(OUTPUT).toContain("- Available (exit 0) → index is current");
        expect(OUTPUT).toContain("- Age unknown (exit 0 WITH a `reason` ending \"staleness check skipped\")");
        expect(OUTPUT).toContain("- Stale (exit 2) → data may be behind the working tree");
        expect(OUTPUT).toContain("- Unavailable (exit 1) → codegraph outputs \"unavailable\"; continue through the fallback ladder below");
    });

    test("falls back through three layers", () => {
        expect(OUTPUT).toContain("1. When Context Mode is available");
        expect(OUTPUT).toContain("2. Use host-native repository search and exact file access");
        expect(OUTPUT).toContain("3. Use shell search only when the higher-capability repository tools are unavailable.");
    });

    test("collects non-indexed evidence beyond the first match", () => {
        expect(OUTPUT).toContain("Do not stop after one matching file.");
        expect(OUTPUT).toContain("| Critical claim | Cross-verification through a second search path or exact source |");
    });

    test("marks every conclusion with its source", () => {
        for (const mark of [
            "[source: codegraph, current]",
            "[source: codegraph, cross-verified against working tree]",
            "[source: repository search, non-indexed]",
            "[confidence: partial call graph]",
            "[source: not obtained]",
        ]) {
            expect(OUTPUT).toContain(mark);
        }
    });
});
