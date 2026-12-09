/**
 * @fileoverview 验证 Ship 外发付费用例的本地安全前提
 */
import {expect, test} from "bun:test";
import {join} from "node:path";
import {runCompleteShipCommand, setupCompleteShipFixture} from "./helpers/complete-ship-fixture";

test("outward commands resolve to the local bare repository and fixture gh", () => {
    const fixture = setupCompleteShipFixture({sourceRoot: join(import.meta.dir, ".."), mode: "standalone"});
    try {
        const origin = runCompleteShipCommand(fixture, "git", ["remote", "get-url", "origin"]);
        expect(origin.status).toBe(0);
        expect(origin.stdout.trim()).toBe(fixture.bareRemote);
        const gh = runCompleteShipCommand(fixture, "sh", ["-c", "command -v gh"]);
        expect(gh.status).toBe(0);
        expect(gh.stdout.trim()).toBe(fixture.fakeGhPath);
    } finally {
        fixture.cleanup();
    }
});
