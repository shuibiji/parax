// Tier: gate · Cost: free · Method: injected launch probe and installer sequence.
import {describe, expect, test} from "bun:test";

import {ensureBrowserChromium} from "../lib/browser-setup.ts";

describe("Browser setup prerequisite", () => {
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
        expect(() => ensureBrowserChromium({probe: () => false, install: () => false}))
            .toThrow(/install/i);
    });
});
