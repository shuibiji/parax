#!/usr/bin/env bun
/**
 * @fileoverview Fingerprint the plan body covered by each planning-review stage.
 */
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";

export const PLAN_REVIEW_TYPES = ["plan-review", "plan-eng-review"] as const;
export type PlanReviewType = (typeof PLAN_REVIEW_TYPES)[number];

const GENERATED_REPORT = "## PARAX REVIEW REPORT";
const ENGINEERING_SECTIONS = new Set([
    "## Failure Modes",
    "## Implementation Tasks",
    "## Implementation Contract",
]);

/** Remove sections outside one review stage's coverage. */
export function reviewablePlanBody(text: string, type: PlanReviewType): string {
    const kept: string[] = [];
    let excluded = false;
    let fence: {char: string; length: number} | null = null;
    for (const line of text.split("\n")) {
        const heading = (line.endsWith("\r") ? line.slice(0, -1) : line).trimEnd();
        const fenceMarker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(heading);
        if (fenceMarker !== null) {
            const marker = fenceMarker[1]!;
            const char = marker[0]!;
            if (fence === null) {
                fence = {char, length: marker.length};
            } else if (char === fence.char && marker.length >= fence.length &&
                fenceMarker[2]!.trim() === "") {
                fence = null;
            }
        } else if (fence === null && (heading === GENERATED_REPORT ||
            (type === "plan-review" && ENGINEERING_SECTIONS.has(heading)))) {
            excluded = true;
            continue;
        } else if (fence === null && excluded && /^##\s+/.test(heading)) {
            excluded = heading === GENERATED_REPORT ||
                (type === "plan-review" && ENGINEERING_SECTIONS.has(heading));
            if (excluded) {
                continue;
            }
        }
        if (!excluded) {
            kept.push(line);
        }
    }
    const body = kept.join("\n").trimEnd();
    return body === "" ? "" : `${body}\n`;
}

/** Return a SHA-256 fingerprint for the plan body one review stage evaluates. */
export function fingerprintPlanBody(text: string, type: PlanReviewType): string {
    return createHash("sha256").update(reviewablePlanBody(text, type), "utf8").digest("hex");
}

/** Read and fingerprint one plan file for one review stage. */
export function fingerprintPlanFile(path: string, type: PlanReviewType): string {
    return fingerprintPlanBody(readFileSync(path, "utf8"), type);
}

function main(): number {
    const type = process.argv[2] ?? "";
    const path = process.argv[3] ?? "";
    if (!(PLAN_REVIEW_TYPES as readonly string[]).includes(type) || path === "" ||
        process.argv.length > 4) {
        process.stderr.write(
            "usage: parax-plan-fingerprint.ts <plan-review|plan-eng-review> <plan-file>\n",
        );
        return 1;
    }
    try {
        process.stdout.write(`${fingerprintPlanFile(path, type as PlanReviewType)}\n`);
        return 0;
    } catch (error) {
        process.stderr.write(`plan-fingerprint: ${(error as Error).message}\n`);
        return 1;
    }
}

if (import.meta.main) {
    process.exitCode = main();
}
