/**
 * @fileoverview 验证设计偏好的确认记录、置信度和严格读写
 */
import {afterEach, describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname, join} from "node:path";

import {designTasteProfilePath, readDesignTasteProfile, recordDesignTaste} from "../lib/design-taste.ts";

const roots: string[] = [];
const NOW = new Date("2026-09-10T10:00:00.000Z");
const TINY_PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkAAIAAAoAAv/lxKUAAAAASUVORK5CYII=", "base64");

/**
 * 创建设计偏好的隔离目录和准确图片
 * @param slug 项目标识
 */
function fixture(slug = "owner-repo") {
    const root = mkdtempSync(join(tmpdir(), "parax-taste-"));
    roots.push(root);
    const stateRoot = join(root, "state");
    const variant = join(stateRoot, "projects", slug, "designs", "checkout-20260910", "variant-C.png");
    mkdirSync(dirname(variant), {recursive: true});
    writeFileSync(variant, TINY_PNG);
    return {root, stateRoot, slug, variant};
}

/**
 * 构造固定四维的空数组
 */
function emptyDimensions() {
    return {
        fonts: {approved: [], rejected: []},
        colors: {approved: [], rejected: []},
        layouts: {approved: [], rejected: []},
        aesthetics: {approved: [], rejected: []},
    };
}

afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

describe("design taste profile", () => {
    test("reads a missing profile without creating a file", () => {
        const fx = fixture();
        expect(readDesignTasteProfile(fx.stateRoot, fx.slug, NOW)).toEqual({
            version: 1, updated_at: NOW.toISOString(), dimensions: emptyDimensions(), sessions: [],
        });
        expect(existsSync(designTasteProfilePath(fx.stateRoot, fx.slug))).toBe(false);
    });

    test.each(["approved", "rejected"] as const)("records %s sessions with only the supplied dimensions", (action) => {
        const fx = fixture();
        const reason = "fonts: Geist, DM Sans; colors: Emerald; layouts: Dense grid; aesthetics: Industrial";
        const result = recordDesignTaste({...fx, action, reason, now: NOW});
        const opposite = action === "approved" ? "rejected" : "approved";
        expect(result.profile).toEqual({
            version: 1,
            updated_at: NOW.toISOString(),
            dimensions: Object.fromEntries(Object.entries({fonts: ["Geist", "DM Sans"], colors: ["Emerald"], layouts: ["Dense grid"], aesthetics: ["Industrial"]}).map(([dimension, values]) => [dimension, {
                [action]: values.map((value) => ({value, confidence: 0.5, approved_count: action === "approved" ? 1 : 0, rejected_count: action === "rejected" ? 1 : 0, last_seen: NOW.toISOString()})),
                [opposite]: [],
            }])) as typeof result.profile.dimensions,
            sessions: [{ts: NOW.toISOString(), action, variant: fx.variant, reason}],
        });
        expect(result.conflicts).toEqual([]);
        expect(JSON.parse(readFileSync(designTasteProfilePath(fx.stateRoot, fx.slug), "utf8"))).toEqual(result.profile);
        expect(existsSync(join(dirname(fx.variant), "approved.json"))).toBe(false);
    });

    test.each(["pdr-shotgun-7lXQEm", "Owner-Repo_UI.v2"])("preserves the supplied project slug %s for writes and reads", (slug) => {
        const fx = fixture(slug);
        const target = join(fx.stateRoot, "projects", slug, "taste-profile.json");
        expect(designTasteProfilePath(fx.stateRoot, slug)).toBe(target);
        const recorded = recordDesignTaste({...fx, action: "approved", reason: "fonts: Geist", now: NOW});
        expect(JSON.parse(readFileSync(target, "utf8"))).toEqual(recorded.profile);
        expect(readDesignTasteProfile(fx.stateRoot, slug, NOW)).toEqual(recorded.profile);
        expect(readdirSync(join(fx.stateRoot, "projects"))).toEqual([slug]);
    });

    test("records sessions without inventing missing dimensions or reasons", () => {
        const fx = fixture();
        for (const reason of [undefined, "Keep the quieter option", "layouts: Compact rows"]) {
            recordDesignTaste({...fx, action: "approved", reason, now: NOW});
        }
        const profile = readDesignTasteProfile(fx.stateRoot, fx.slug, NOW);
        expect(profile.sessions).toEqual([
            {ts: NOW.toISOString(), action: "approved", variant: fx.variant},
            {ts: NOW.toISOString(), action: "approved", variant: fx.variant, reason: "Keep the quieter option"},
            {ts: NOW.toISOString(), action: "approved", variant: fx.variant, reason: "layouts: Compact rows"},
        ]);
        expect(profile.dimensions.fonts).toEqual({approved: [], rejected: []});
        expect(profile.dimensions.colors).toEqual({approved: [], rejected: []});
        expect(profile.dimensions.aesthetics).toEqual({approved: [], rejected: []});
        expect(profile.dimensions.layouts.approved).toHaveLength(1);
    });

    test("counts distinct values once per dimension and ignores lookalike clauses", () => {
        const fx = fixture();
        const reason = "watercolors: muted; fonts: Geist, geist, GEIST; FONTS: DM Sans, geist; layouts: Geist";
        recordDesignTaste({...fx, action: "approved", reason, now: NOW});
        const {dimensions} = readDesignTasteProfile(fx.stateRoot, fx.slug, NOW);
        expect(dimensions.colors.approved).toEqual([]);
        expect(dimensions.fonts.approved.map(({value, approved_count}) => [value, approved_count])).toEqual([
            ["Geist", 1], ["DM Sans", 1],
        ]);
        expect(dimensions.layouts.approved).toMatchObject([{value: "Geist", approved_count: 1}]);
    });

    test.each(["approved", "rejected"] as const)("updates only %s counts with case-insensitive values", (action) => {
        const fx = fixture();
        for (const [index, value] of ["Geist", "geist", "GEIST"].entries()) {
            const result = recordDesignTaste({...fx, action, reason: `fonts: ${value}`, now: NOW});
            expect(result.profile.dimensions.fonts[action]).toEqual([{
                value: "Geist", confidence: (index + 1) / (index + 2),
                approved_count: action === "approved" ? index + 1 : 0,
                rejected_count: action === "rejected" ? index + 1 : 0,
                last_seen: NOW.toISOString(),
            }]);
        }
    });

    test.each(["approved", "rejected"] as const)("reports stored opposite confidence when recording %s and retains both buckets", (action) => {
        const fx = fixture();
        const opposite = action === "approved" ? "rejected" : "approved";
        for (let count = 0; count < 3; count++) {
            recordDesignTaste({...fx, action: opposite, reason: "fonts: Geist", now: NOW});
        }
        const later = new Date("2027-09-10T10:00:00.000Z");
        expect(readDesignTasteProfile(fx.stateRoot, fx.slug, later).dimensions.fonts[opposite][0]!.confidence).toBeLessThan(0.6);
        const result = recordDesignTaste({...fx, action, reason: "fonts: GEIST", now: later});
        expect(result.conflicts).toHaveLength(1);
        expect(result.conflicts[0]).toContain("Geist");
        expect(result.conflicts[0]).toContain(opposite);
        expect(result.conflicts[0]).toContain("0.75");
        expect(result.profile.dimensions.fonts[opposite][0]!.confidence).toBe(0.75);
        expect(result.profile.dimensions.fonts[action][0]!.confidence).toBe(0.5);
        const weak = fixture();
        recordDesignTaste({...weak, action: opposite, reason: "fonts: Geist", now: NOW});
        expect(recordDesignTaste({...weak, action, reason: "fonts: Geist", now: NOW}).conflicts).toEqual([]);
    });

    test.each(["approved", "rejected"] as const)("sorts %s by decayed confidence times action count and returns three", (action) => {
        const fx = fixture();
        const old = new Date("2025-09-10T10:00:00.000Z");
        for (let count = 0; count < 5; count++) {
            recordDesignTaste({...fx, action, reason: "fonts: Old", now: old});
        }
        for (const [value, count] of [["One", 1], ["Three", 3], ["Two", 2], ["Four", 4]] as const) {
            for (let index = 0; index < count; index++) {
                recordDesignTaste({...fx, action, reason: `fonts: ${value}`, now: NOW});
            }
        }
        const target = designTasteProfilePath(fx.stateRoot, fx.slug);
        const bytes = readFileSync(target, "utf8");
        const profile = readDesignTasteProfile(fx.stateRoot, fx.slug, new Date("2026-10-08T10:00:00.000Z"));
        expect(profile.dimensions.fonts[action].map((pref) => pref.value)).toEqual(["Four", "Three", "Two"]);
        expect(profile.dimensions.fonts[action][0]!.confidence).toBeCloseTo(0.8 * 0.95 ** 4, 12);
        expect(profile.dimensions.fonts[action][0]![`${action}_count`]).toBe(4);
        expect(readFileSync(target, "utf8")).toBe(bytes);
        const updated = recordDesignTaste({...fx, action, reason: "fonts: Four", now: new Date("2026-10-08T10:00:00.000Z")});
        expect(updated.profile.dimensions.fonts[action].find((pref) => pref.value === "Four")!.confidence).toBe(5 / 6);
        expect(updated.profile.dimensions.fonts[action]).toHaveLength(5);
    });

    test("retains fifty sessions without dropping stored preferences", () => {
        const fx = fixture();
        for (let index = 0; index < 51; index++) {
            recordDesignTaste({...fx, action: "rejected", reason: `fonts: Font ${index}`, now: NOW});
        }
        const stored = JSON.parse(readFileSync(designTasteProfilePath(fx.stateRoot, fx.slug), "utf8"));
        expect(stored.sessions).toHaveLength(50);
        expect(stored.sessions[0].reason).toBe("fonts: Font 1");
        expect(stored.sessions[49].reason).toBe("fonts: Font 50");
        expect(stored.dimensions.fonts.rejected).toHaveLength(51);
        expect(readDesignTasteProfile(fx.stateRoot, fx.slug, NOW).sessions).toEqual(stored.sessions);
    });

    test("fails closed on malformed profile fields without overwriting bytes", () => {
        const fx = fixture();
        const original = recordDesignTaste({...fx, action: "approved", reason: "fonts: Geist", now: NOW}).profile;
        const target = designTasteProfilePath(fx.stateRoot, fx.slug);
        const bad: unknown[] = [null, {...original, version: 2}, {...original, extra: true}, {...original, updated_at: "bad"}, {...original, sessions: Array(51).fill(original.sessions[0])}];
        for (const mutation of [
            {value: ""}, {confidence: "0.5"}, {confidence: -1}, {confidence: 2},
            {approved_count: -1}, {rejected_count: 1.5}, {last_seen: "bad"}, {extra: true},
        ]) {
            bad.push({...original, dimensions: {...original.dimensions, fonts: {approved: [{...original.dimensions.fonts.approved[0], ...mutation}], rejected: []}}});
        }
        bad.push({...original, dimensions: {...original.dimensions, extra: {approved: [], rejected: []}}});
        bad.push({...original, dimensions: {...original.dimensions, fonts: {approved: []}}});
        for (const mutation of [{ts: "bad"}, {action: "other"}, {variant: "variant-C.png"}, {reason: 1}, {extra: true}]) {
            bad.push({...original, sessions: [{...original.sessions[0], ...mutation}]});
        }
        for (const content of ["{broken\n", ...bad.map((value) => JSON.stringify(value))]) {
            writeFileSync(target, content);
            expect(() => readDesignTasteProfile(fx.stateRoot, fx.slug, NOW)).toThrow();
            expect(() => recordDesignTaste({...fx, action: "rejected", now: NOW})).toThrow();
            expect(readFileSync(target, "utf8")).toBe(content);
        }
    });

    test("serializes concurrent updates without losing either session", async () => {
        const fx = fixture();
        const script = join(fx.root, "record.ts");
        writeFileSync(script, `import {recordDesignTaste} from ${JSON.stringify(join(import.meta.dir, "..", "lib", "design-taste.ts"))};\nrecordDesignTaste({stateRoot: process.argv[2], slug: "owner-repo", variant: process.argv[3], action: "rejected", reason: "fonts: Geist"});\n`);
        const processes = [0, 1].map(() => Bun.spawn(["bun", script, fx.stateRoot, fx.variant], {stdout: "ignore", stderr: "pipe"}));
        expect(await Promise.all(processes.map((process) => process.exited))).toEqual([0, 0]);
        const profile = readDesignTasteProfile(fx.stateRoot, fx.slug);
        expect(profile.sessions).toHaveLength(2);
        expect(profile.dimensions.fonts.rejected[0]!.rejected_count).toBe(2);
        expect(readdirSync(dirname(designTasteProfilePath(fx.stateRoot, fx.slug))).filter((name) => name.includes(".lock") || name.includes(".tmp"))).toEqual([]);
    });

    test("rejects invalid project slugs without changing the project identity", () => {
        const fx = fixture();
        const slug = "../../Outside Project";
        expect(() => designTasteProfilePath(fx.stateRoot, slug)).toThrow("invalid project slug");
        expect(() => readDesignTasteProfile(fx.stateRoot, slug, NOW)).toThrow("invalid project slug");
        expect(() => recordDesignTaste({...fx, slug, action: "approved", now: NOW})).toThrow("invalid project slug");
        expect(readdirSync(join(fx.stateRoot, "projects"))).toEqual([fx.slug]);
    });
});
