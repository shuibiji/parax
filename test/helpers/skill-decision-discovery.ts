import {readdirSync, readFileSync, statSync} from "node:fs";
import {join, relative} from "node:path";
import {CODEGRAPH_EXIT} from "../../bin/parax-codegraph.ts";
import {
    CODEX_RUN_STATUS,
    CODEX_SUBCOMMANDS,
} from "../../bin/parax-codex.ts";
import {getHostConfig} from "../../hosts/index.ts";
import {CAREFUL_VERDICT} from "../../hosts/claude/hooks/careful-hook.ts";
import {renderTemplate} from "../../scripts/gen-skill-docs.ts";
import {
    PLANNING_VOICE_PHASES,
    PLANNING_VOICE_SOURCE,
} from "../../scripts/resolvers/gen-planning-voice-protocol.ts";
import {listQuestions} from "../../scripts/question-registry.ts";

const ROOT = join(import.meta.dir, "../..");
const DECISION_MARKER = /<!-- parax-decision:([a-z0-9:+-]+) -->/g;

export type SkillRouteMode =
    | "direct"
    | "pipeline"
    | "standalone"
    | "missing-plan-blocked";

export interface RenderedDecisionMarker {
    hostName: string;
    skill: string;
    marker: string;
    sourceFile: string;
}

function filesBelow(dir: string): string[] {
    return readdirSync(dir, {withFileTypes: true}).flatMap((entry) => {
        const path = join(dir, entry.name);
        return entry.isDirectory() ? filesBelow(path) : [path];
    });
}

export function extractDecisionMarkers(text: string): string[] {
    return [...text.matchAll(DECISION_MARKER)].map((match) => match[1]!);
}

export function discoverRenderedDecisionMarkers(
    root = ROOT,
    hostName = "claude",
): RenderedDecisionMarker[] {
    const skillsDir = join(root, "skills");
    const host = getHostConfig(hostName);
    const skipped = new Set(host.generation.skipSkills ?? []);
    const included = host.generation.includeSkills
        ? new Set(host.generation.includeSkills)
        : undefined;

    return filesBelow(skillsDir)
        .filter((file) => file.endsWith(".md.tmpl"))
        .flatMap((file) => {
            const skill = relative(skillsDir, file).split("/")[0]!;
            if (skipped.has(skill) || (included && !included.has(skill))) return [];
            const rendered = renderTemplate(readFileSync(file, "utf8"), skill, host);
            return extractDecisionMarkers(rendered).map((marker) => ({
                hostName,
                skill,
                marker,
                sourceFile: relative(root, file),
            }));
        });
}

function markerDecisionKey(
    {skill, marker}: Pick<RenderedDecisionMarker, "skill" | "marker">,
): string {
    if (marker.startsWith("route:")) {
        return `route:${skill}:${marker.slice("route:".length)}`;
    }
    if (marker.startsWith("planning-phase:")) {
        return `planning-phase:${skill}:${marker.slice("planning-phase:".length)}`;
    }
    return marker;
}

export function discoverProductionDecisionKeys(root = ROOT): string[] {
    const questionKeys = listQuestions().flatMap((question) =>
        question.options?.length
            ? question.options.map((option) => `question:${question.id}:${option}`)
            : [`question:${question.id}`]
    );
    const markerKeys = ["claude", "codex"].flatMap((hostName) =>
        discoverRenderedDecisionMarkers(root, hostName).map(markerDecisionKey)
    );
    const taxonomyKeys = [
        ...Object.values(PLANNING_VOICE_SOURCE).map((source) => `planning-source:${source}`),
        ...Object.values(CODEGRAPH_EXIT).map((exit) => `codegraph-exit:${exit}`),
        ...Object.values(CAREFUL_VERDICT).map((verdict) => `careful:${verdict}`),
        ...CODEX_SUBCOMMANDS.map((command) => `codex-subcommand:${command}`),
        ...Object.values(CODEX_RUN_STATUS).map((status) => `codex-status:${status}`),
    ];
    return [...new Set([...questionKeys, ...markerKeys, ...taxonomyKeys])].sort();
}

export function productionRouteSkills(
    mode: SkillRouteMode,
    root = ROOT,
): string[] {
    const suffix = `:${mode}`;
    return discoverProductionDecisionKeys(root)
        .filter((key) => key.startsWith("route:") && key.endsWith(suffix))
        .map((key) => key.slice("route:".length, -suffix.length))
        .sort();
}

export function validateDecisionDiscovery(root = ROOT): string[] {
    const errors: string[] = [];
    const markersByHost = ["claude", "codex"].map((hostName) => ({
        hostName,
        markers: discoverRenderedDecisionMarkers(root, hostName),
    }));
    const markers = markersByHost.flatMap(({markers}) => markers);
    const emittedPhases = new Set(
        markers
            .map(({marker}) => marker.match(/^planning-phase:(.+)$/)?.[1])
            .filter((phase): phase is string => phase !== undefined),
    );
    const declaredPhases = new Set<string>(PLANNING_VOICE_PHASES);

    for (const phase of declaredPhases) {
        if (!emittedPhases.has(phase)) {
            errors.push(`planning phase has no generated decision marker: ${phase}`);
        }
    }
    for (const phase of emittedPhases) {
        if (!declaredPhases.has(phase)) {
            errors.push(`generated planning decision marker is not declared: ${phase}`);
        }
    }

    for (const {hostName, markers: hostMarkers} of markersByHost) {
        const hostDecisions = new Set(hostMarkers
            .map(({marker}) => marker.match(/^planning-host:(.+)$/)?.[1])
            .filter((host): host is string => host !== undefined));
        if (!hostDecisions.has(hostName)) {
            errors.push(`planning host has no generated decision marker: ${hostName}`);
        }
        for (const declaredHost of hostDecisions) {
            if (declaredHost !== hostName) {
                errors.push(`generated ${hostName} product declares planning host ${declaredHost}`);
            }
        }
    }

    for (const {skill, marker, sourceFile} of markers) {
        const route = marker.match(/^route:(.+)$/)?.[1];
        if (route && !["direct", "pipeline", "standalone", "missing-plan-blocked"].includes(route)) {
            errors.push(`${sourceFile}: ${skill} has unknown route decision marker ${route}`);
        }
    }
    return errors;
}

export function discoverLiteralDecisionKeys(root: string): string[] {
    const skillsDir = join(root, "skills");
    if (!statSync(skillsDir).isDirectory()) return [];
    return filesBelow(skillsDir)
        .filter((file) => file.endsWith(".md.tmpl"))
        .flatMap((file) => {
            const skill = relative(skillsDir, file).split("/")[0]!;
            return extractDecisionMarkers(readFileSync(file, "utf8")).map((marker) =>
                markerDecisionKey({skill, marker})
            );
        })
        .sort();
}
