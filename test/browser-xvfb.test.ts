/**
 * @fileoverview 验证有界面浏览器的显示选择和隔离 Xvfb 进程
 */
import {readFileSync} from "node:fs";
import {afterEach, describe, expect, spyOn, test} from "bun:test";

import {
    spawnBrowserXvfb,
    shouldSpawnBrowserXvfb,
    type BrowserXvfbHandle,
} from "../lib/browser/browser-xvfb.ts";

let handle: BrowserXvfbHandle | null = null;

afterEach(async () => {
    await handle?.close();
    handle = null;
});

describe("Browser headed display", () => {
    test("spawns Xvfb only for headed Linux without a native display", () => {
        expect(shouldSpawnBrowserXvfb({headed: true, platform: "linux", env: {}})).toBe(true);
        expect(shouldSpawnBrowserXvfb({headed: false, platform: "linux", env: {}})).toBe(false);
        expect(shouldSpawnBrowserXvfb({headed: true, platform: "darwin", env: {}})).toBe(false);
        expect(shouldSpawnBrowserXvfb({headed: true, platform: "linux", env: {DISPLAY: ":1"}})).toBe(false);
        expect(shouldSpawnBrowserXvfb({headed: true, platform: "linux", env: {WAYLAND_DISPLAY: "wayland-0"}})).toBe(false);
    });

    test.skipIf(!Bun.which("Xvfb"))("starts a free display without xdpyinfo and closes its process", async () => {
        const which = Bun.which.bind(Bun);
        const lookup = spyOn(Bun, "which").mockImplementation((name) => name === "xdpyinfo" ? null : which(name));
        try {
            handle = await spawnBrowserXvfb();
        } finally {
            lookup.mockRestore();
        }
        expect(handle.display).toMatch(/^:(?:9[9]|1(?:0\d|1\d|20))$/);
        const pid = Number(readFileSync(`/tmp/.X${handle.display.slice(1)}-lock`, "utf8"));
        expect(pid).toBeGreaterThan(0);
        expect(() => process.kill(pid, 0)).not.toThrow();
        await handle.close();
        expect(() => process.kill(pid, 0)).toThrow();
        handle = null;
    });
});
