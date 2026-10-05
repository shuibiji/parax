/**
 * @fileoverview 验证 Ship 子任务协议片段的宿主差异和非法名字
 */
import {describe, expect, test} from "bun:test";

import type {BuildContext} from "../scripts/resolvers/index.ts";
import {genShipSubagentProtocol} from "../scripts/resolvers/gen-ship-subagent-protocol.ts";

/**
 * 构造指定宿主的最小构建上下文
 * @param hostName 宿主名称
 */
function context(hostName: string): BuildContext {
    return {skillName: "ship", tier: 2, runtimeRootVar: "${PARAX_ROOT}", binDir: "${PARAX_ROOT}/bin/", hostName};
}

describe("genShipSubagentProtocol", () => {
    test("requires a fragment name", () => {
        expect(() => genShipSubagentProtocol(context("claude"))).toThrow("SHIP_SUBAGENT_PROTOCOL requires a fragment name");
    });

    test("rejects unknown and prototype names", () => {
        for (const name of ["missing", "constructor", "__proto__"]) {
            expect(() => genShipSubagentProtocol(context("claude"), name)).toThrow(`unknown SHIP_SUBAGENT_PROTOCOL fragment "${name}"`);
        }
    });

    test("Claude dispatches in the current workspace and needs no collect step", () => {
        const ctx = context("claude");
        expect(genShipSubagentProtocol(ctx, "coverage-dispatch")).toContain("`subagent_type: \"general-purpose\"`");
        expect(genShipSubagentProtocol(ctx, "completion-dispatch")).toContain("Do not use\nworktree or remote isolation");
        expect(genShipSubagentProtocol(ctx, "coverage-collect")).toBe("");
        expect(genShipSubagentProtocol(ctx, "completion-collect")).toBe("");
        expect(genShipSubagentProtocol(ctx, "completion-standalone")).toBe("do **not** call an Agent for Step 8");
    });

    test("Codex spawns, waits and never polls", () => {
        const ctx = context("codex");
        expect(genShipSubagentProtocol(ctx, "coverage-dispatch")).toContain("`fork_context: false`");
        expect(genShipSubagentProtocol(ctx, "coverage-collect")).toContain("`timeout_ms: 300000`");
        expect(genShipSubagentProtocol(ctx, "completion-collect")).toContain("wait again instead of busy-polling");
        expect(genShipSubagentProtocol(ctx, "completion-standalone")).toBe("do **not** call `spawn_agent` for Step 8");
    });
});
