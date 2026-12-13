/**
 * @fileoverview 验证宿主署名随配置变化，以及缺失或为空时的报错
 */
import {describe, expect, test} from "bun:test";

import {getHostConfig} from "../hosts/index.ts";
import type {BuildContext} from "../scripts/resolvers/index.ts";
import {genCoAuthorTrailer} from "../scripts/resolvers/gen-co-author-trailer.ts";

/**
 * 构造指定宿主的最小构建上下文
 * @param hostName 宿主名称
 */
function context(hostName: string): BuildContext {
    return {skillName: "ship", tier: 2, runtimeRootVar: "${PARAX_ROOT}", binDir: "${PARAX_ROOT}/bin/", hostName};
}

describe("genCoAuthorTrailer", () => {
    test("uses the Antigravity trailer for AGY", () => {
        expect(genCoAuthorTrailer(context("agy"))).toBe("Co-Authored-By: Google Antigravity <noreply@google.com>");
    });

    test("reads the current trailer and rejects a missing or empty value", () => {
        const config = getHostConfig("claude");
        const trailer = config.coAuthorTrailer;
        try {
            config.coAuthorTrailer = "Co-Authored-By: Test Author <author@example.test>";
            expect(genCoAuthorTrailer(context("claude"))).toBe(config.coAuthorTrailer);
            delete config.coAuthorTrailer;
            const expected = new Error("Host 'claude' has no coAuthorTrailer in hosts/claude.ts.");
            expect(() => genCoAuthorTrailer(context("claude"))).toThrow(expected);
            config.coAuthorTrailer = "";
            expect(() => genCoAuthorTrailer(context("claude"))).toThrow(expected);
        } finally {
            config.coAuthorTrailer = trailer;
        }
    });
});
