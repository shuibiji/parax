/**
 * @fileoverview 验证合著者签名按宿主取值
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
    test("uses each host's own trailer", () => {
        for (const host of ["claude", "codex"]) {
            expect(genCoAuthorTrailer(context(host))).toBe(getHostConfig(host).coAuthorTrailer!);
        }
    });

    test("fails the build when a host has no trailer", () => {
        const config = getHostConfig("claude");
        const trailer = config.coAuthorTrailer;
        delete config.coAuthorTrailer;
        try {
            expect(() => genCoAuthorTrailer(context("claude"))).toThrow("Host 'claude' has no coAuthorTrailer");
        } finally {
            config.coAuthorTrailer = trailer;
        }
    });
});
