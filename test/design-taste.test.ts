/**
 * @fileoverview 验证设计偏好的确认记录、置信度和严格读写
 */
import {projectRows} from "./helpers/artifact-handoff.ts";
import {afterEach, describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname, join} from "node:path";

import {saveDesign} from "../lib/design/design-records.ts";
import {readDesignTasteProfile, recordDesignTaste} from "../lib/design/design-taste.ts";
import {withProjectWrite} from "../lib/db";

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
    const project = join(stateRoot, "projects", slug);
    /**
     * 读取库中原始偏好记录
     */
    const stored = () => projectRows(project, "SELECT meta_json FROM parax_designs WHERE kind = 'taste' AND run_key IS NULL")[0]!.meta_json as string;
    return {root, stateRoot, slug, variant, project, stored};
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

/**
 * 将字体偏好和对应的历史会话一次写入当前项目
 * @param fx 偏好夹具
 * @param action 确认或拒绝
 * @param history 各字体的次数与记录时间
 */
function seedFonts(fx: ReturnType<typeof fixture>, action: "approved" | "rejected",
    history: {value: string; count: number; seen?: Date}[]) {
    const fonts = history.map(({value, count, seen = NOW}) => ({
        value, confidence: count / (count + 1), last_seen: seen.toISOString(),
        approved_count: action === "approved" ? count : 0, rejected_count: action === "rejected" ? count : 0,
    }));
    const sessions = history.flatMap(({value, count, seen = NOW}) => Array.from({length: count}, () => ({
        ts: seen.toISOString(), action, variant: fx.variant, reason: `fonts: ${value}`,
    })));
    const dimensions = emptyDimensions();
    const meta = {version: 1, updated_at: NOW.toISOString(), sessions,
        dimensions: {...dimensions, fonts: {...dimensions.fonts, [action]: fonts}}};
    withProjectWrite(fx.stateRoot, fx.slug, (db, project, user) =>
        saveDesign(db, project, user, {kind: "taste", runKey: null, meta}));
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
        expect(existsSync(join(fx.stateRoot, "parax.db"))).toBe(false);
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
        expect(JSON.parse(fx.stored())).toEqual(result.profile);
        expect(projectRows(fx.project, "SELECT kind FROM parax_designs")).toEqual([{kind: "taste"}]);
    });

    test.each(["pdr-shotgun-7lXQEm", "Owner-Repo_UI.v2"])("preserves the supplied project slug %s for writes and reads", (slug) => {
        const fx = fixture(slug);
        const recorded = recordDesignTaste({...fx, action: "approved", reason: "fonts: Geist", now: NOW});
        expect(JSON.parse(fx.stored())).toEqual(recorded.profile);
        expect(readDesignTasteProfile(fx.stateRoot, slug, NOW)).toEqual(recorded.profile);
        expect(readdirSync(join(fx.stateRoot, "projects"))).toEqual([slug]);
    });

    test("records sessions without inventing missing dimensions or reasons", () => {
        const fx = fixture();
        const input = {...fx, action: "approved", now: NOW} as const;
        recordDesignTaste(input);
        recordDesignTaste({...input, reason: "Keep the quieter option"});
        recordDesignTaste({...input, reason: "layouts: Compact rows"});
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
        const input = {...fx, action, now: NOW};
        const first = recordDesignTaste({...input, reason: "fonts: Geist"});
        const second = recordDesignTaste({...input, reason: "fonts: geist"});
        const third = recordDesignTaste({...input, reason: "fonts: GEIST"});
        for (const [index, result] of [first, second, third].entries()) {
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
        seedFonts(fx, opposite, [{value: "Geist", count: 3}]);
        const later = new Date("2027-09-10T10:00:00.000Z");
        expect(readDesignTasteProfile(fx.stateRoot, fx.slug, later).dimensions.fonts[opposite][0]!.confidence).toBeLessThan(0.6);
        const result = recordDesignTaste({...fx, action, reason: "fonts: GEIST", now: later});
        expect(result.conflicts).toEqual([
            `fonts: "Geist" was ${opposite} with stored confidence 0.75. Both preferences are retained.`,
        ]);
        expect(result.profile.dimensions.fonts[opposite][0]!.confidence).toBe(0.75);
        expect(result.profile.dimensions.fonts[action][0]!.confidence).toBe(0.5);
        for (const count of [1, 2]) {
            const weak = fixture();
            seedFonts(weak, opposite, [{value: "Geist", count}]);
            expect(recordDesignTaste({...weak, action, reason: "fonts: Geist", now: NOW}).conflicts).toEqual([]);
        }
    });

    test.each(["approved", "rejected"] as const)("sorts %s by decayed confidence times action count and returns three", (action) => {
        const fx = fixture();
        const old = new Date("2025-09-10T10:00:00.000Z");
        seedFonts(fx, action, [
            {value: "Old", count: 5, seen: old}, {value: "One", count: 1}, {value: "Three", count: 3, seen: new Date("2026-08-13T10:00:00.000Z")},
            {value: "Two", count: 2}, {value: "Four", count: 4},
        ]);
        const bytes = fx.stored();
        const profile = readDesignTasteProfile(fx.stateRoot, fx.slug, new Date("2026-10-08T10:00:00.000Z"));
        expect(profile.dimensions.fonts[action].map((pref) => pref.value)).toEqual(["Four", "Three", "Two"]);
        expect(profile.dimensions.fonts[action][0]!.confidence).toBeCloseTo(0.8 * 0.95 ** 4, 12);
        expect(profile.dimensions.fonts[action][0]![`${action}_count`]).toBe(4);
        expect(fx.stored()).toBe(bytes);
        const updated = recordDesignTaste({...fx, action, reason: "fonts: Four", now: new Date("2026-10-08T10:00:00.000Z")});
        expect(updated.profile.dimensions.fonts[action].find((pref) => pref.value === "Four")!.confidence).toBe(5 / 6);
        expect(updated.profile.dimensions.fonts[action]).toHaveLength(5);
    });

    test("retains fifty sessions without dropping stored preferences", () => {
        const fx = fixture();
        seedFonts(fx, "rejected", Array.from({length: 49}, (_, index) => ({value: `Font ${index}`, count: 1})));
        const {profile} = recordDesignTaste({...fx, action: "rejected", reason: "fonts: Font 49", now: NOW});
        expect(profile.sessions).toHaveLength(50);
        expect(profile.sessions[0]!.reason).toBe("fonts: Font 0");
        recordDesignTaste({...fx, action: "rejected", reason: "fonts: Font 50", now: NOW});
        const stored = JSON.parse(fx.stored());
        expect(stored.sessions).toHaveLength(50);
        expect(stored.sessions[0].reason).toBe("fonts: Font 1");
        expect(stored.sessions[49].reason).toBe("fonts: Font 50");
        expect(stored.dimensions.fonts.rejected).toHaveLength(51);
        expect(readDesignTasteProfile(fx.stateRoot, fx.slug, NOW).sessions).toEqual(stored.sessions);
    });

    test.each([
        ["profile", {version: 2}], ["profile", {extra: true}], ["profile", {updated_at: "bad"}],
        ["preference", {value: ""}], ["preference", {confidence: "0.5"}], ["preference", {confidence: -1}],
        ["preference", {confidence: 2}], ["preference", {approved_count: -1}], ["preference", {rejected_count: 1.5}],
        ["preference", {last_seen: "bad"}], ["preference", {extra: true}],
        ["dimensions", {extra: {approved: [], rejected: []}}], ["dimensions", {fonts: {approved: []}}],
        ["session", {ts: "bad"}], ["session", {action: "other"}], ["session", {variant: "variant-C.png"}],
        ["session", {reason: 1}], ["session", {extra: true}], ["sessions", {length: 51}],
        ["raw", "null"], ["raw", "{broken\n"],
    ] as const)("preserves malformed taste data: %s %j", (field, patch) => {
        const fx = fixture();
        const {profile} = recordDesignTaste({...fx, action: "approved", reason: "fonts: Geist", now: NOW});
        const targets = {profile, dimensions: profile.dimensions, preference: profile.dimensions.fonts.approved[0]!,
            session: profile.sessions[0]!, sessions: profile.sessions};
        if (field !== "raw") {
            Object.assign(targets[field], patch);
        }
        if (field === "sessions") {
            profile.sessions.fill(profile.sessions[0]!);
        }
        const content = typeof patch === "string" ? patch : JSON.stringify(profile);
        withProjectWrite(fx.stateRoot, fx.slug, (db, project) => {
            db.run("UPDATE parax_designs SET meta_json = ? WHERE project_id = ?", [content, project]);
        });
        const error = patch === "{broken\n" ? SyntaxError
            : field === "preference" || (typeof patch === "object" && "fonts" in patch)
                ? "invalid design taste dimension: fonts" : "invalid design taste profile";
        expect(() => readDesignTasteProfile(fx.stateRoot, fx.slug, NOW)).toThrow(error);
        expect(() => recordDesignTaste({...fx, action: "rejected", now: NOW})).toThrow(error);
        expect(fx.stored()).toBe(content);
    });

    test("serializes concurrent updates without losing either session", async () => {
        const fx = fixture();
        const script = join(fx.root, "record.ts");
        writeFileSync(script, `import {recordDesignTaste} from ${JSON.stringify(join(import.meta.dir, "..", "lib", "design", "design-taste.ts"))};\nrecordDesignTaste({stateRoot: process.argv[2], slug: "owner-repo", variant: process.argv[3], action: "rejected", reason: "fonts: Geist"});\n`);
        const processes = [0, 1].map(() => Bun.spawn(["bun", script, fx.stateRoot, fx.variant], {stdout: "ignore", stderr: "pipe"}));
        expect(await Promise.all(processes.map((process) => process.exited))).toEqual([0, 0]);
        const profile = readDesignTasteProfile(fx.stateRoot, fx.slug);
        expect(profile.sessions).toHaveLength(2);
        expect(profile.dimensions.fonts.rejected[0]!.rejected_count).toBe(2);
        expect(projectRows(fx.project, "SELECT kind, run_key FROM parax_designs")).toEqual([{kind: "taste", run_key: null}]);
    });

    test("rejects invalid project slugs without changing the project identity", () => {
        const fx = fixture();
        const slug = "../../Outside Project";
        expect(() => readDesignTasteProfile(fx.stateRoot, slug, NOW)).toThrow("Invalid project slug");
        expect(() => recordDesignTaste({...fx, slug, action: "approved", now: NOW})).toThrow("Invalid project slug");
        expect(readdirSync(join(fx.stateRoot, "projects"))).toEqual([fx.slug]);
    });
});
