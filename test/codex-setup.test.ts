/**
 * @fileoverview 验证 Codex 双声探测使用的命令搜索路径
 */
import {describe, expect, test} from "bun:test";
import {delimiter} from "node:path";
import {codexRuntimeEnvironment} from "../lib/codex-setup.ts";

describe("Codex readiness environment", () => {
    test("adds common user bin directories without discarding PATH", () => {
        const env = codexRuntimeEnvironment({HOME: "/home/test", PATH: "/usr/bin"}, "linux");
        expect(env.PATH?.split(delimiter)).toEqual([
            "/home/test/.local/bin",
            "/home/test/.codex/bin",
            "/usr/bin",
        ]);
    });
});
