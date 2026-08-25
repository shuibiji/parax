#!/usr/bin/env bun
/**
 * @fileoverview Read-only diagnostics for npm-managed parax installations.
 * Ownership is proven before runtime contents are treated as parax-owned; prefixes alone
 * are only used to report exact-name setup conflicts and never to claim ownership.
 */
import {
    existsSync,
    lstatSync,
    readFileSync,
    readdirSync,
    readlinkSync,
} from "node:fs";
import {homedir} from "node:os";
import {dirname, join, resolve} from "node:path";
import {ALL_HOST_CONFIGS} from "../hosts/index.ts";
import {
    isOwnedRuntime,
    isParaxPackageName,
    pathEntryExists,
    runtimeRoot,
} from "../lib/runtime-ownership.ts";
import {externalSkillName} from "../scripts/host-docs.ts";
import type {HostConfig} from "../scripts/host-config.ts";

const ROOT = join(import.meta.dir, "..");
const SKILLS_DIR = join(ROOT, "skills");
const RUNTIME_DEPENDENCIES = ["@clack/prompts", "playwright", "playwright-core"] as const;
const RUNTIME_FILES = ["assets/pretext/pretext.js", "assets/pretext/LICENSE"] as const;
const HOOK_SOURCE = "parax-npm-setup";
const CLAUDE_CONFIG_DIR = process.env["CLAUDE_CONFIG_DIR"] ?? join(homedir(), ".claude");
const CLAUDE_SKILLS_DIR = join(CLAUDE_CONFIG_DIR, "skills");
const CLAUDE_SETTINGS = join(CLAUDE_CONFIG_DIR, "settings.json");

interface PackageMetadata {
    name?: unknown;
    version?: unknown;
}

interface OwnershipMarker {
    package?: unknown;
    version?: unknown;
    host?: unknown;
}

interface MarkerState {
    kind: "missing" | "invalid" | "valid";
    marker?: OwnershipMarker;
}

interface HookCommand {
    command?: unknown;
    [key: string]: unknown;
}

interface HookEntry {
    _parax_source?: unknown;
    hooks?: HookCommand[];
    [key: string]: unknown;
}

interface ClaudeSettings {
    hooks?: Record<string, HookEntry[]>;
    [key: string]: unknown;
}

interface ExpectedSkill {
    name: string;
    externalName: string;
}

interface HostState {
    host: HostConfig;
    root: string;
    owned: boolean;
    rootExists: boolean;
    marker: MarkerState;
    expectedSkills: ExpectedSkill[];
}

interface Finding {
    ok: boolean;
    text: string;
    repairable: boolean;
}

const packageMetadata = JSON.parse(
    readFileSync(join(ROOT, "package.json"), "utf8"),
) as PackageMetadata;
const packageName = typeof packageMetadata.name === "string"
    ? packageMetadata.name
    : "parax-skills";
const packageVersion = typeof packageMetadata.version === "string"
    ? packageMetadata.version
    : "unknown";
const findings: Finding[] = [];

function pass(text: string): void {
    findings.push({ok: true, text, repairable: false});
}

function fail(text: string, repairable = false): void {
    findings.push({ok: false, text, repairable});
}

function readMarker(root: string): MarkerState {
    const markerPath = join(root, ".parax-owned.json");
    if (!pathEntryExists(markerPath)) {
        return {kind: "missing"};
    }
    try {
        const parsed = JSON.parse(readFileSync(markerPath, "utf8")) as unknown;
        if (
            !parsed
            || typeof parsed !== "object"
            || Array.isArray(parsed)
            || !isParaxPackageName((parsed as OwnershipMarker).package)
        ) {
            return {kind: "invalid"};
        }
        return {kind: "valid", marker: parsed as OwnershipMarker};
    } catch {
        return {kind: "invalid"};
    }
}

function expectedSkills(host: HostConfig): ExpectedSkill[] {
    const generation = host.generation;
    return readdirSync(SKILLS_DIR, {withFileTypes: true})
        .filter((entry) => {
            if (!entry.isDirectory()) {
                return false;
            }
            const skillFile = host.name === "claude" ? "SKILL.md" : "SKILL.md.tmpl";
            return existsSync(join(SKILLS_DIR, entry.name, skillFile))
                && (!generation.includeSkills?.length || generation.includeSkills.includes(entry.name))
                && !generation.skipSkills?.includes(entry.name);
        })
        .map((entry) => ({
            name: entry.name,
            externalName: externalSkillName(entry.name),
        }))
        .sort((a, b) => a.externalName.localeCompare(b.externalName));
}

function linkedSource(path: string): string | null {
    try {
        if (!lstatSync(path).isSymbolicLink()) {
            return null;
        }
        return resolve(dirname(path), readlinkSync(path));
    } catch {
        return null;
    }
}

function canonicalRoot(state: HostState): string {
    return join(
        state.root,
        state.host.name === "claude" ? "claude-skills" : "codex-skills",
    );
}

function hostSkillsRoot(state: HostState): string {
    return state.host.name === "claude"
        ? CLAUDE_SKILLS_DIR
        : resolve(state.root, "..");
}

function expectedCanonical(state: HostState, skill: ExpectedSkill): string {
    return join(canonicalRoot(state), skill.externalName);
}

function inspectMarker(state: HostState): string {
    if (state.marker.kind === "missing") {
        fail(`${state.host.displayName} ownership marker is missing`, state.owned);
        return "unknown";
    }
    if (state.marker.kind === "invalid") {
        fail(`${state.host.displayName} ownership marker is invalid`, state.owned);
        return "unknown";
    }

    const marker = state.marker.marker!;
    const version = typeof marker.version === "string" ? marker.version : "unknown";
    if (typeof marker.version !== "string" || typeof marker.host !== "string") {
        fail(`${state.host.displayName} ownership marker missing version or host`, true);
    } else {
        if (marker.host !== state.host.name) {
            fail(
                `${state.host.displayName} ownership marker names host ${String(marker.host)}`,
                true,
            );
        }
        if (marker.version !== packageVersion) {
            fail(
                `${state.host.displayName} runtime has stale version ${marker.version} (current ${packageVersion})`,
                true,
            );
        }
    }
    return version;
}

function inspectRuntimeAssets(state: HostState): void {
    const assets = [
        ...state.host.runtimeRoot.globalSymlinks,
        ...Object.entries(state.host.runtimeRoot.globalFiles ?? {})
            .flatMap(([dir, files]) => files.map((file) => join(dir, file))),
        ...RUNTIME_FILES,
        ...RUNTIME_DEPENDENCIES.map((name) => join("node_modules", name, "package.json")),
    ];
    let healthy = 0;
    for (const asset of assets) {
        const path = join(state.root, asset);
        if (!pathEntryExists(path)) {
            fail(`${state.host.displayName} runtime asset missing: ${asset}`, true);
            continue;
        }
        try {
            if (lstatSync(path).isSymbolicLink()) {
                fail(`${state.host.displayName} runtime asset is not durable: ${asset}`, true);
                continue;
            }
        } catch {
            fail(`${state.host.displayName} runtime asset unreadable: ${asset}`, true);
            continue;
        }
        healthy++;
    }
    if (healthy === assets.length) {
        pass(`${state.host.displayName} runtime assets ${healthy}/${assets.length}`);
    } else {
        fail(
            `${state.host.displayName} runtime assets ${healthy}/${assets.length}`,
            true,
        );
    }
}

function expectedClaudeSectionFiles(skill: ExpectedSkill): string[] {
    const sections = join(SKILLS_DIR, skill.name, "sections");
    if (!existsSync(sections)) {
        return [];
    }
    return readdirSync(sections)
        .filter((file) => file.endsWith(".md") && !file.endsWith(".md.tmpl"))
        .map((file) => join("sections", file));
}

function inspectSkills(state: HostState): void {
    let healthySkills = 0;
    let healthyArtifacts = 0;
    const checksMetadata = state.host.generation.generateMetadata
        && typeof state.host.generation.metadataFormat === "string";

    for (const skill of state.expectedSkills) {
        const canonical = expectedCanonical(state, skill);
        const core = join(canonical, "SKILL.md");
        let canonicalHealthy = true;
        if (!existsSync(core)) {
            fail(
                `${state.host.displayName} canonical skill missing: ${skill.externalName}/SKILL.md`,
                true,
            );
            canonicalHealthy = false;
        }

        if (state.host.name === "claude") {
            for (const relative of expectedClaudeSectionFiles(skill)) {
                if (!existsSync(join(canonical, relative))) {
                    fail(
                        `${state.host.displayName} canonical skill missing: ${skill.externalName}/${relative}`,
                        true,
                    );
                    canonicalHealthy = false;
                }
            }
        }

        const link = join(hostSkillsRoot(state), skill.externalName);
        const source = linkedSource(link);
        if (source !== canonical) {
            fail(`${state.host.displayName} skill link broken: ${skill.externalName}`, true);
            canonicalHealthy = false;
        }

        if (canonicalHealthy) {
            healthySkills++;
        }

        if (checksMetadata) {
            const relative = join("agents", state.host.generation.metadataFormat!);
            if (existsSync(join(canonical, relative))) {
                healthyArtifacts++;
            } else {
                fail(
                    `${state.host.displayName} generated artifact missing: ${skill.externalName}/${relative}`,
                    true,
                );
            }
        }
    }

    if (healthySkills === state.expectedSkills.length) {
        pass(`${state.host.displayName} skills ${healthySkills}/${state.expectedSkills.length}`);
    } else {
        fail(
            `${state.host.displayName} skills ${healthySkills}/${state.expectedSkills.length}`,
            true,
        );
    }
    if (checksMetadata) {
        if (healthyArtifacts === state.expectedSkills.length) {
            pass(
                `${state.host.displayName} generated artifacts `
                + `${healthyArtifacts}/${state.expectedSkills.length}`,
            );
        } else {
            fail(
                `${state.host.displayName} generated artifacts `
                + `${healthyArtifacts}/${state.expectedSkills.length}`,
                true,
            );
        }
    }
}

function desiredClaudeHooks(runtime: string): Record<string, HookEntry[]> {
    const source = JSON.parse(
        readFileSync(join(ROOT, "hooks", "hooks.json"), "utf8"),
    ) as {hooks: Record<string, HookEntry[]>};
    const desired: Record<string, HookEntry[]> = {};
    for (const [event, entries] of Object.entries(source.hooks)) {
        desired[event] = entries.map((entry) => ({
            ...entry,
            _parax_source: HOOK_SOURCE,
            hooks: (entry.hooks ?? []).map((hook) => ({
                ...hook,
                command: typeof hook.command === "string"
                    ? hook.command.split("${PARAX_ROOT}").join(runtime)
                    : hook.command,
            })),
        }));
    }
    return desired;
}

function canonicalJson(value: unknown): string {
    if (Array.isArray(value)) {
        return `[${value.map(canonicalJson).join(",")}]`;
    }
    if (value && typeof value === "object") {
        return `{${Object.entries(value as Record<string, unknown>)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`)
            .join(",")}}`;
    }
    return JSON.stringify(value);
}

function readClaudeSettings(): {settings?: ClaudeSettings; invalid: boolean} {
    if (!existsSync(CLAUDE_SETTINGS)) {
        return {settings: {}, invalid: false};
    }
    try {
        const parsed = JSON.parse(readFileSync(CLAUDE_SETTINGS, "utf8")) as unknown;
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
            return {invalid: true};
        }
        return {settings: parsed as ClaudeSettings, invalid: false};
    } catch {
        return {invalid: true};
    }
}

function ownedHookRows(settings: ClaudeSettings): Array<{event: string; entry: HookEntry}> {
    const rows: Array<{event: string; entry: HookEntry}> = [];
    for (const [event, entries] of Object.entries(settings.hooks ?? {})) {
        if (!Array.isArray(entries)) {
            continue;
        }
        for (const entry of entries) {
            if (entry && entry._parax_source === HOOK_SOURCE) {
                rows.push({event, entry});
            }
        }
    }
    return rows;
}

function inspectClaudeHooks(state: HostState): void {
    const read = readClaudeSettings();
    if (read.invalid) {
        fail("Claude settings are invalid JSON");
        return;
    }
    const actual = ownedHookRows(read.settings ?? {});
    const desired = Object.entries(desiredClaudeHooks(state.root))
        .flatMap(([event, entries]) => entries.map((entry) => ({event, entry})));
    const actualSet = new Map<string, number>();
    for (const row of actual) {
        const key = canonicalJson(row);
        actualSet.set(key, (actualSet.get(key) ?? 0) + 1);
    }
    let matched = 0;
    for (const row of desired) {
        const key = canonicalJson(row);
        const remaining = actualSet.get(key) ?? 0;
        if (remaining > 0) {
            matched++;
            actualSet.set(key, remaining - 1);
        }
    }
    if (matched === desired.length && actual.length === desired.length) {
        pass(`Claude Code hooks ${matched}/${desired.length}`);
        return;
    }
    fail(`Claude hook missing or stale (${matched}/${desired.length} matched)`, true);
}

function inspectOwnedHost(state: HostState): void {
    const version = inspectMarker(state);
    const markerHealthy = state.marker.kind === "valid"
        && typeof state.marker.marker?.version === "string"
        && typeof state.marker.marker?.host === "string"
        && state.marker.marker.version === packageVersion
        && state.marker.marker.host === state.host.name;
    if (markerHealthy) {
        pass(`${state.host.displayName} runtime ${version}`);
    } else {
        fail(`${state.host.displayName} runtime ${version}`, true);
    }
    inspectRuntimeAssets(state);
    inspectSkills(state);
    if (state.host.name === "claude") {
        inspectClaudeHooks(state);
    }
}

function inspectUnownedHost(state: HostState): void {
    if (state.rootExists) {
        fail(`unverified ${state.host.displayName} runtime at ${state.root}`);
        if (state.marker.kind === "invalid") {
            fail(`${state.host.displayName} ownership marker is invalid`);
        } else if (state.marker.kind === "missing") {
            fail(`${state.host.displayName} ownership marker is missing`);
        }
    }

    let remnants = 0;
    let conflicts = 0;
    for (const skill of state.expectedSkills) {
        const target = join(hostSkillsRoot(state), skill.externalName);
        if (!pathEntryExists(target)) {
            continue;
        }
        const source = linkedSource(target);
        const canonical = expectedCanonical(state, skill);
        if (source === canonical || source?.startsWith(`${canonicalRoot(state)}/`)) {
            remnants++;
        } else {
            conflicts++;
            fail(`${state.host.displayName} foreign skill conflict: ${skill.externalName}`);
        }
    }

    let hookRemnants = 0;
    if (state.host.name === "claude") {
        const settings = readClaudeSettings();
        if (!settings.invalid) {
            hookRemnants = ownedHookRows(settings.settings ?? {}).length;
        }
    }

    if (!state.rootExists && (remnants > 0 || hookRemnants > 0)) {
        fail(`partial ${state.host.displayName} installation`);
        if (hookRemnants > 0) {
            fail("owned hooks remain without an owned runtime");
        }
        if (remnants > 0) {
            fail("skill links remain without an owned runtime");
        }
    }

    if (!state.rootExists && remnants === 0 && hookRemnants === 0 && conflicts === 0) {
        pass(`${state.host.displayName} not installed`);
    }
}

function main(): void {
    const args = process.argv.slice(2);
    if (args.length === 1 && (args[0] === "--help" || args[0] === "-h")) {
        process.stdout.write("Usage: parax doctor\n");
        return;
    }
    if (args.length > 0) {
        console.error(`parax doctor: unknown argument '${args[0]}'`);
        process.exit(2);
    }

    const configNames = ALL_HOST_CONFIGS.map(({name}) => name);
    if (!configNames.includes("claude") || !configNames.includes("codex")) {
        throw new Error("registered host configuration is incomplete");
    }

    const states = ALL_HOST_CONFIGS.map((host): HostState => {
        const root = runtimeRoot(host);
        return {
            host,
            root,
            owned: isOwnedRuntime(host),
            rootExists: pathEntryExists(root),
            marker: readMarker(root),
            expectedSkills: expectedSkills(host),
        };
    });
    const installedHosts = states.filter(({owned}) => owned).map(({host}) => host.name);

    console.log(`parax doctor — ${packageName} ${packageVersion}`);
    console.log(`Installed hosts: ${installedHosts.length > 0 ? installedHosts.join(", ") : "none"}`);
    console.log();

    for (const state of states) {
        if (state.owned) {
            inspectOwnedHost(state);
        } else {
            inspectUnownedHost(state);
        }
    }

    for (const finding of findings) {
        console.log(`[${finding.ok ? "ok" : "fail"}] ${finding.text}`);
    }
    const failures = findings.filter(({ok}) => !ok);
    if (failures.length > 0) {
        if (failures.some(({repairable}) => repairable)) {
            console.log("Repair: parax setup --repair");
        }
        console.log("UNHEALTHY");
        process.exitCode = 1;
        return;
    }
    if (installedHosts.length === 0) {
        console.log("NOT INSTALLED");
        console.log("Run: parax setup --host claude|codex|both");
        return;
    }
    console.log("HEALTHY");
}

if (import.meta.main) {
    try {
        main();
    } catch (error) {
        console.error(`parax doctor failed: ${(error as Error).message}`);
        process.exit(1);
    }
}
