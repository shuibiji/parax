import {existsSync, readFileSync} from "node:fs";
import {join} from "node:path";

import {readDesignApproval, readDesignSession} from "./design-artifact.ts";
import {withFileLock, writeFileAtomic} from "./file-transaction.ts";

export const DESIGN_TASTE_VERSION = 1;
export const DESIGN_TASTE_HISTORY_LIMIT = 50;
export const DESIGN_TASTE_DECAY_PER_WEEK = 0.05;
export const DESIGN_TASTE_DIMENSIONS = ["fonts", "colors", "layouts", "aesthetics"] as const;

export type DesignTasteDimension = (typeof DESIGN_TASTE_DIMENSIONS)[number];
export type DesignTasteSignal = "approved" | "rejected";
export type DesignTasteEvidence = Record<
    DesignTasteDimension,
    {approved: string[]; rejected: string[]}
>;

export interface DesignTasteAggregate {
    value: string;
    evidenceCount: number;
    lastSeenAt: string;
    lastSourceRunId: string;
}

export interface DesignTasteHistoryRecord {
    sourceRunId: string;
    sourceKind: "consultation" | "shotgun";
    sourceApprovedAt: string;
    recordedAt: string;
    evidence: DesignTasteEvidence;
}

export interface DesignTasteProfile {
    version: 1;
    updatedAt: string;
    dimensions: Record<DesignTasteDimension, Record<DesignTasteSignal, DesignTasteAggregate[]>>;
    history: DesignTasteHistoryRecord[];
}

export interface DesignTasteReadAggregate extends DesignTasteAggregate {
    baseConfidence: number;
    effectiveConfidence: number;
}

export interface DesignTasteReadView {
    version: 1;
    updatedAt: string | null;
    dimensions: Record<DesignTasteDimension, Record<DesignTasteSignal, DesignTasteReadAggregate[]>>;
    history: DesignTasteHistoryRecord[];
}

export interface DesignTasteConflict {
    dimension: DesignTasteDimension;
    value: string;
    signal: DesignTasteSignal;
    oppositeSignal: DesignTasteSignal;
    oppositeEvidenceCount: number;
    oppositeEffectiveConfidence: number;
    oppositeLastSeenAt: string;
    oppositeSourceRunId: string;
}

const WEEK_MS = 7 * 24 * 60 * 60 * 1_000;

function safeSegment(value: string): string {
    return value
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "") || "unknown";
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validIsoDate(value: unknown): value is string {
    if (typeof value !== "string") {return false;}
    try {
        return new Date(value).toISOString() === value;
    } catch {
        return false;
    }
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
    const actual = Object.keys(value).sort();
    return actual.length === keys.length
        && actual.every((key, index) => key === [...keys].sort()[index]);
}

function emptyStoredDimensions(): DesignTasteProfile["dimensions"] {
    return Object.fromEntries(DESIGN_TASTE_DIMENSIONS.map((dimension) => [
        dimension,
        {approved: [], rejected: []},
    ])) as unknown as DesignTasteProfile["dimensions"];
}

function validAggregate(value: unknown): value is DesignTasteAggregate {
    if (!isRecord(value) || !exactKeys(value, ["value", "evidenceCount", "lastSeenAt", "lastSourceRunId"])) {
        return false;
    }
    return typeof value.value === "string" && value.value.trim() === value.value && value.value.length > 0
        && Number.isInteger(value.evidenceCount) && (value.evidenceCount as number) > 0
        && validIsoDate(value.lastSeenAt)
        && typeof value.lastSourceRunId === "string" && value.lastSourceRunId.length > 0;
}

function normalizeValue(value: unknown): string {
    if (typeof value !== "string") {throw new Error("design taste evidence values must be strings");}
    const normalized = value.trim();
    if (!normalized || normalized.includes("\0") || Buffer.byteLength(normalized) > 1_024) {
        throw new Error("design taste evidence value is invalid");
    }
    return normalized;
}

function normalizeValues(value: unknown): string[] {
    if (!Array.isArray(value)) {throw new Error("design taste evidence signals must be arrays");}
    const seen = new Set<string>();
    const result: string[] = [];
    for (const candidate of value) {
        const normalized = normalizeValue(candidate);
        const key = normalized.toLocaleLowerCase("en-US");
        if (seen.has(key)) {continue;}
        seen.add(key);
        result.push(normalized);
    }
    return result;
}

export function normalizeDesignTasteEvidence(value: unknown): DesignTasteEvidence {
    if (!isRecord(value) || !exactKeys(value, DESIGN_TASTE_DIMENSIONS)) {
        throw new Error("design taste evidence must contain all four dimensions");
    }
    const result = {} as DesignTasteEvidence;
    let approvedCount = 0;
    for (const dimension of DESIGN_TASTE_DIMENSIONS) {
        const bucket = value[dimension];
        if (!isRecord(bucket) || !exactKeys(bucket, ["approved", "rejected"])) {
            throw new Error(`design taste evidence dimension ${dimension} is invalid`);
        }
        const approved = normalizeValues(bucket.approved);
        const rejected = normalizeValues(bucket.rejected);
        result[dimension] = {approved, rejected};
        approvedCount += approved.length;
    }
    if (approvedCount === 0) {throw new Error("design taste requires at least one approved evidence value");}
    return result;
}

function validEvidence(value: unknown): value is DesignTasteEvidence {
    try {
        const normalized = normalizeDesignTasteEvidence(value);
        return JSON.stringify(normalized) === JSON.stringify(value);
    } catch {
        return false;
    }
}

function validHistoryRecord(value: unknown): value is DesignTasteHistoryRecord {
    if (!isRecord(value) || !exactKeys(value, [
        "sourceRunId", "sourceKind", "sourceApprovedAt", "recordedAt", "evidence",
    ])) {return false;}
    return typeof value.sourceRunId === "string" && value.sourceRunId.length > 0
        && (value.sourceKind === "consultation" || value.sourceKind === "shotgun")
        && validIsoDate(value.sourceApprovedAt)
        && validIsoDate(value.recordedAt)
        && validEvidence(value.evidence);
}

function parseProfile(value: unknown): DesignTasteProfile {
    if (!isRecord(value)) {throw new Error("invalid design taste profile");}
    if (value.version !== DESIGN_TASTE_VERSION) {
        throw new Error(`unsupported design taste profile version: ${String(value.version)}`);
    }
    if (!exactKeys(value, ["version", "updatedAt", "dimensions", "history"])
        || !validIsoDate(value.updatedAt) || !isRecord(value.dimensions)
        || !exactKeys(value.dimensions, DESIGN_TASTE_DIMENSIONS)
        || !Array.isArray(value.history) || value.history.length > DESIGN_TASTE_HISTORY_LIMIT
        || !value.history.every(validHistoryRecord)) {
        throw new Error("invalid design taste profile");
    }
    const history = value.history as DesignTasteHistoryRecord[];
    const sourceRunIds = new Set<string>();
    for (const record of history) {
        if (sourceRunIds.has(record.sourceRunId)) {throw new Error("invalid design taste profile history");}
        sourceRunIds.add(record.sourceRunId);
    }
    for (const dimension of DESIGN_TASTE_DIMENSIONS) {
        const bucket = value.dimensions[dimension];
        if (!isRecord(bucket) || !exactKeys(bucket, ["approved", "rejected"])
            || !Array.isArray(bucket.approved) || !bucket.approved.every(validAggregate)
            || !Array.isArray(bucket.rejected) || !bucket.rejected.every(validAggregate)) {
            throw new Error(`invalid design taste profile dimension: ${dimension}`);
        }
        for (const signal of ["approved", "rejected"] as const) {
            const seen = new Set<string>();
            for (const aggregate of bucket[signal] as DesignTasteAggregate[]) {
                const key = aggregate.value.toLocaleLowerCase("en-US");
                if (seen.has(key)) {throw new Error(`invalid duplicate design taste aggregate: ${dimension}.${signal}`);}
                seen.add(key);
            }
        }
    }
    return value as unknown as DesignTasteProfile;
}

function readStoredProfile(target: string): DesignTasteProfile | null {
    if (!existsSync(target)) {return null;}
    let parsed: unknown;
    try {
        parsed = JSON.parse(readFileSync(target, "utf8"));
    } catch (error) {
        throw new Error(`cannot parse design taste profile ${target}: ${(error as Error).message}`);
    }
    return parseProfile(parsed);
}

function assertNow(now: Date): void {
    if (!Number.isFinite(now.getTime())) {throw new Error("invalid design taste timestamp");}
}

function confidence(aggregate: DesignTasteAggregate, now: Date): {
    baseConfidence: number;
    effectiveConfidence: number;
} {
    const baseConfidence = aggregate.evidenceCount / (aggregate.evidenceCount + 1);
    const elapsedWeeks = Math.max(0, (now.getTime() - new Date(aggregate.lastSeenAt).getTime()) / WEEK_MS);
    return {
        baseConfidence,
        effectiveConfidence: baseConfidence * (1 - DESIGN_TASTE_DECAY_PER_WEEK) ** elapsedWeeks,
    };
}

function toReadView(profile: DesignTasteProfile | null, now: Date): DesignTasteReadView {
    const dimensions = Object.fromEntries(DESIGN_TASTE_DIMENSIONS.map((dimension) => [
        dimension,
        Object.fromEntries((["approved", "rejected"] as const).map((signal) => [
            signal,
            (profile?.dimensions[dimension][signal] ?? []).map((aggregate) => ({
                ...aggregate,
                ...confidence(aggregate, now),
            })),
        ])),
    ])) as DesignTasteReadView["dimensions"];
    return {
        version: DESIGN_TASTE_VERSION,
        updatedAt: profile?.updatedAt ?? null,
        dimensions,
        history: profile?.history ?? [],
    };
}

function canonicalEvidence(value: DesignTasteEvidence): string {
    return JSON.stringify(Object.fromEntries(DESIGN_TASTE_DIMENSIONS.map((dimension) => [
        dimension,
        Object.fromEntries((["approved", "rejected"] as const).map((signal) => [
            signal,
            value[dimension][signal].map((item) => item.toLocaleLowerCase("en-US")).sort(),
        ])),
    ])));
}

function addAggregate(
    aggregates: DesignTasteAggregate[],
    value: string,
    sourceRunId: string,
    recordedAt: string,
): void {
    const key = value.toLocaleLowerCase("en-US");
    const existing = aggregates.find((aggregate) => aggregate.value.toLocaleLowerCase("en-US") === key);
    if (existing) {
        existing.evidenceCount += 1;
        existing.lastSeenAt = recordedAt;
        existing.lastSourceRunId = sourceRunId;
        return;
    }
    aggregates.push({value, evidenceCount: 1, lastSeenAt: recordedAt, lastSourceRunId: sourceRunId});
}

export function designTasteProfilePath(stateRoot: string, slug: string): string {
    return join(stateRoot, "projects", safeSegment(slug), "taste-profile.json");
}

export function readDesignTasteProfile(
    stateRoot: string,
    slug: string,
    now: Date = new Date(),
): DesignTasteReadView {
    assertNow(now);
    return toReadView(readStoredProfile(designTasteProfilePath(stateRoot, slug)), now);
}

export function recordApprovedDesignTaste(options: {
    stateRoot: string;
    slug: string;
    runDir: string;
    evidence: DesignTasteEvidence;
    now?: Date;
}): {profile: DesignTasteProfile; changed: boolean; conflicts: DesignTasteConflict[]} {
    const normalizedEvidence = normalizeDesignTasteEvidence(options.evidence);
    const now = options.now ?? new Date();
    assertNow(now);
    const recordedAt = now.toISOString();
    const session = readDesignSession(options.runDir);
    if (session.status !== "approved") {throw new Error("design taste requires an approved design run");}
    if (session.kind !== "consultation" && session.kind !== "shotgun") {
        throw new Error("design taste accepts only consultation or shotgun runs");
    }
    const sourceKind: DesignTasteHistoryRecord["sourceKind"] = session.kind;
    if (session.slug !== safeSegment(options.slug)) {throw new Error("design taste run does not match the project slug");}
    const approval = readDesignApproval(options.runDir);
    if (approval.runId !== session.runId || approval.kind !== session.kind) {
        throw new Error("design taste approval does not match the design run");
    }

    const target = designTasteProfilePath(options.stateRoot, options.slug);
    return withFileLock(target, "parax-design-taste", () => {
        const existing = readStoredProfile(target);
        const previous = existing?.history.find((record) => record.sourceRunId === session.runId);
        if (previous) {
            if (canonicalEvidence(previous.evidence) !== canonicalEvidence(normalizedEvidence)) {
                throw new Error("same source run has different design taste evidence");
            }
            return {profile: existing!, changed: false, conflicts: []};
        }
        const profile: DesignTasteProfile = existing ?? {
            version: DESIGN_TASTE_VERSION,
            updatedAt: recordedAt,
            dimensions: emptyStoredDimensions(),
            history: [],
        };
        const conflicts: DesignTasteConflict[] = [];
        for (const dimension of DESIGN_TASTE_DIMENSIONS) {
            for (const signal of ["approved", "rejected"] as const) {
                const oppositeSignal = signal === "approved" ? "rejected" : "approved";
                for (const value of normalizedEvidence[dimension][signal]) {
                    const key = value.toLocaleLowerCase("en-US");
                    const opposite = profile.dimensions[dimension][oppositeSignal].find(
                        (aggregate) => aggregate.value.toLocaleLowerCase("en-US") === key,
                    );
                    if (opposite) {
                        const derived = confidence(opposite, now);
                        if (opposite.evidenceCount >= 3 && derived.effectiveConfidence >= 0.6) {
                            conflicts.push({
                                dimension,
                                value,
                                signal,
                                oppositeSignal,
                                oppositeEvidenceCount: opposite.evidenceCount,
                                oppositeEffectiveConfidence: derived.effectiveConfidence,
                                oppositeLastSeenAt: opposite.lastSeenAt,
                                oppositeSourceRunId: opposite.lastSourceRunId,
                            });
                        }
                    }
                    addAggregate(profile.dimensions[dimension][signal], value, session.runId, recordedAt);
                }
            }
        }
        profile.updatedAt = recordedAt;
        profile.history.push({
            sourceRunId: session.runId,
            sourceKind,
            sourceApprovedAt: approval.approvedAt,
            recordedAt,
            evidence: normalizedEvidence,
        });
        profile.history = profile.history.slice(-DESIGN_TASTE_HISTORY_LIMIT);
        writeFileAtomic(target, `${JSON.stringify(profile, null, 2)}\n`);
        return {profile, changed: true, conflicts};
    });
}
