/**
 * @fileoverview Paid E2E finalization retains the first failure before recording an outcome.
 *
 * Tier: gate. Cost: free. Method: feed synthetic body and finalization failures through the
 * production-shaped helper used by paid E2E tests.
 */
import {describe, expect, test} from "bun:test";

import {captureFinalizationFailure} from "./helpers/e2e-finalization.ts";

describe("paid E2E finalization failure accounting", () => {
    test("a final safety failure becomes the recorded failure", () => {
        const safetyFailure = new Error("checkout changed");
        const failure = captureFinalizationFailure(undefined, () => {
            throw safetyFailure;
        });

        expect(failure).toBe(safetyFailure);
    });

    test("an earlier body failure survives a later safety failure", () => {
        const bodyFailure = new Error("behavior assertion failed");
        const failure = captureFinalizationFailure(bodyFailure, () => {
            throw new Error("checkout changed");
        });

        expect(failure).toBe(bodyFailure);
    });

    test("a successful safety check leaves the current outcome unchanged", () => {
        const bodyFailure = new Error("behavior assertion failed");

        expect(captureFinalizationFailure(undefined, () => {})).toBeUndefined();
        expect(captureFinalizationFailure(bodyFailure, () => {})).toBe(bodyFailure);
    });
});
