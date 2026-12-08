/**
 * @fileoverview 验证浏览器能力探测和 Chromium 安装流程
 */
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {describe, expect, test} from "bun:test";

import {
    ensureBrowserChromium,
    installBrowserChromium,
    installBrowserChromiumDetailed,
    probeBrowserCapability,
    resolveBrowserExecutablePath,
} from "../lib/browser-setup.ts";

describe("Browser setup prerequisite", () => {
    test("both installers execute the Playwright CLI from the runtime", async () => {
        const root = mkdtempSync(join(tmpdir(), "parax-browser-cli-"));
        try {
            const pkg = join(root, "node_modules", "playwright");
            mkdirSync(pkg, {recursive: true});
            writeFileSync(join(pkg, "cli.js"), 'require("node:fs").appendFileSync("calls", JSON.stringify(process.argv.slice(2)) + "\\n");');
            expect(installBrowserChromium(root, true)).toBe(true);
            expect(await installBrowserChromiumDetailed(root)).toEqual({ok: true, error: ""});
            expect(readFileSync(join(root, "calls"), "utf8").trim().split("\n")).toEqual(Array(2).fill('["install","chromium"]'));
        } finally {
            rmSync(root, {recursive: true, force: true});
        }
    });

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

    test("keeps an already launchable Chromium without installing", () => {
        const calls: string[] = [];
        expect(ensureBrowserChromium({
            /**
             * 记录并返回成功的浏览器探测
             * @returns 探测结果
             */
            probe: () => {calls.push("probe"); return true;},
            /**
             * 记录安装调用
             * @returns 安装结果
             */
            install: () => {calls.push("install"); return true;},
        })).toEqual({installed: false});
        expect(calls).toEqual(["probe"]);
    });

    test("installs after a failed probe and requires the re-probe to pass", () => {
        const calls: string[] = [];
        let probes = 0;
        expect(ensureBrowserChromium({
            /**
             * 记录探测并让第二次探测成功
             * @returns 当前探测结果
             */
            probe: () => {calls.push("probe"); probes += 1; return probes === 2;},
            /**
             * 记录成功的安装调用
             * @returns 安装结果
             */
            install: () => {calls.push("install"); return true;},
        })).toEqual({installed: true});
        expect(calls).toEqual(["probe", "install", "probe"]);

        expect(() => ensureBrowserChromium({
            /**
             * 返回失败的浏览器探测
             * @returns 探测结果
             */
            probe: () => false,
            /**
             * 返回成功的安装结果
             * @returns 安装结果
             */
            install: () => true
        }))
            .toThrow(/could not be launched/i);
        expect(() => ensureBrowserChromium({
            /**
             * 返回带错误详情的浏览器探测
             * @returns 探测结果
             */
            probe: () => ({
                ok: false,
                error: "error while loading shared libraries: libnss3.so",
            }),
            /**
             * 返回成功的安装结果
             * @returns 安装结果
             */
            install: () => true,
        })).toThrow(/libnss3\.so/);
        expect(() => ensureBrowserChromium({
            /**
             * 返回失败的浏览器探测
             * @returns 探测结果
             */
            probe: () => false,
            /**
             * 返回失败的安装结果
             * @returns 安装结果
             */
            install: () => false
        }))
            .toThrow(/install/i);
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
            PARAX_BROWSER_EXECUTABLE_PATH: "/missing/parax-browser-test-chromium",
        });
        expect(status).toEqual({
            available: false,
            reason: "Playwright Chromium is not installed or could not be launched",
        });
    });
});
