/**
 * @fileoverview 发现生成产物和生产代码中的决策键
 */
import {readdirSync, readFileSync, statSync} from "node:fs";
import {join, relative, sep} from "node:path";
import {CODEX_SUBCOMMANDS} from "../../bin/parax-agent";
import {AGENT_RUN_STATUS} from "../../lib/agents/driver";
import {getHostConfig} from "../../hosts";
import {CAREFUL_VERDICT} from "../../lib/safety/careful.ts";
import {renderTemplate} from "../../scripts/gen-skill-docs.ts";
import {
    PLANNING_VOICE_PHASES,
    PLANNING_VOICE_SOURCE,
} from "../../scripts/resolvers/gen-planning-voice-protocol.ts";

// 仓库根目录
const ROOT = join(import.meta.dir, "../..");
// 生成产物中的决策标记格式
const DECISION_MARKER = /<!-- parax-decision:([a-z0-9:+-]+) -->/g;

// 三家宿主共用阶段标题，宿主名取自实际外审命令
const PLANNING_HEADINGS = new Map([
    ["Plan Review outside voice — one independent result", "plan-review"],
    ["Engineering outside voice — one independent result", "plan-eng-review"],
    ["plan review — blind and contextual outside voices", "plan-review"],
    ["engineering plan review — blind and contextual outside voices", "plan-eng-review"],
    ["plan case review — blind and contextual outside voices", "plan-case-review"],
]);
const PLANNING_HOSTS = ["claude", "codex", "agy"];

// Skill 路由决策模式
export type SkillRouteMode =
    | "direct"
    | "pipeline"
    | "standalone"
    | "missing-plan-blocked";

/**
 * 生成产物中的决策标记
 */
export interface RenderedDecisionMarker {
    hostName: string;
    skill: string;
    marker: string;
    sourceFile: string;
}

/**
 * 递归列出目录中的文件
 * @param dir 目标目录
 * @returns 文件绝对路径
 */
function filesBelow(dir: string): string[] {
    return readdirSync(dir, {withFileTypes: true}).flatMap((entry) => {
        const path = join(dir, entry.name);
        return entry.isDirectory() ? filesBelow(path) : [path];
    });
}

/**
 * 提取正文中的决策标记
 * @param text 待扫描正文
 * @returns 决策标记
 */
export function extractDecisionMarkers(text: string): string[] {
    const markers = [...text.matchAll(DECISION_MARKER)].map((match) => match[1]!);
    for (const heading of text.matchAll(/^### (.+)$/gm)) {
        const phase = PLANNING_HEADINGS.get(heading[1]!);
        if (phase) {
            markers.push(`planning-phase:${phase}`);
        }
    }
    const hosts = new Set<string>();
    for (const command of text.matchAll(/parax-agent\.ts" --host (\w+) run review --agent "\$REVIEW_AGENT" < "\$(?:OUTSIDE_VOICE|CONTEXTUAL)_PROMPT_FILE"/g)) {
        hosts.add(command[1]!);
        markers.push(`planning-host:${command[1]}`);
    }
    if (markers.some(marker => marker.startsWith("planning-phase:"))) {
        for (const source of text.matchAll(/`source: (<agent>(?:-only|\+subagent)|[\w+-]+)`/g)) {
            const value = source[1]!;
            if (value.startsWith("<agent>")) {
                for (const target of PLANNING_HOSTS.filter(name => !hosts.has(name))) {
                    markers.push(`planning-source:${value.replace("<agent>", target)}`);
                }
            } else {
                markers.push(`planning-source:${value}`);
            }
        }
    }
    return markers;
}

/**
 * 发现指定宿主生成产物中的决策标记
 * @param root 仓库根目录
 * @param hostName 宿主名称
 * @returns 带来源位置的决策标记
 */
export function discoverRenderedDecisionMarkers(
    root = ROOT,
    hostName = "claude",
): RenderedDecisionMarker[] {
    const skillsDir = join(root, "skills");
    const host = getHostConfig(hostName);

    return filesBelow(skillsDir)
        .filter((file) => file.endsWith(".md.tmpl"))
        .flatMap((file) => {
            const skill = relative(skillsDir, file).split(sep)[0]!;
            const rendered = renderTemplate(readFileSync(file, "utf8"), skill, host);
            return extractDecisionMarkers(rendered).map((marker) => ({
                hostName,
                skill,
                marker,
                sourceFile: relative(root, file).replaceAll("\\", "/"),
            }));
        });
}

/**
 * 把生成标记转换为稳定的决策键
 * @param marker 决策标记和所属 Skill
 * @returns 稳定决策键
 */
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

/**
 * 汇总生产代码和生成产物声明的决策键
 * @param root 仓库根目录
 * @returns 去重排序后的决策键
 */
export function discoverProductionDecisionKeys(root = ROOT): string[] {
    const markerKeys = PLANNING_HOSTS.flatMap((hostName) =>
        discoverRenderedDecisionMarkers(root, hostName).map(markerDecisionKey)
    );
    const taxonomyKeys = [
        ...PLANNING_HOSTS.flatMap((agent) => [`planning-source:${agent}+subagent`, `planning-source:${agent}-only`]),
        `planning-source:${PLANNING_VOICE_SOURCE.SUBAGENT}`,
        `planning-source:${PLANNING_VOICE_SOURCE.UNAVAILABLE}`,
        ...Object.values(CAREFUL_VERDICT).map((verdict) => `careful:${verdict}`),
        ...CODEX_SUBCOMMANDS.map((command) => `codex-subcommand:${command}`),
        ...Object.values(AGENT_RUN_STATUS).map((status) => `codex-status:${status}`),
    ];
    return [...new Set([...markerKeys, ...taxonomyKeys])].sort();
}

/**
 * 返回指定路由模式对应的 Skill
 * @param mode 路由模式
 * @param root 仓库根目录
 * @returns Skill 名称
 */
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

/**
 * 校验生成产物中的决策标记覆盖
 * @param root 仓库根目录
 * @returns 校验错误
 */
export function validateDecisionDiscovery(root = ROOT): string[] {
    const errors: string[] = [];
    const markersByHost = PLANNING_HOSTS.map((hostName) => ({
        hostName,
        markers: discoverRenderedDecisionMarkers(root, hostName),
    }));
    const markers = markersByHost.flatMap((host) => host.markers);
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

/**
 * 发现模板正文中的字面决策键
 * @param root 仓库根目录
 * @returns 排序后的决策键
 */
export function discoverLiteralDecisionKeys(root: string): string[] {
    const skillsDir = join(root, "skills");
    if (!statSync(skillsDir).isDirectory()) {
        return [];
    }
    return filesBelow(skillsDir)
        .filter((file) => file.endsWith(".md.tmpl"))
        .flatMap((file) => {
            const skill = relative(skillsDir, file).split(sep)[0]!;
            return extractDecisionMarkers(readFileSync(file, "utf8")).map((marker) =>
                markerDecisionKey({skill, marker})
            );
        })
        .sort();
}
