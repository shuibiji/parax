/**
 * @fileoverview 验证浏览器能力探测和 Chromium 安装流程
 */
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {describe, expect, test} from "bun:test";

import {
    ensureBrowserChromium,
    probeBrowserCapability,
    resolveBrowserExecutablePath,
} from "../lib/browser/browser-chromium.ts";

describe("Chromium prerequisites", () => {
    test("resolves explicit managed and system Chromium paths in order", () => {
        /**
         * 返回测试指定的系统浏览器路径
         * @param command 待解析命令
         * @returns 模拟系统路径或空值
         */
        const which = (command: string): string | null =>
            command === "google-chrome" ? "/usr/bin/google-chrome" : null;

        expect(resolveBrowserExecutablePath({
            env: {PARAX_BROWSER_EXECUTABLE_PATH: " /custom/chrome "},
            managedExecutablePath: "/managed/chrome",
            /**
             * 判断测试路径是否存在
             * @returns 测试指定的存在状态
             */
            executableExists: () => true,
            which,
        })).toBe("/custom/chrome");
        expect(resolveBrowserExecutablePath({
            env: {},
            managedExecutablePath: "/managed/chrome",
            /**
             * 判断测试路径是否存在
             * @returns 测试指定的存在状态
             */
            executableExists: () => true,
            which,
        })).toBe("/managed/chrome");
        expect(resolveBrowserExecutablePath({
            env: {},
            managedExecutablePath: "/missing/managed/chrome",
            /**
             * 判断测试路径是否存在
             * @returns 测试指定的存在状态
             */
            executableExists: () => false,
            which,
        })).toBe("/usr/bin/google-chrome");
        expect(resolveBrowserExecutablePath({
            env: {},
            managedExecutablePath: "/missing/managed/chrome",
            /**
             * 判断测试路径是否存在
             * @returns 测试指定的存在状态
             */
            executableExists: () => false,
            /**
             * 返回空的系统浏览器路径
             * @returns 空值
             */
            which: () => null,
        })).toBeUndefined();
    });

    test("probes once, installs bundled Chromium when missing, and verifies the launch", () => {
        const root = mkdtempSync(join(tmpdir(), "parax-browser-cli-"));
        const pkg = join(root, "node_modules", "playwright");
        try {
            mkdirSync(pkg, {recursive: true});
            writeFileSync(join(pkg, "index.js"), `const fs = require("node:fs");
exports.chromium = {launch() {
    fs.appendFileSync("calls", "probe\\n");
    if (!fs.existsSync("installed")) { throw new Error("fixture Chromium launch failed"); }
    return {close() {}};
}};`);
            const cli = join(pkg, "cli.js");
            writeFileSync(cli, `require("node:fs").appendFileSync("calls", process.argv.slice(2).join(" ") + "\\n");`);
            expect(() => ensureBrowserChromium(root)).toThrow("fixture Chromium launch failed");
            expect(readFileSync(join(root, "calls"), "utf8")).toBe("probe\ninstall chromium\nprobe\n");

            writeFileSync(cli, 'require("node:fs").writeFileSync("installed", "ready");');
            expect(ensureBrowserChromium(root)).toBe("installed and verified");
            writeFileSync(cli, 'throw new Error("unexpected install");');
            expect(ensureBrowserChromium(root)).toBe("ready");
        } finally {
            rmSync(root, {recursive: true, force: true});
        }
    });

    test("accepts a configured CDP endpoint without local Chromium", () => {
        expect(probeBrowserCapability(import.meta.dir, {
            PARAX_BROWSER_CDP_ENDPOINT: "http://127.0.0.1:9222",
        })).toEqual({
            available: true,
            reason: "configured CDP endpoint",
        });
    });

    test("returns an unavailable capability without exposing the launch stack", () => {
        const status = probeBrowserCapability(import.meta.dir, {
            ...process.env,
            PARAX_BROWSER_CDP_ENDPOINT: "",
            PARAX_BROWSER_EXECUTABLE_PATH: "/missing/parax-browser-test-chromium",
        });
        expect(status).toEqual({
            available: false,
            reason: "Playwright Chromium is not installed or could not be launched",
        });
    });
});
