// 层级 gate，成本 free，方法为注入启动探针和安装顺序
/**
 * @fileoverview 验证浏览器能力探测和 Chromium 安装流程
 */
import {describe, expect, test} from "bun:test";

import {
    ensureBrowserChromium,
    probeBrowserCapability,
    resolveBrowserExecutablePath,
} from "../lib/browser-setup.ts";

describe("Browser setup prerequisite", () => {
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
            executableExists: () => true,
            which,
        })).toBe("/custom/chrome");
        expect(resolveBrowserExecutablePath({
            env: {},
            managedExecutablePath: "/managed/chrome",
            executableExists: () => true,
            which,
        })).toBe("/managed/chrome");
        expect(resolveBrowserExecutablePath({
            env: {},
            managedExecutablePath: "/missing/managed/chrome",
            executableExists: () => false,
            which,
        })).toBe("/usr/bin/google-chrome");
        expect(resolveBrowserExecutablePath({
            env: {},
            managedExecutablePath: "/missing/managed/chrome",
            executableExists: () => false,
            which: () => null,
        })).toBeUndefined();
    });

    test("keeps an already launchable Chromium without installing", () => {
        const calls: string[] = [];
        expect(ensureBrowserChromium({
            probe: () => {calls.push("probe"); return true;},
            install: () => {calls.push("install"); return true;},
        })).toEqual({installed: false});
        expect(calls).toEqual(["probe"]);
    });

    test("installs after a failed probe and requires the re-probe to pass", () => {
        const calls: string[] = [];
        let probes = 0;
        expect(ensureBrowserChromium({
            probe: () => {calls.push("probe"); probes += 1; return probes === 2;},
            install: () => {calls.push("install"); return true;},
        })).toEqual({installed: true});
        expect(calls).toEqual(["probe", "install", "probe"]);

        expect(() => ensureBrowserChromium({probe: () => false, install: () => true}))
            .toThrow(/could not be launched/i);
        expect(() => ensureBrowserChromium({
            probe: () => ({
                ok: false,
                error: "error while loading shared libraries: libnss3.so",
            }),
            install: () => true,
        })).toThrow(/libnss3\.so/);
        expect(() => ensureBrowserChromium({probe: () => false, install: () => false}))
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
