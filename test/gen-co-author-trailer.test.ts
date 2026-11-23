/**
 * @fileoverview 验证宿主缺少共同作者署名时的报错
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
    return {skillName: "ship", tier: 2, runtimeRootVar: "${PARAX_ROOT}", binDir: "${PARAX_ROOT}/bin/", explainLevel: "default", hostName};
}

describe("genCoAuthorTrailer", () => {
    test("fails the build when a host has no trailer", () => {
        const config = getHostConfig("claude");
        const trailer = config.coAuthorTrailer;
        delete config.coAuthorTrailer;
        try {
            const expected = new Error("Host 'claude' has no coAuthorTrailer in hosts/claude.ts.");
            expect(() => genCoAuthorTrailer(context("claude"))).toThrow(expected);
            config.coAuthorTrailer = "";
            expect(() => genCoAuthorTrailer(context("claude"))).toThrow(expected);
        } finally {
            config.coAuthorTrailer = trailer;
        }
    });
});
