/**
 * @fileoverview 验证有界面浏览器的显示选择和隔离 Xvfb 进程
 *
 * Tier: gate · Cost: free · Method: pure display decisions plus an isolated Xvfb process.
 */
import {afterEach, describe, expect, test} from "bun:test";

import {
    spawnBrowserXvfb,
    shouldSpawnBrowserXvfb,
    type BrowserXvfbHandle,
} from "../lib/browser-xvfb.ts";

let handle: BrowserXvfbHandle | null = null;

afterEach(() => {
    handle?.close();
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

    test.skipIf(!Bun.which("Xvfb") || !Bun.which("xdpyinfo"))("starts a free display and closes only its own process", async () => {
        handle = await spawnBrowserXvfb();
        expect(handle.display).toMatch(/^:(?:9[9]|1(?:0\d|1\d|20))$/);
        expect(handle.pid).toBeGreaterThan(0);
        expect(handle.isOwned()).toBe(true);
        handle.close();
        expect(handle.isOwned()).toBe(false);
        handle = null;
    });
});
