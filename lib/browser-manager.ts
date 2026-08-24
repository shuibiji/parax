import {chmodSync, mkdirSync, readFileSync, statSync, writeFileSync} from "node:fs";
import {basename, dirname, join, resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {
    chromium,
    type Browser,
    type BrowserContext,
    type Dialog,
    type Locator,
    type Page,
} from "playwright";

import {
    MAX_DOWNLOAD_BYTES,
    MAX_HTML_BYTES,
    MAX_SCREENSHOT_BYTES,
    MAX_SCREENSHOT_PIXELS,
    MAX_UPLOAD_BYTES,
    isSensitiveHeader,
    parseBrowserRequest,
    redactBrowserValue,
    validateBrowserPath,
    validateBrowserUrl,
    type BrowserRequest,
} from "./browser-commands.ts";
import {
    acquireBrowserProfileLock,
    readBrowserSession,
    writeBrowserSession,
    type BrowserPaths,
    type BrowserProfileLock,
    type BrowserSessionState,
} from "./browser-state.ts";

export interface BrowserManagerOptions {
    slug: string;
    paths: BrowserPaths;
    allowedDirectories: string[];
    headless?: boolean;
    executablePath?: string;
    cdpEndpoint?: string;
    viewport?: {width: number; height: number};
}

type ElementRef = {
    generation: number;
    pageId: string;
    locator: Locator;
};

type DialogAction = {action: "accept" | "dismiss"; value?: string};
type DialogRecord = {type: string; message: string; action: "accepted" | "dismissed" | "dismissed-default"};

const MAX_BUFFER_ENTRIES = 500;
const SENSITIVE_QUERY_KEY = /auth|code|credential|key|password|secret|session|signature|token/i;

function redactText(value: string): string {
    return value
        .replace(/\bBearer\s+[A-Za-z0-9._~+\/-]+=*/gi, "Bearer [REDACTED]")
        .replace(/((?:authorization|cookie|password|secret|token|api[_-]?key)\s*[=:]\s*)[^\s,;]+/gi, "$1[REDACTED]");
}

function redactUrl(value: string): string {
    try {
        const url = new URL(value);
        if (url.username) {url.username = "[REDACTED]";}
        if (url.password) {url.password = "[REDACTED]";}
        for (const key of [...url.searchParams.keys()]) {
            if (SENSITIVE_QUERY_KEY.test(key)) {url.searchParams.set(key, "[REDACTED]");}
        }
        const fragment = new URLSearchParams(url.hash.replace(/^#/, ""));
        let changedFragment = false;
        for (const key of [...fragment.keys()]) {
            if (!SENSITIVE_QUERY_KEY.test(key)) {continue;}
            fragment.set(key, "[REDACTED]");
            changedFragment = true;
        }
        if (changedFragment) {url.hash = fragment.toString();}
        return url.href;
    } catch {
        return redactText(value);
    }
}

function boundedPush<T>(values: T[], value: T): void {
    values.push(value);
    if (values.length > MAX_BUFFER_ENTRIES) {values.splice(0, values.length - MAX_BUFFER_ENTRIES);}
}

export class BrowserManager {
    private context: BrowserContext | null = null;
    private connectedBrowser: Browser | null = null;
    private ownsContext = true;
    private readonly pages = new Map<string, Page>();
    private readonly generations = new Map<string, number>();
    private readonly refs = new Map<string, ElementRef>();
    private activeId: string | null = null;
    private nextTab = 1;
    private profileLock: BrowserProfileLock | null = null;
    private recovering = false;
    private stopping = false;
    private shutdownTimeoutMs = 5_000;
    private ephemeralStorageLost = false;
    private activeCommands = 0;
    private readonly consoleEntries: unknown[] = [];
    private readonly networkEntries: unknown[] = [];
    private headers: Record<string, string> = {};
    private nextDialogAction: DialogAction | null = null;
    private lastDialog: DialogRecord | null = null;

    constructor(private readonly options: BrowserManagerOptions) {
        if (options.allowedDirectories.length === 0) {throw new Error("At least one allowed browser directory is required");}
    }

    async start(): Promise<void> {
        if (this.context) {return;}
        mkdirSync(this.options.paths.profileDir, {recursive: true, mode: 0o700});
        chmodSync(this.options.paths.profileDir, 0o700);
        this.profileLock = acquireBrowserProfileLock(this.options.paths.profileLockFile);
        if (!this.profileLock) {throw new Error("Browser profile is locked by another live process");}
        const previous = readBrowserSession(this.options.paths.sessionFile);
        try {
            await this.launch(previous !== null);
        } catch (error) {
            this.profileLock.release();
            this.profileLock = null;
            throw error;
        }
    }

    private markDisconnected(): void {
        if (this.stopping) {return;}
        this.context = null;
        this.connectedBrowser = null;
        this.pages.clear();
        this.generations.clear();
        this.refs.clear();
        this.activeId = null;
        this.ephemeralStorageLost = true;
    }

    private async launch(ephemeralStorageLost: boolean): Promise<void> {
        this.pages.clear();
        this.generations.clear();
        this.refs.clear();
        this.activeId = null;
        this.ephemeralStorageLost = this.ephemeralStorageLost || ephemeralStorageLost;

        if (this.options.cdpEndpoint) {
            this.connectedBrowser = await chromium.connectOverCDP(this.options.cdpEndpoint);
            this.connectedBrowser.on("disconnected", () => this.markDisconnected());
            this.context = this.connectedBrowser.contexts()[0] ?? await this.connectedBrowser.newContext();
            this.ownsContext = false;
        } else {
            this.context = await chromium.launchPersistentContext(this.options.paths.profileDir, {
                headless: this.options.headless !== false,
                executablePath: this.options.executablePath,
                viewport: this.options.viewport ?? {width: 1280, height: 720},
            });
            this.connectedBrowser = this.context.browser();
            this.connectedBrowser?.on("disconnected", () => this.markDisconnected());
            this.context.on("close", () => this.markDisconnected());
            this.ownsContext = true;
        }

        const saved = readBrowserSession(this.options.paths.sessionFile);
        const existing = this.context.pages();
        if (saved?.tabs.length) {
            for (let index = 0; index < saved.tabs.length; index++) {
                const page = existing[index] ?? await this.context.newPage();
                const tab = saved.tabs[index]!;
                this.trackPage(page, tab.id);
                if (tab.url && tab.url !== "about:blank" && page.url() !== tab.url) {
                    await page.goto(tab.url, {waitUntil: "domcontentloaded"}).catch(() => undefined);
                }
            }
            for (const page of existing.slice(saved.tabs.length)) {await page.close().catch(() => undefined);}
            this.activeId = saved.activeTabId && this.pages.has(saved.activeTabId)
                ? saved.activeTabId
                : saved.tabs[0]!.id;
        } else {
            for (const page of existing) {this.trackPage(page);}
            if (this.pages.size === 0) {this.trackPage(await this.context.newPage());}
        }
        this.context.on("page", (page) => {
            if (![...this.pages.values()].includes(page)) {
                this.activeId = this.trackPage(page);
                void this.persist();
            }
        });
        await this.persist();
    }

    private trackPage(page: Page, requestedId?: string): string {
        for (const [id, current] of this.pages) {
            if (current === page) {return id;}
        }
        const id = requestedId ?? this.newTabId();
        const numeric = /^tab-(\d+)$/.exec(id)?.[1];
        if (numeric) {this.nextTab = Math.max(this.nextTab, Number(numeric) + 1);}
        this.pages.set(id, page);
        this.generations.set(id, 0);
        this.activeId ??= id;

        page.on("framenavigated", (frame) => {
            if (frame === page.mainFrame()) {
                this.invalidateRefs(id);
                void this.persist();
            }
        });
        page.on("console", (message) => {
            boundedPush(this.consoleEntries, {
                type: message.type(),
                text: redactText(message.text()),
            });
        });
        page.on("request", (request) => {
            boundedPush(this.networkEntries, redactBrowserValue({
                method: request.method(),
                url: redactUrl(request.url()),
                headers: request.headers(),
            }));
        });
        page.on("dialog", (dialog) => void this.handleDialog(dialog));
        return id;
    }

    private async pruneClosedPages(): Promise<void> {
        let changed = false;
        for (const [id, page] of [...this.pages]) {
            if (!page.isClosed()) {continue;}
            this.removePage(id, page);
            changed = true;
        }
        if (this.pages.size === 0 && this.context) {
            this.activeId = this.trackPage(await this.context.newPage());
            changed = true;
        }
        if (changed) {await this.persist();}
    }

    private removePage(id: string, page: Page): void {
        if (this.pages.get(id) !== page) {return;}
        this.pages.delete(id);
        this.generations.delete(id);
        this.invalidateRefs(id);
        if (this.activeId === id) {this.activeId = this.pages.keys().next().value ?? null;}
    }

    private newTabId(): string {
        while (this.pages.has(`tab-${this.nextTab}`)) {this.nextTab++;}
        return `tab-${this.nextTab++}`;
    }

    private async handleDialog(dialog: Dialog): Promise<void> {
        const action = this.nextDialogAction;
        this.nextDialogAction = null;
        const base = {type: dialog.type(), message: redactText(dialog.message())};
        try {
            if (action?.action === "accept") {
                await dialog.accept(action.value);
                this.lastDialog = {...base, action: "accepted"};
            } else {
                await dialog.dismiss();
                this.lastDialog = {...base, action: action ? "dismissed" : "dismissed-default"};
            }
        } catch {
            this.lastDialog = {...base, action: "dismissed-default"};
        }
    }

    private page(): Page {
        const page = this.activeId ? this.pages.get(this.activeId) : null;
        if (!page || page.isClosed()) {throw new Error("No active browser tab");}
        return page;
    }

    private invalidateRefs(pageId: string): void {
        this.generations.set(pageId, (this.generations.get(pageId) ?? 0) + 1);
        for (const [ref, value] of this.refs) {
            if (value.pageId === pageId) {this.refs.delete(ref);}
        }
    }

    private target(input: unknown): Locator {
        if (typeof input !== "string" || !input) {throw new Error("Element target is required");}
        if (!input.startsWith("@")) {return this.page().locator(input);}
        const value = this.refs.get(input);
        if (!value || value.pageId !== this.activeId
            || value.generation !== this.generations.get(value.pageId)) {
            throw new Error(`Stale element ref: ${input}`);
        }
        return value.locator;
    }

    private async persist(): Promise<void> {
        const tabs = await Promise.all([...this.pages].map(async ([id, page], order) => ({
            id,
            url: redactUrl(page.url()),
            title: redactText(await page.title().catch(() => "")),
            order,
        })));
        const session: BrowserSessionState = {
            version: 1,
            slug: this.options.slug,
            activeTabId: this.activeId,
            ephemeralStorageLost: this.ephemeralStorageLost,
            tabs,
        };
        writeBrowserSession(this.options.paths.sessionFile, session);
    }

    private async ensureContext(): Promise<void> {
        if (this.context) {return;}
        if (this.recovering) {throw new Error("Browser recovery is already in progress");}
        this.recovering = true;
        try {
            await this.launch(true);
        } finally {
            this.recovering = false;
        }
    }

    async execute(raw: BrowserRequest): Promise<unknown> {
        const request = parseBrowserRequest(raw);
        this.activeCommands++;
        try {
            await this.ensureContext();
            await this.pruneClosedPages();
            return await this.executeReady(request);
        } finally {
            this.activeCommands--;
        }
    }

    private async executeReady(request: BrowserRequest): Promise<unknown> {
        const page = this.page();
        switch (request.command) {
            case "open":
            case "goto": {
                const url = validateBrowserUrl(request.url as string);
                await page.goto(url, {waitUntil: "domcontentloaded"});
                await this.persist();
                return {url: page.url()};
            }
            case "back":
                await page.goBack({waitUntil: "domcontentloaded"});
                await this.persist();
                return {url: page.url()};
            case "forward":
                await page.goForward({waitUntil: "domcontentloaded"});
                await this.persist();
                return {url: page.url()};
            case "reload":
                await page.reload({waitUntil: "domcontentloaded"});
                await this.persist();
                return {url: page.url()};
            case "load-html": {
                const path = validateBrowserPath(request.path as string, this.options.allowedDirectories, {mustExist: true});
                if (statSync(path).size > MAX_HTML_BYTES) {throw new Error("HTML file exceeds the size limit");}
                await page.goto(pathToFileURL(path).href, {waitUntil: "load"});
                await this.persist();
                return {url: page.url()};
            }
            case "text":
                return {text: await page.locator((request.target as string | undefined) ?? "body").textContent()};
            case "html":
                return {html: request.target ? await this.target(request.target).innerHTML() : await page.content()};
            case "links":
                return {links: await page.locator("a").evaluateAll((items) => items.map((item) => ({
                    text: item.textContent?.trim() ?? "",
                    href: (item as unknown as {href: string}).href,
                })))};
            case "forms":
                return {forms: await page.locator("form").evaluateAll((items) => items.map((item) => ({
                    action: (item as unknown as {action: string}).action,
                    method: (item as unknown as {method: string}).method,
                })))};
            case "snapshot":
            case "accessibility":
                return this.snapshot();
            case "css":
                return {value: await this.target(request.target).evaluate(
                    (element, property) => (globalThis as unknown as {
                        getComputedStyle(target: unknown): {getPropertyValue(name: string): string};
                    }).getComputedStyle(element).getPropertyValue(property),
                    request.property as string,
                )};
            case "attrs":
                return {attributes: await this.target(request.target).evaluate((element) =>
                    Object.fromEntries([...element.attributes].map((attribute) => [attribute.name, attribute.value])))};
            case "is": {
                const target = this.target(request.target);
                return {
                    visible: await target.isVisible(),
                    enabled: await target.isEnabled(),
                    checked: await target.isChecked().catch(() => false),
                };
            }
            case "js":
                return {value: redactBrowserValue(await page.evaluate(request.script as string))};
            case "click":
                await this.target(request.target).click();
                return {clicked: true};
            case "fill":
                await this.target(request.target).fill(request.value as string);
                return {filled: true};
            case "select":
                return {values: await this.target(request.target).selectOption(request.value as string)};
            case "hover":
                await this.target(request.target).hover();
                return {hovered: true};
            case "type":
                await this.target(request.target).pressSequentially(request.value as string);
                return {typed: true};
            case "press":
                await page.locator("body").press(request.key as string);
                return {pressed: true};
            case "scroll":
                await page.evaluate(([x, y]) => (globalThis as unknown as {
                    scrollBy(x: number, y: number): void;
                }).scrollBy(x, y), [request.x ?? 0, request.y ?? 500] as [number, number]);
                return {scrolled: true};
            case "wait":
                await page.waitForTimeout((request.ms as number | undefined) ?? 1000);
                return {waitedMs: request.ms ?? 1000};
            case "console": {
                const entries = [...this.consoleEntries];
                if (request.clear === true) {this.consoleEntries.length = 0;}
                return {entries};
            }
            case "network": {
                const entries = [...this.networkEntries];
                if (request.clear === true) {this.networkEntries.length = 0;}
                return {entries};
            }
            case "cookies":
                return {cookies: (await this.context!.cookies()).map((cookie) => ({
                    name: cookie.name,
                    domain: cookie.domain,
                    path: cookie.path,
                    expires: cookie.expires,
                    httpOnly: cookie.httpOnly,
                    secure: cookie.secure,
                    sameSite: cookie.sameSite,
                    value: request.valueAccessAuthorized === true ? cookie.value : "[REDACTED]",
                }))};
            case "storage": {
                const area = request.area === "session" ? "sessionStorage" : "localStorage";
                return {
                    area: request.area ?? "local",
                    entries: await page.evaluate(
                        ([name, authorized]) => {
                            const storage = globalThis[name as "localStorage" | "sessionStorage"];
                            return Array.from({length: storage.length}, (_, index) => {
                                const key = storage.key(index)!;
                                return {name: key, value: authorized ? storage.getItem(key) : "[REDACTED]"};
                            });
                        },
                        [area, request.valueAccessAuthorized === true] as const,
                    ),
                };
            }
            case "perf":
                return {timing: await page.evaluate(() => {
                    const entries = (performance.getEntriesByType as unknown as (type: string) => Array<{toJSON(): unknown}>)("navigation");
                    return entries[0]?.toJSON() ?? {};
                })};
            case "dialog":
                return {pending: false, last: this.lastDialog};
            case "viewport":
                if (request.width !== undefined) {
                    await page.setViewportSize({width: request.width as number, height: request.height as number});
                }
                return {viewport: page.viewportSize()};
            case "screenshot":
                return this.screenshot(page, request);
            case "responsive":
                return this.responsive(page, request);
            case "tabs":
                return {
                    activeTabId: this.activeId,
                    tabs: await Promise.all([...this.pages].map(async ([id, current], order) => ({
                        id,
                        order,
                        url: redactUrl(current.url()),
                        title: redactText(await current.title()),
                    }))),
                };
            case "tab-new": {
                const created = await this.context!.newPage();
                const id = this.trackPage(created);
                this.activeId = id;
                if (request.url) {await created.goto(validateBrowserUrl(request.url as string), {waitUntil: "domcontentloaded"});}
                await created.bringToFront();
                await this.persist();
                return {id};
            }
            case "tab-select": {
                const id = request.id as string;
                const selected = this.pages.get(id);
                if (!selected) {throw new Error("Unknown tab id");}
                this.activeId = id;
                await selected.bringToFront();
                await this.persist();
                return {id};
            }
            case "tab-close": {
                const id = (request.id as string | undefined) ?? this.activeId;
                const selected = id ? this.pages.get(id) : null;
                if (!id || !selected) {throw new Error("Unknown tab id");}
                await selected.close();
                this.removePage(id, selected);
                if (this.pages.size === 0) {this.activeId = this.trackPage(await this.context!.newPage());}
                await this.persist();
                return {closed: id};
            }
            case "cookie": {
                const current = new URL(page.url());
                if (!/^https?:$/.test(current.protocol)) {throw new Error("Cookies require an HTTP or HTTPS page");}
                await this.context!.addCookies([{
                    name: request.name as string,
                    value: request.value as string,
                    domain: current.hostname,
                    path: "/",
                    expires: Math.floor(Date.now() / 1000) + 30 * 24 * 60 * 60,
                }]);
                return {name: request.name, value: "[REDACTED]"};
            }
            case "cookie-import":
                return this.importCookies(request.path as string);
            case "header": {
                const name = (request.name as string).toLowerCase();
                if (isSensitiveHeader(name) && request.valueAccessAuthorized !== true) {
                    throw new Error("Sensitive header requires current-run authorization");
                }
                this.headers[name] = request.value as string;
                await this.context!.setExtraHTTPHeaders(this.headers);
                return {name, value: "[REDACTED]"};
            }
            case "useragent":
                this.headers["user-agent"] = request.value as string;
                await this.context!.setExtraHTTPHeaders(this.headers);
                return {userAgent: request.value};
            case "upload": {
                const path = validateBrowserPath(request.path as string, this.options.allowedDirectories, {mustExist: true});
                if (statSync(path).size > MAX_UPLOAD_BYTES) {throw new Error("Upload exceeds the size limit");}
                await this.target(request.target).setInputFiles(path);
                return {uploaded: path};
            }
            case "download":
                return this.download(request.url as string, request.path as string);
            case "dialog-accept":
                this.nextDialogAction = {action: "accept", value: request.value as string | undefined};
                return {armed: true, action: "accept"};
            case "dialog-dismiss":
                this.nextDialogAction = {action: "dismiss"};
                return {armed: true, action: "dismiss"};
        }
    }

    private async snapshot(): Promise<{items: Array<Record<string, unknown>>}> {
        const page = this.page();
        const pageId = this.activeId!;
        const generation = this.generations.get(pageId) ?? 0;
        const locator = page.locator("a,button,input,select,textarea,[role]");
        const count = Math.min(await locator.count(), 500);
        const items: Array<Record<string, unknown>> = [];
        for (let index = 0; index < count; index++) {
            const item = locator.nth(index);
            const details = await item.evaluate((element) => ({
                tag: element.tagName.toLowerCase(),
                role: element.getAttribute("role"),
                name: element.getAttribute("aria-label")
                    ?? (element as unknown as {labels?: ArrayLike<{textContent: string | null}>}).labels?.[0]?.textContent?.trim()
                    ?? element.textContent?.trim()
                    ?? "",
                type: element.getAttribute("type"),
            }));
            const ref = `@e${index + 1}`;
            this.refs.set(ref, {generation, pageId, locator: item});
            items.push({ref, ...details});
        }
        return {items};
    }

    private async screenshot(page: Page, request: BrowserRequest): Promise<{path: string; bytes: number}> {
        const path = validateBrowserPath(request.path as string, this.options.allowedDirectories);
        const clip = request.clip as {x: number; y: number; width: number; height: number} | undefined;
        if (!clip && request.fullPage === true) {
            const dimensions = await page.evaluate(`({
                width: Math.max(document.documentElement.scrollWidth, document.body?.scrollWidth ?? 0),
                height: Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight ?? 0),
            })`) as {width: number; height: number};
            if (dimensions.width * dimensions.height > MAX_SCREENSHOT_PIXELS) {
                throw new Error("Full-page screenshot exceeds the pixel limit");
            }
        }
        const image = await page.screenshot({fullPage: request.fullPage === true, clip});
        if (image.byteLength > MAX_SCREENSHOT_BYTES) {throw new Error("Screenshot exceeds the output size limit");}
        mkdirSync(dirname(path), {recursive: true, mode: 0o700});
        writeFileSync(path, image, {mode: 0o600});
        return {path, bytes: image.byteLength};
    }

    private async responsive(page: Page, request: BrowserRequest): Promise<{captures: Array<{width: number; path: string; bytes: number}>}> {
        const directory = validateBrowserPath(request.path as string, this.options.allowedDirectories);
        mkdirSync(directory, {recursive: true, mode: 0o700});
        const widths = (request.widths as number[] | undefined) ?? [375, 768, 1024, 1440];
        const height = (request.height as number | undefined) ?? 900;
        const previous = page.viewportSize();
        const captures: Array<{width: number; path: string; bytes: number}> = [];
        try {
            for (const width of widths) {
                await page.setViewportSize({width, height});
                const image = await page.screenshot();
                if (image.byteLength > MAX_SCREENSHOT_BYTES) {throw new Error("Responsive screenshot exceeds the output size limit");}
                const path = join(directory, `${width}.png`);
                writeFileSync(path, image, {mode: 0o600});
                captures.push({width, path, bytes: image.byteLength});
            }
        } finally {
            if (previous) {await page.setViewportSize(previous);}
        }
        return {captures};
    }

    private async importCookies(pathInput: string): Promise<{imported: number}> {
        const path = validateBrowserPath(pathInput, this.options.allowedDirectories, {mustExist: true});
        if (statSync(path).size > MAX_UPLOAD_BYTES) {throw new Error("Cookie import exceeds the size limit");}
        const parsed = JSON.parse(readFileSync(path, "utf8")) as unknown;
        if (!Array.isArray(parsed)) {throw new Error("Cookie import must be an array of cookies");}
        const cookies = parsed.map((value, index) => {
            if (typeof value !== "object" || value === null || Array.isArray(value)) {
                throw new Error(`Cookie ${index} must be an object`);
            }
            const cookie = value as Record<string, unknown>;
            if (typeof cookie.name !== "string" || !cookie.name || typeof cookie.value !== "string") {
                throw new Error(`Cookie ${index} requires name and value strings`);
            }
            if (typeof cookie.url !== "string" && typeof cookie.domain !== "string") {
                throw new Error(`Cookie ${index} requires url or domain`);
            }
            return cookie as Parameters<BrowserContext["addCookies"]>[0][number];
        });
        await this.context!.addCookies(cookies);
        return {imported: cookies.length};
    }

    private async download(urlInput: string, pathInput: string): Promise<{path: string; bytes: number}> {
        const url = validateBrowserUrl(urlInput);
        const path = validateBrowserPath(pathInput, this.options.allowedDirectories);
        const response = await this.context!.request.get(url);
        if (!response.ok()) {throw new Error(`Download failed with HTTP ${response.status()}`);}
        const declared = Number(response.headers()["content-length"] ?? 0);
        if (declared > MAX_DOWNLOAD_BYTES) {throw new Error("Download exceeds the output size limit");}
        const bytes = await response.body();
        if (bytes.byteLength > MAX_DOWNLOAD_BYTES) {throw new Error("Download exceeds the output size limit");}
        mkdirSync(dirname(path), {recursive: true, mode: 0o700});
        writeFileSync(path, bytes, {mode: 0o600});
        return {path, bytes: bytes.byteLength};
    }

    private async waitForShutdown(operation: Promise<unknown>, label: string): Promise<void> {
        let timeout: ReturnType<typeof setTimeout> | undefined;
        try {
            await Promise.race([
                operation,
                new Promise<never>((_, reject) => {
                    timeout = setTimeout(
                        () => reject(new Error(`Timed out waiting for ${label}`)),
                        this.shutdownTimeoutMs,
                    );
                }),
            ]);
        } finally {
            if (timeout !== undefined) {clearTimeout(timeout);}
        }
    }

    async stop(): Promise<void> {
        if (this.stopping) {return;}
        this.stopping = true;
        let stopped = false;
        try {
            if (this.context) {
                await this.waitForShutdown(
                    this.persist().catch(() => undefined),
                    "browser session persistence",
                ).catch(() => undefined);
            }
            if (this.ownsContext && this.context) {
                try {
                    await this.waitForShutdown(this.context.close(), "browser context shutdown");
                } catch (contextError) {
                    if (!this.connectedBrowser) {throw contextError;}
                    await this.waitForShutdown(
                        this.connectedBrowser.close(),
                        "browser process shutdown",
                    );
                }
            }
            stopped = true;
        } finally {
            if (stopped) {
                this.context = null;
                this.connectedBrowser = null;
                this.pages.clear();
                this.generations.clear();
                this.refs.clear();
                this.activeId = null;
                this.profileLock?.release();
                this.profileLock = null;
            }
            this.stopping = false;
        }
    }

    isActive(): boolean {
        return this.activeCommands > 0;
    }
}
