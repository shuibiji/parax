import {existsSync, realpathSync, statSync} from "node:fs";
import {dirname, isAbsolute, relative, resolve, sep} from "node:path";

export const MAX_SCRIPT_BYTES = 100_000;
export const MAX_SELECTOR_BYTES = 8_192;
export const MAX_PATH_BYTES = 32_768;
export const MAX_HTML_BYTES = 50 * 1024 * 1024;
export const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;
export const MAX_DOWNLOAD_BYTES = 100 * 1024 * 1024;
export const MAX_SCREENSHOT_PIXELS = 16_777_216;
export const MAX_SCREENSHOT_DIMENSION = 2_000;
export const MAX_SCREENSHOT_BYTES = 20 * 1024 * 1024;
export const MAX_RESPONSIVE_WIDTHS = 16;

export const BROWSER_REQUEST_COMMANDS = [
    "open", "goto", "back", "forward", "reload", "load-html", "text", "html",
    "links", "forms", "snapshot", "accessibility", "css", "attrs", "is", "js",
    "click", "fill", "select", "hover", "type", "press", "scroll", "wait", "console",
    "network", "cookies", "storage", "perf", "dialog", "viewport", "screenshot",
    "responsive", "tabs", "tab-new", "tab-select", "tab-close", "cookie", "cookie-import",
    "header", "useragent", "upload", "download", "dialog-accept", "dialog-dismiss",
    "handoff", "resume", "state",
] as const;

export type BrowserRequestCommand = (typeof BROWSER_REQUEST_COMMANDS)[number];
export interface BrowserRequest {
    command: BrowserRequestCommand;
    [key: string]: unknown;
}

type FieldKind = "string" | "number" | "boolean" | "number[]" | "storage-area" | "clip";
type CommandSchema = {
    required?: Readonly<Record<string, FieldKind>>;
    optional?: Readonly<Record<string, FieldKind>>;
};

const NONE: CommandSchema = {};
const TARGET: CommandSchema = {required: {target: "string"}};
const TARGET_VALUE: CommandSchema = {required: {target: "string", value: "string"}};
const SCHEMAS: Record<BrowserRequestCommand, CommandSchema> = {
    open: {required: {url: "string"}},
    goto: {required: {url: "string"}},
    back: NONE,
    forward: NONE,
    reload: NONE,
    "load-html": {required: {path: "string"}},
    text: {optional: {target: "string"}},
    html: {optional: {target: "string"}},
    links: NONE,
    forms: NONE,
    snapshot: NONE,
    accessibility: NONE,
    css: {required: {target: "string", property: "string"}},
    attrs: TARGET,
    is: TARGET,
    js: {required: {script: "string"}},
    click: TARGET,
    fill: TARGET_VALUE,
    select: TARGET_VALUE,
    hover: TARGET,
    type: TARGET_VALUE,
    press: {required: {key: "string"}},
    scroll: {optional: {x: "number", y: "number"}},
    wait: {optional: {ms: "number"}},
    console: {optional: {clear: "boolean"}},
    network: {optional: {clear: "boolean"}},
    cookies: {optional: {valueAccessAuthorized: "boolean"}},
    storage: {optional: {area: "storage-area", valueAccessAuthorized: "boolean"}},
    perf: NONE,
    dialog: NONE,
    viewport: {optional: {width: "number", height: "number"}},
    screenshot: {required: {path: "string"}, optional: {fullPage: "boolean", clip: "clip"}},
    responsive: {required: {path: "string"}, optional: {widths: "number[]", height: "number"}},
    tabs: NONE,
    "tab-new": {optional: {url: "string"}},
    "tab-select": {required: {id: "string"}},
    "tab-close": {optional: {id: "string"}},
    cookie: {required: {name: "string", value: "string"}},
    "cookie-import": {required: {path: "string"}},
    header: {required: {name: "string", value: "string"}, optional: {valueAccessAuthorized: "boolean"}},
    useragent: {required: {value: "string"}},
    upload: {required: {target: "string", path: "string"}},
    download: {required: {url: "string", path: "string"}},
    "dialog-accept": {optional: {value: "string"}},
    "dialog-dismiss": NONE,
    handoff: {optional: {message: "string"}},
    resume: NONE,
    state: NONE,
};

function nonEmptyString(value: unknown, field: string): asserts value is string {
    if (typeof value !== "string" || value.length === 0) {
        throw new Error(`${field} must be a non-empty string`);
    }
    const bytes = Buffer.byteLength(value);
    if (field === "target" && bytes > MAX_SELECTOR_BYTES) {
        throw new Error("Element selector exceeds the size limit");
    }
    if (field === "script" && bytes > MAX_SCRIPT_BYTES) {
        throw new Error("JavaScript script exceeds the size limit");
    }
    if (field === "path" && bytes > MAX_PATH_BYTES) {
        throw new Error("File path exceeds the size limit");
    }
}

function finiteNumber(value: unknown, field: string): asserts value is number {
    if (typeof value !== "number" || !Number.isFinite(value)) {
        throw new Error(`${field} must be a finite number`);
    }
}

function validateField(value: unknown, kind: FieldKind, field: string): void {
    if (kind === "string") {
        nonEmptyString(value, field);
    } else if (kind === "number") {
        finiteNumber(value, field);
    } else if (kind === "boolean") {
        if (typeof value !== "boolean") {throw new Error(`${field} must be a boolean`);}
    } else if (kind === "number[]") {
        if (!Array.isArray(value) || value.length === 0 || value.length > MAX_RESPONSIVE_WIDTHS) {
            throw new Error(`widths must contain 1-${MAX_RESPONSIVE_WIDTHS} entries`);
        }
        for (const entry of value) {finiteNumber(entry, "widths entry");}
    } else if (kind === "storage-area") {
        if (value !== "local" && value !== "session") {throw new Error("area must be local or session");}
    } else {
        if (typeof value !== "object" || value === null || Array.isArray(value)) {
            throw new Error("clip must be an object");
        }
        const clip = value as Record<string, unknown>;
        const keys = Object.keys(clip);
        if (keys.length !== 4 || !["x", "y", "width", "height"].every((key) => keys.includes(key))) {
            throw new Error("clip requires x, y, width, and height");
        }
        for (const key of keys) {finiteNumber(clip[key], `clip.${key}`);}
        if ((clip.width as number) <= 0 || (clip.height as number) <= 0) {
            throw new Error("clip dimensions must be positive");
        }
        if ((clip.width as number) * (clip.height as number) > MAX_SCREENSHOT_PIXELS) {
            throw new Error("clip exceeds the screenshot pixel limit");
        }
    }
}

function validateDimensions(request: Record<string, unknown>): void {
    if (request.command === "viewport") {
        const hasWidth = Object.hasOwn(request, "width");
        const hasHeight = Object.hasOwn(request, "height");
        if (hasWidth !== hasHeight) {throw new Error("viewport width and height must be provided together");}
        if (hasWidth) {
            const width = request.width as number;
            const height = request.height as number;
            if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1
                || width * height > MAX_SCREENSHOT_PIXELS) {
                throw new Error("viewport exceeds the pixel limit");
            }
        }
    }
    if (request.command === "responsive") {
        const widths = (request.widths ?? [375, 768, 1024, 1440]) as number[];
        const height = (request.height ?? 900) as number;
        if (!Number.isInteger(height) || height < 1) {throw new Error("responsive height must be positive");}
        for (const width of widths) {
            if (!Number.isInteger(width) || width < 1 || width * height > MAX_SCREENSHOT_PIXELS) {
                throw new Error("responsive width exceeds the pixel limit");
            }
        }
    }
    if (request.command === "wait" && (request.ms as number | undefined) !== undefined) {
        const ms = request.ms as number;
        if (!Number.isInteger(ms) || ms < 0 || ms > 300_000) {throw new Error("wait duration is outside the allowed range");}
    }
}

export function parseBrowserRequest(value: unknown): BrowserRequest {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
        throw new Error("Browser request must be a JSON object");
    }
    const request = value as Record<string, unknown>;
    if (typeof request.command !== "string" || !Object.hasOwn(SCHEMAS, request.command)) {
        throw new Error("Unknown browser command");
    }
    const command = request.command as BrowserRequestCommand;
    const schema = SCHEMAS[command];
    const required = schema.required ?? {};
    const optional = schema.optional ?? {};
    const allowed = new Set(["command", ...Object.keys(required), ...Object.keys(optional)]);
    for (const key of Object.keys(request)) {
        if (!allowed.has(key)) {throw new Error(`Unknown field '${key}' for ${command}`);}
    }
    for (const [field, kind] of Object.entries(required)) {
        if (!Object.hasOwn(request, field)) {throw new Error(`${field} is required for ${command}`);}
        validateField(request[field], kind, field);
    }
    for (const [field, kind] of Object.entries(optional)) {
        if (Object.hasOwn(request, field)) {validateField(request[field], kind, field);}
    }
    validateDimensions(request);
    return request as BrowserRequest;
}

const BLOCKED_METADATA_HOSTS = new Set([
    "169.254.169.254",
    "100.100.100.200",
    "fe80::1",
    "::ffff:169.254.169.254",
    "::ffff:a9fe:a9fe",
    "::a9fe:a9fe",
    "metadata.google.internal",
    "metadata.azure.internal",
]);
const BLOCKED_IPV6_PREFIXES = ["fc", "fd", "fe8", "fe9", "fea", "feb"];

function normalizedHostname(value: string): string {
    let hostname = value.toLowerCase().replace(/^\[|\]$/g, "");
    if (hostname.endsWith(".")) {hostname = hostname.slice(0, -1);}
    return hostname;
}

function blockedIpv6(value: string): boolean {
    const hostname = normalizedHostname(value);
    return hostname.includes(":")
        && BLOCKED_IPV6_PREFIXES.some((prefix) => hostname.startsWith(prefix));
}

function blockedMetadataHost(value: string): boolean {
    const hostname = normalizedHostname(value);
    if (BLOCKED_METADATA_HOSTS.has(hostname) || blockedIpv6(hostname)) {return true;}
    try {
        const normalized = normalizedHostname(new URL(`http://${hostname}`).hostname);
        return BLOCKED_METADATA_HOSTS.has(normalized) || blockedIpv6(normalized);
    } catch {
        return false;
    }
}

export function validateBrowserUrl(input: string): string {
    nonEmptyString(input, "url");
    const localWithoutScheme = /^(?:localhost|127(?:\.\d{1,3}){3}|\[::1\])(?::\d+)?(?:\/|$)/i.test(input);
    const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(input) || /^[a-z][a-z0-9+.-]*:/i.test(input);
    const candidate = localWithoutScheme ? `http://${input}` : hasScheme ? input : `https://${input}`;
    let url: URL;
    try {
        url = new URL(candidate);
    } catch {
        throw new Error("Invalid URL");
    }
    if (!url.protocol || !["http:", "https:"].includes(url.protocol)) {
        throw new Error(`URL scheme ${url.protocol} is not allowed`);
    }
    if (url.username || url.password) {throw new Error("Credentials in URLs are not allowed");}
    if (blockedMetadataHost(url.hostname)) {
        throw new Error(`Blocked cloud metadata endpoint: ${url.hostname}`);
    }
    return url.href;
}

export async function validateBrowserNavigationUrl(input: string): Promise<string> {
    const href = validateBrowserUrl(input);
    const url = new URL(href);
    const hostname = normalizedHostname(url.hostname);
    const isLoopback = hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";
    const isPrivate = /^(10\.|172\.(1[6-9]|2[0-9]|3[01])\.|192\.168\.)/.test(hostname);
    if (isLoopback || isPrivate) {return href;}
    try {
        const {resolve4, resolve6} = await import("node:dns/promises");
        const [ipv4, ipv6] = await Promise.all([
            resolve4(hostname).catch(() => []),
            resolve6(hostname).catch(() => []),
        ]);
        if ([...ipv4, ...ipv6].some(blockedMetadataHost)) {
            throw new Error(`Blocked cloud metadata endpoint resolved from: ${url.hostname}`);
        }
    } catch (error) {
        if ((error as Error).message.startsWith("Blocked cloud metadata endpoint")) {throw error;}
    }
    return href;
}

function nearestExisting(path: string): {existing: string; suffix: string[]} {
    const suffix: string[] = [];
    let cursor = path;
    while (!existsSync(cursor)) {
        const parent = dirname(cursor);
        if (parent === cursor) {throw new Error("No existing ancestor for path");}
        suffix.unshift(cursor.slice(parent.length + (parent.endsWith(sep) ? 0 : 1)));
        cursor = parent;
    }
    return {existing: realpathSync(cursor), suffix};
}

export function validateBrowserPath(
    path: string,
    roots: string[],
    options: {mustExist?: boolean} = {},
): string {
    nonEmptyString(path, "path");
    if (path.includes("\0")) {throw new Error("File path contains a null byte");}
    const absolute = resolve(path);
    const nearest = nearestExisting(absolute);
    const candidate = resolve(nearest.existing, ...nearest.suffix);
    const allowed = roots.some((root) => {
        const base = nearestExisting(resolve(root));
        const resolvedRoot = resolve(base.existing, ...base.suffix);
        const rel = relative(resolvedRoot, candidate);
        return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
    });
    if (!allowed) {throw new Error("Path is outside the allowed directories");}
    if (options.mustExist && (!existsSync(candidate) || !statSync(candidate).isFile())) {
        throw new Error("Path must be an existing regular file");
    }
    return candidate;
}

const SECRET_KEY = /authorization|cookie|set-cookie|password|secret|token|credential|api.?key|session/i;
export function isSensitiveHeader(name: string): boolean {
    return /^(?:authorization|cookie|proxy-authorization|x-api-key)$/i.test(name.trim());
}

export function redactBrowserValue(value: unknown, key = ""): unknown {
    if (SECRET_KEY.test(key)) {return "[REDACTED]";}
    if (Array.isArray(value)) {return value.map((item) => redactBrowserValue(item));}
    if (typeof value === "object" && value !== null) {
        return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, redactBrowserValue(item, name)]));
    }
    return value;
}
