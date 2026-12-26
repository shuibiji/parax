/**
 * @fileoverview 管理浏览器生命周期、页面状态与受控命令执行
 */

import {mkdirSync, readFileSync, statSync, writeFileSync} from "node:fs";
import {basename, dirname, join} from "node:path";
import {fileURLToPath, pathToFileURL} from "node:url";
import {isDeepStrictEqual} from "node:util";
import {
    chromium,
    request as playwrightRequest,
    type APIRequestContext,
    type APIResponse,
    type Browser,
    type BrowserContext,
    type Dialog,
    type Locator,
    type Page,
    type Request,
} from "playwright";

import {
    DEFAULT_RESPONSIVE_VIEWPORT,
    MAX_DOWNLOAD_BYTES,
    MAX_HTML_BYTES,
    MAX_SCREENSHOT_BYTES,
    MAX_SCREENSHOT_DIMENSION,
    MAX_UPLOAD_BYTES,
    isSensitiveHeader,
    redactBrowserValue,
    validateBrowserNavigationUrl,
    validateBrowserPath,
    type BrowserRequest,
} from "./browser-commands.ts";
import {
    cleanBrowserText,
    cleanupHiddenBrowserElements,
    markHiddenBrowserElements,
    wrapUntrustedPageContent,
} from "./browser-content-security.ts";
import {redactText, redactUrl} from "../safety/sensitive-scan.ts";
import {appendBrowserLog} from "./browser-logs.ts";
import {resolveBrowserExecutablePath} from "./browser-chromium.ts";
import {
    acquireBrowserProfileLock,
    browserPathKey,
    cleanBrowserSingletonLocks,
    type BrowserPaths,
    type BrowserProfileLock,
} from "./browser-state.ts";
import {
    shouldSpawnBrowserXvfb,
    spawnBrowserXvfb,
    type BrowserXvfbHandle,
} from "./browser-xvfb.ts";

// 浏览器管理器的启动配置与路径边界
interface BrowserManagerOptions {
    paths: BrowserPaths;
    allowedDirectories: string[];
    headless?: boolean;
    executablePath?: string;
    cdpEndpoint?: string;
}

// 页面快照中可复用的元素引用
type ElementRef = {
    generation: number;
    pageId: string;
    locator: Locator;
};

// 请求开始时记录的内容及随后收到的结果
type NetworkEntry = {
    method: string;
    url: string;
    headers: Record<string, string>;
    status?: number;
    failure?: string;
};

// 下一次浏览器对话框的处理动作
type DialogAction = {action: "accept" | "dismiss"; value?: string};
// 最近一次浏览器对话框的处理记录
type DialogRecord = {
    type: string;
    message: string;
    action: "accepted" | "dismissed" | "dismissed-default";
};
// 页面在人机交接期间需要保留的状态
type HandoffPageState = {
    url: string;
    active: boolean;
    localStorage: Record<string, string>;
    sessionStorage: Record<string, string>;
};
// 人机交接期间需要保留的浏览器状态
type HandoffState = {
    cookies: Awaited<ReturnType<BrowserContext["cookies"]>>;
    pages: HandoffPageState[];
};
// 截图缩放前后的尺寸信息
type ScreenshotSize = {
    resized: boolean;
    width: number;
    height: number;
    originalWidth: number;
    originalHeight: number;
};

// 控制台和网络记录各自保留的最大条目数
const MAX_BUFFER_ENTRIES = 500;
// 快照中不经过页面内容包装的可信字段
const TRUSTED_SNAPSHOT_FIELDS = new Set(["ref"]);

/**
 * 向有界列表追加一项并移除最旧的溢出项
 *
 * @param values 待更新的列表
 * @param value 要追加的值
 */
function boundedPush<T>(values: T[], value: T): void {
    values.push(value);
    if (values.length > MAX_BUFFER_ENTRIES) {
        values.splice(0, values.length - MAX_BUFFER_ENTRIES);
    }
}

/**
 * 尽力记录诊断信息，保留页面动作本身的结果
 * @param path 日志路径
 * @param record 已脱敏的事件记录
 */
function recordLog(path: string, record: Record<string, unknown>): void {
    try {
        appendBrowserLog(path, record);
    } catch {
        // 磁盘日志失败时仍可读取内存记录
    }
}

/**
 * 仅在显式导航期间检查主文档的每次重定向
 * @param page 当前标签页
 * @param navigate 本次导航操作
 */
async function checkedNavigation(page: Page, navigate: () => ReturnType<Page["goto"]>) {
    const session = await page.context().newCDPSession(page);
    let blocked: unknown;
    let mainFrameId: string;
    /**
     * 校验主帧重定向，允许在途请求随导航会话一起结束
     * @param event 暂停的文档请求
     */
    const onPaused: Parameters<typeof session.on<"Fetch.requestPaused">>[1] = async (event) => {
        const {requestId, frameId, redirectedRequestId, request} = event;
        if (redirectedRequestId && frameId === mainFrameId) {
            try {
                await validateBrowserNavigationUrl(request.url);
            } catch (error) {
                blocked = error;
                await session.send("Fetch.failRequest", {requestId, errorReason: "BlockedByClient"}).catch(() => undefined);
                return;
            }
        }
        await session.send("Fetch.continueRequest", {requestId}).catch(() => undefined);
    };
    try {
        mainFrameId = (await session.send("Page.getFrameTree")).frameTree.frame.id;
        session.on("Fetch.requestPaused", onPaused);
        await session.send("Fetch.enable", {patterns: [{resourceType: "Document"}]});
        return await navigate();
    } catch (error) {
        throw blocked ?? error;
    } finally {
        session.off("Fetch.requestPaused", onPaused);
        await session.detach();
    }
}

/**
 * 判断命令是否需要沿用现有会话，只有明确指定目标的导航可自动重建页面
 * @param request 浏览器命令及其导航目标
 */
export function requiresBrowserSession(request: BrowserRequest): boolean {
    const {command, url} = request;
    return command !== "goto" && command !== "open" && command !== "load-html" && !(command === "tab-new" && url);
}

// 负责浏览器实例、页面状态与受控命令执行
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
    private xvfb: BrowserXvfbHandle | null = null;
    private recovering = false;
    private stopping = false;
    private shutdownTimeoutMs = 5_000;
    private launchTimeoutMs = 15_000;
    private activeCommands = 0;
    private readonly consoleEntries: unknown[] = [];
    private readonly networkEntries: NetworkEntry[] = [];
    private headers: Record<string, string> = {};
    private nextDialogAction: DialogAction | null = null;
    private lastDialog: DialogRecord | null = null;
    private handoffActive = false;
    private headed = false;

    /**
     * 创建浏览器管理器并校验允许访问的目录边界
     *
     * @param options 浏览器启动配置、状态路径与文件访问边界
     */
    constructor(private readonly options: BrowserManagerOptions) {
        if (options.allowedDirectories.length === 0) {
            throw new Error("At least one allowed browser directory is required");
        }
    }

    /**
     * 获取配置锁并启动浏览器上下文
     *
     * @returns 浏览器完成启动后的异步结果
     */
    async start(): Promise<void> {
        if (this.context) {
            return;
        }
        if (!this.options.cdpEndpoint) {
            this.profileLock = acquireBrowserProfileLock(this.options.paths.profileLockFile);
            if (!this.profileLock) {
                throw new Error("Browser profile is locked by another live process");
            }
        }
        try {
            if (this.profileLock) {
                cleanBrowserSingletonLocks(this.options.paths.profileDir, this.options.paths.profileDir);
            }
            await this.launch();
        } catch (error) {
            await this.xvfb?.close();
            this.xvfb = null;
            this.profileLock?.release();
            this.profileLock = null;
            throw error;
        }
    }

    /**
     * 清理意外断开后的运行时状态
     */
    private markDisconnected(): void {
        if (this.stopping) {
            return;
        }
        this.context = null;
        this.connectedBrowser = null;
        this.pages.clear();
        this.generations.clear();
        this.refs.clear();
        this.activeId = null;
        this.headed = false;
        this.handoffActive = false;
        void this.xvfb?.close();
        this.xvfb = null;
    }

    /**
     * 启动持久化或外部 CDP 浏览器上下文并接管已有页面
     *
     * @param headless 是否使用无头模式
     * @returns 浏览器上下文和初始页面就绪后的异步结果
     */
    private async launch(headless = this.options.headless !== false): Promise<void> {
        this.pages.clear();
        this.generations.clear();
        this.refs.clear();
        this.activeId = null;

        let launchEnv: Record<string, string> | undefined;
        const needsXvfb = !this.options.cdpEndpoint && shouldSpawnBrowserXvfb({
            headed: !headless,
            platform: process.platform,
            env: process.env,
        });
        if (needsXvfb) {
            this.xvfb ??= await spawnBrowserXvfb();
            launchEnv = Object.fromEntries(
                Object.entries(process.env).filter(
                    (entry): entry is [string, string] => entry[1] !== undefined,
                ),
            );
            launchEnv.DISPLAY = this.xvfb.display;
        }

        if (this.options.cdpEndpoint) {
            this.connectedBrowser = await chromium.connectOverCDP(this.options.cdpEndpoint);
            this.connectedBrowser.on("disconnected", () => this.markDisconnected());
            this.context = this.connectedBrowser.contexts()[0] ?? await this.connectedBrowser.newContext();
            this.ownsContext = false;
        } else {
            this.context = await chromium.launchPersistentContext(this.options.paths.profileDir, {
                headless,
                executablePath: this.options.executablePath ?? resolveBrowserExecutablePath(),
                viewport: {width: 1280, height: 720},
                timeout: this.launchTimeoutMs,
                ...(launchEnv ? {env: launchEnv} : {}),
            });
            this.connectedBrowser = this.context.browser();
            this.connectedBrowser?.on("disconnected", () => this.markDisconnected());
            this.context.on("close", () => this.markDisconnected());
            this.ownsContext = true;
        }

        if (Object.keys(this.headers).length) {
            await this.context.setExtraHTTPHeaders(this.headers);
        }
        const existing = this.context.pages();
        for (const page of existing) {
            this.trackPage(page);
        }
        if (this.pages.size === 0) {
            this.trackPage(await this.context.newPage());
        }
        this.context.on("page", (page) => {
            if (![...this.pages.values()].includes(page)) {
                this.activeId = this.trackPage(page);
            }
        });
        this.headed = !headless;
    }

    /**
     * 将页面登记到管理器并绑定导航、日志和对话框事件
     *
     * @param page 待跟踪的 Playwright 页面
     * @returns 页面在管理器中的标签页标识
     */
    private trackPage(page: Page): string {
        for (const [id, current] of this.pages) {
            if (current === page) {
                return id;
            }
        }
        const id = `tab-${this.nextTab++}`;
        this.pages.set(id, page);
        this.generations.set(id, 0);
        this.activeId ??= id;

        page.on("framenavigated", (frame) => {
            if (frame === page.mainFrame()) {
                this.invalidateRefs(id);
            }
        });
        /**
         * 记录脱敏后的控制台消息和页面异常
         * @param type 消息类型
         * @param text 消息正文
         */
        const recordConsole = (type: string, text: string): void => {
            const entry = {type, text: redactText(text, "", "log")};
            boundedPush(this.consoleEntries, entry);
            recordLog(this.options.paths.consoleLog, {timestamp: new Date().toISOString(), ...entry});
        };
        page.on("console", (message) => recordConsole(message.type(), message.text()));
        page.on("pageerror", (error) => recordConsole("error", error.message));

        const requests = new WeakMap<Request, NetworkEntry>();
        page.on("request", (request) => {
            const headers = request.headers();
            if (headers.referer) {
                headers.referer = redactUrl(headers.referer, "log");
            }
            const entry = redactBrowserValue({
                method: request.method(),
                url: redactUrl(request.url(), "log"),
                headers,
            }) as NetworkEntry;
            requests.set(request, entry);
            boundedPush(this.networkEntries, entry);
            recordLog(this.options.paths.networkLog, {timestamp: new Date().toISOString(), entry});
        });
        page.on("response", (response) => {
            const entry = requests.get(response.request());
            if (entry) {
                entry.status = response.status();
            }
        });
        page.on("requestfailed", (request) => {
            const entry = requests.get(request);
            const failure = request.failure();
            if (entry && failure) {
                entry.failure = redactText(failure.errorText, "", "log");
            }
        });
        page.on("dialog", (dialog) => void this.handleDialog(dialog));
        return id;
    }

    /**
     * 整理活动标签页，按命令要求复用现有会话
     * @param existingOnly 是否只使用现有上下文和页面
     */
    private async preparePages(existingOnly: boolean): Promise<void> {
        if (!existingOnly) {
            await this.ensureContext();
        }
        for (const [id, page] of [...this.pages]) {
            if (!page.isClosed()) {
                continue;
            }
            this.removePage(id, page);
        }
        if (existingOnly && (!this.context || this.pages.size === 0)) {
            this.handoffActive = false;
            throw new Error("No active browser session");
        }
        if (this.pages.size === 0 && this.context) {
            this.activeId = this.trackPage(await this.context.newPage());
        }
    }

    /**
     * 从管理器移除指定页面及其元素引用
     *
     * @param id 标签页标识
     * @param page 预期移除的页面实例
     */
    private removePage(id: string, page: Page): void {
        if (this.pages.get(id) !== page) {
            return;
        }
        this.pages.delete(id);
        this.invalidateRefs(id);
        this.generations.delete(id);
        if (this.activeId === id) {
            this.activeId = this.pages.keys().next().value ?? null;
        }
    }

    /**
     * 按预设动作处理浏览器对话框并记录结果
     *
     * @param dialog Playwright 对话框实例
     * @returns 对话框完成处理后的异步结果
     */
    private async handleDialog(dialog: Dialog): Promise<void> {
        if (this.handoffActive) {
            return;
        }
        const action = this.nextDialogAction;
        this.nextDialogAction = null;
        const base = {type: dialog.type(), message: redactText(dialog.message(), "", "log")};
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
        recordLog(this.options.paths.dialogLog, {
            timestamp: new Date().toISOString(),
            ...this.lastDialog,
        });
    }

    /**
     * 返回当前活动页，缺失或关闭时拒绝执行命令
     *
     * @returns 当前活动的 Playwright 页面
     */
    private page(): Page {
        const page = this.activeId ? this.pages.get(this.activeId) : null;
        if (!page || page.isClosed()) {
            throw new Error("No active browser tab");
        }
        return page;
    }

    /**
     * 递归处理记录中的页面文本，同时保留指定可信字段
     *
     * @param value 待处理的记录
     * @param trustedKeys 无需包装的可信字段名
     * @returns 递归完成安全处理的新记录
     */
    private secureRecordValues(
        value: Record<string, unknown>,
        trustedKeys: ReadonlySet<string> = new Set(),
    ): Record<string, unknown> {
        return Object.fromEntries(Object.entries(value).map(([key, item]) => {
            if (trustedKeys.has(key)) {
                return [key, item];
            }
            if (typeof item === "string") {
                return [key, wrapUntrustedPageContent(item)];
            }
            if (Array.isArray(item)) {
                const entries = item.map((entry) => {
                    if (typeof entry === "object" && entry !== null) {
                        return this.secureRecordValues(
                            entry as Record<string, unknown>,
                            trustedKeys,
                        );
                    }
                    if (typeof entry === "string") {
                        return wrapUntrustedPageContent(entry);
                    }
                    return entry;
                });
                return [key, entries];
            }
            if (typeof item === "object" && item !== null) {
                return [
                    key,
                    this.secureRecordValues(
                        item as Record<string, unknown>,
                        trustedKeys,
                    ),
                ];
            }
            return [key, item];
        }));
    }

    /**
     * 递增页面世代并移除该页的旧元素引用
     *
     * @param pageId 标签页标识
     */
    private invalidateRefs(pageId: string): void {
        this.generations.set(pageId, (this.generations.get(pageId) ?? 0) + 1);
        for (const [ref, value] of this.refs) {
            if (value.pageId === pageId) {
                this.refs.delete(ref);
            }
        }
    }

    /**
     * 将选择器或快照引用解析为当前页面定位器
     *
     * @param input 选择器文本或元素引用
     * @returns 当前页面上的 Playwright 定位器
     */
    private target(input: unknown): Locator {
        if (typeof input !== "string" || !input) {
            throw new Error("Element target is required");
        }
        if (!input.startsWith("@")) {
            return this.page().locator(input);
        }
        const value = this.refs.get(input);
        if (!value || value.pageId !== this.activeId
            || value.generation !== this.generations.get(value.pageId)) {
            throw new Error(`Stale element ref: ${input}`);
        }
        return value.locator;
    }

    /**
     * 确保浏览器上下文可用，并在断开后执行一次恢复
     *
     * @returns 浏览器上下文可用后的异步结果
     */
    private async ensureContext(): Promise<void> {
        if (this.context) {
            return;
        }
        if (this.recovering) {
            throw new Error("Browser recovery is already in progress");
        }
        this.recovering = true;
        try {
            await this.launch();
        } finally {
            this.recovering = false;
        }
    }

    /**
     * 捕获当前页面、存储和 Cookie 以供人机交接恢复
     *
     * @returns 可恢复的浏览器交接状态
     */
    private async captureHandoffState(): Promise<HandoffState> {
        const pages: HandoffPageState[] = [];
        for (const [id, page] of this.pages) {
            const storage = await page.evaluate(() => ({
                localStorage: Object.fromEntries(Array.from({length: localStorage.length}, (_, index) => {
                    const key = localStorage.key(index)!;
                    return [key, localStorage.getItem(key) ?? ""];
                })),
                sessionStorage: Object.fromEntries(Array.from({length: sessionStorage.length}, (_, index) => {
                    const key = sessionStorage.key(index)!;
                    return [key, sessionStorage.getItem(key) ?? ""];
                })),
            })).catch(() => ({localStorage: {}, sessionStorage: {}}));
            pages.push({
                url: page.url(),
                active: id === this.activeId,
                ...storage,
            });
        }
        return {cookies: await this.context!.cookies(), pages};
    }

    /**
     * 在新浏览器上下文中恢复交接前的页面与存储状态
     *
     * @param state 先前捕获的浏览器交接状态
     * @returns 交接目标页的恢复错误，旁页失败时继续恢复其余页面
     */
    private async restoreHandoffState(state: HandoffState): Promise<Error | undefined> {
        await this.context!.addCookies(state.cookies);
        const initialPages = this.context!.pages();
        this.pages.clear();
        this.generations.clear();
        this.refs.clear();
        this.activeId = null;
        let active: string | null = null;
        let targetError: Error | undefined;
        for (const saved of state.pages) {
            const page = await this.context!.newPage();
            const id = this.trackPage(page);
            if (saved.url !== "about:blank") {
                let failure: Error | undefined;
                try {
                    const url = new URL(saved.url);
                    if (url.protocol === "file:") {
                        validateBrowserPath(fileURLToPath(url), this.options.allowedDirectories, {mustExist: true});
                    } else {
                        await validateBrowserNavigationUrl(saved.url);
                    }
                    const preload = await page.addInitScript(({origin, path, local, session}) => {
                        if (window !== window.top || location.origin !== origin || (path && location.pathname !== path)) {
                            return;
                        }
                        try {
                            for (const [key, value] of Object.entries(local)) {
                                localStorage.setItem(key, value);
                            }
                            for (const [key, value] of Object.entries(session)) {
                                sessionStorage.setItem(key, value);
                            }
                        } catch {
                            // 页面禁用存储时仍恢复标签页
                        }
                    }, {origin: url.origin, path: url.protocol === "file:" ? url.pathname : "",
                        local: saved.localStorage, session: saved.sessionStorage});
                    try {
                        const response = await checkedNavigation(page, () => page.goto(url.href, {waitUntil: "domcontentloaded"}));
                        if (response && response.status() >= 400) {
                            failure = new Error(`HTTP ${response.status()}`);
                        }
                    } finally {
                        await preload.dispose();
                    }
                } catch (error) {
                    failure = error as Error;
                }
                if (failure) {
                    if (saved.active) {
                        targetError = new Error(`Browser handoff failed to restore the active tab: ${failure.message}`);
                    }
                    await page.close();
                    this.removePage(id, page);
                    continue;
                }
            }
            if (saved.active) {
                active = id;
            }
        }
        if (this.pages.size === 0) {
            await this.context!.close();
            return targetError;
        }
        this.activeId = active ?? this.pages.keys().next().value ?? null;
        for (const page of initialPages) {
            await page.close().catch(() => undefined);
        }
        await this.page().bringToFront();
        return targetError;
    }

    /**
     * 让用户接管当前页面，并保留外部浏览器上下文
     *
     * @param message 可选的人机交接提示
     * @returns 当前交接状态和页面地址
     */
    private async handoff(message?: string): Promise<Record<string, unknown>> {
        if (this.headed || this.options.cdpEndpoint) {
            this.handoffActive = true;
        }
        if (this.handoffActive) {
            const result: Record<string, unknown> = {
                status: "waiting",
                url: redactUrl(this.page().url()),
            };
            if (message) {
                result.message = message;
            }
            return result;
        }
        const state = await this.captureHandoffState();
        await this.context!.close();
        this.context = null;
        this.connectedBrowser = null;
        cleanBrowserSingletonLocks(this.options.paths.profileDir, this.options.paths.profileDir);
        let targetError: Error | undefined;
        try {
            await this.launch(false);
            targetError = await this.restoreHandoffState(state);
        } catch (error) {
            let restoreError: unknown;
            for (let attempt = 0; attempt < 2; attempt++) {
                const failedContext = this.context as BrowserContext | null;
                if (failedContext) {
                    await failedContext.close().catch(() => undefined);
                }
                this.context = null;
                this.connectedBrowser = null;
                await this.xvfb?.close();
                this.xvfb = null;
                cleanBrowserSingletonLocks(this.options.paths.profileDir, this.options.paths.profileDir);
                try {
                    await this.launch(true);
                    restoreError = await this.restoreHandoffState(state);
                    break;
                } catch (currentError) {
                    restoreError = currentError;
                }
            }
            if (restoreError !== undefined) {
                const launchMessage = (error as Error).message;
                const restoreMessage = (restoreError as Error).message;
                throw new Error(
                    `Cannot open headed browser and headless restore failed: ${launchMessage}; ${restoreMessage}`,
                );
            }
            const launchMessage = (error as Error).message;
            throw new Error(
                `Cannot open headed browser; headless Browser was restored: ${launchMessage}`,
            );
        }
        if (targetError) {
            throw targetError;
        }
        this.handoffActive = true;
        const result: Record<string, unknown> = {
            status: "waiting",
            url: redactUrl(this.page().url()),
        };
        if (message) {
            result.message = message;
        }
        return result;
    }

    /**
     * 结束人机交接并返回当前页面快照
     *
     * @returns 恢复后的状态、页面地址与快照
     */
    private async resume(): Promise<Record<string, unknown>> {
        if (!this.handoffActive) {
            throw new Error("Browser handoff is not active");
        }
        const page = this.page();
        const snapshot = await this.snapshot();
        const url = redactUrl(page.url());
        this.handoffActive = false;
        return {status: "resumed", url, snapshot};
    }

    /**
     * 在浏览器上下文中执行已解析的受控命令
     *
     * @param request 浏览器命令请求
     * @returns 命令产生的结构化结果
     */
    async execute(request: BrowserRequest): Promise<unknown> {
        const startedAt = Date.now();
        this.activeCommands++;
        try {
            await this.preparePages(requiresBrowserSession(request));
            const result = await this.executeReady(request);
            recordLog(this.options.paths.auditLog, {
                timestamp: new Date().toISOString(),
                command: request.command,
                status: "ok",
                durationMs: Date.now() - startedAt,
            });
            return result;
        } catch (error) {
            const message = redactText((error as Error).message, "", "log");
            recordLog(this.options.paths.auditLog, {
                timestamp: new Date().toISOString(),
                command: request.command,
                status: "error",
                durationMs: Date.now() - startedAt,
                error: message,
            });
            throw new Error(message);
        } finally {
            this.activeCommands--;
        }
    }

    /**
     * 在已就绪的上下文中分派具体浏览器命令
     *
     * @param request 已完成校验的浏览器请求
     * @returns 对应命令的结构化结果
     */
    private async executeReady(request: BrowserRequest): Promise<unknown> {
        const page = this.page();
        switch (request.command) {
            case "open":
            case "goto": {
                const url = await validateBrowserNavigationUrl(request.url as string);
                await checkedNavigation(page, () => page.goto(url, {waitUntil: "domcontentloaded"}));
                return {url: redactUrl(page.url())};
            }
            case "back":
                await checkedNavigation(page, () => page.goBack({waitUntil: "domcontentloaded"}));
                return {url: redactUrl(page.url())};
            case "forward":
                await checkedNavigation(page, () => page.goForward({waitUntil: "domcontentloaded"}));
                return {url: redactUrl(page.url())};
            case "reload":
                await checkedNavigation(page, () => page.reload({waitUntil: "domcontentloaded"}));
                return {url: redactUrl(page.url())};
            case "load-html": {
                const path = validateBrowserPath(
                    request.path as string,
                    this.options.allowedDirectories,
                    {mustExist: true},
                );
                if (statSync(path).size > MAX_HTML_BYTES) {
                    throw new Error("HTML file exceeds the size limit");
                }
                await page.goto(pathToFileURL(path).href, {waitUntil: "load"});
                return {url: redactUrl(page.url())};
            }
            case "text": {
                await markHiddenBrowserElements(page);
                try {
                    const content = await cleanBrowserText(page, request.target ? this.target(request.target) : undefined);
                    return {text: wrapUntrustedPageContent(content)};
                } finally {
                    await cleanupHiddenBrowserElements(page);
                }
            }
            case "html": {
                const content = request.target ? await this.target(request.target).innerHTML() : await page.content();
                return {html: wrapUntrustedPageContent(content)};
            }
            case "links": {
                const links = await page.locator("a").evaluateAll(
                    (items: Array<HTMLAnchorElement | SVGAElement>) => items.map((item) => ({
                        text: item.textContent?.trim() ?? "",
                        href: item.href,
                    })),
                );
                return {links: links.map((link) => this.secureRecordValues(link))};
            }
            case "forms": {
                const forms = await page.locator("form").evaluateAll((items) => items.map((item) => ({
                    action: item.getAttribute("action") ?? "",
                    method: item.getAttribute("method") ?? "get",
                })));
                return {forms: forms.map((form) => this.secureRecordValues(form))};
            }
            case "snapshot":
            case "accessibility":
                return this.snapshot();
            case "css":
                return {
                    value: await this.target(request.target).evaluate(
                        (element, property) => globalThis.getComputedStyle(element).getPropertyValue(property),
                        request.property as string,
                    ),
                };
            case "attrs": {
                const attributes = await this.target(request.target).evaluate(
                    (element) => Object.fromEntries(
                        [...element.attributes].map(
                            (attribute) => [attribute.name, attribute.value],
                        ),
                    ),
                );
                return {attributes: this.secureRecordValues(attributes)};
            }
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
                await page.keyboard.press(request.key as string);
                return {pressed: true};
            case "scroll":
                await page.evaluate(
                    ([x, y]) => globalThis.scrollBy(x, y),
                    [request.x ?? 0, request.y ?? 500] as [number, number],
                );
                return {scrolled: true};
            case "wait":
                await page.waitForTimeout((request.ms as number | undefined) ?? 1000);
                return {waitedMs: request.ms ?? 1000};
            case "console":
                return this.consoleSnapshot(request);
            case "network":
                return this.networkSnapshot(request);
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
            case "perf": {
                const timing = await page.evaluate(() => performance.getEntriesByType("navigation")[0]?.toJSON() ?? {});
                if (typeof timing.name === "string") {
                    timing.name = redactUrl(timing.name, "log");
                }
                return {timing};
            }
            case "dialog": {
                let last: DialogRecord | null = null;
                if (this.lastDialog) {
                    last = {
                        ...this.lastDialog,
                        message: wrapUntrustedPageContent(this.lastDialog.message),
                    };
                }
                return {
                    pending: false,
                    last,
                };
            }
            case "viewport":
                if (request.width !== undefined) {
                    await page.setViewportSize({
                        width: request.width as number,
                        height: request.height as number,
                    });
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
                        title: wrapUntrustedPageContent(redactText(await current.title(), "", "log")),
                    }))),
                };
            case "tab-new": {
                const url = request.url ? await validateBrowserNavigationUrl(request.url as string) : null;
                const previousActiveId = this.activeId;
                const created = await this.context!.newPage();
                const id = this.trackPage(created);
                this.activeId = id;
                try {
                    if (url) {
                        await checkedNavigation(created, () => created.goto(url, {waitUntil: "domcontentloaded"}));
                    }
                    await created.bringToFront();
                    return {id};
                } catch (error) {
                    await created.close();
                    this.removePage(id, created);
                    this.activeId = previousActiveId;
                    throw error;
                }
            }
            case "tab-select": {
                const id = request.id as string;
                const selected = this.pages.get(id);
                if (!selected) {
                    throw new Error("Unknown tab id");
                }
                this.activeId = id;
                await selected.bringToFront();
                return {id};
            }
            case "tab-close": {
                const id = (request.id as string | undefined) ?? this.activeId;
                const selected = id ? this.pages.get(id) : null;
                if (!id || !selected) {
                    throw new Error("Unknown tab id");
                }
                await selected.close();
                this.removePage(id, selected);
                if (this.pages.size === 0) {
                    this.activeId = this.trackPage(await this.context!.newPage());
                }
                return {closed: id};
            }
            case "cookie": {
                const current = new URL(page.url());
                if (!/^https?:$/.test(current.protocol)) {
                    throw new Error("Cookies require an HTTP or HTTPS page");
                }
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
                const path = validateBrowserPath(
                    request.path as string,
                    this.options.allowedDirectories,
                    {mustExist: true},
                );
                if (statSync(path).size > MAX_UPLOAD_BYTES) {
                    throw new Error("Upload exceeds the size limit");
                }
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
            case "handoff":
                return this.handoff(request.message as string | undefined);
            case "resume":
                return this.resume();
            case "state":
                return {
                    headed: this.headed,
                    handoffActive: this.handoffActive,
                    activeTabId: this.activeId,
                    url: redactUrl(page.url()),
                    tabs: this.pages.size,
                };
        }
    }

    /**
     * 包装控制台消息，再按请求清空缓冲区
     * @param request 控制台读取请求
     */
    private consoleSnapshot(request: BrowserRequest) {
        const entries = this.consoleEntries.map((entry) => {
            if (typeof entry !== "object" || entry === null) {
                return entry;
            }
            const record = entry as Record<string, unknown>;
            const secured = {...record};
            if (typeof record.text === "string") {
                secured.text = wrapUntrustedPageContent(record.text);
            }
            return secured;
        });
        if (request.clear === true) {
            this.consoleEntries.length = 0;
        }
        return {entries};
    }

    /**
     * 包装网络记录中的页面内容，再按请求清空缓冲区
     * @param request 网络记录读取请求
     */
    private networkSnapshot(request: BrowserRequest) {
        const entries = this.networkEntries.map((entry) => {
            const secured = {
                ...entry,
                url: wrapUntrustedPageContent(entry.url),
                headers: this.secureRecordValues(entry.headers),
            };
            if (entry.failure !== undefined) {
                secured.failure = wrapUntrustedPageContent(entry.failure);
            }
            return secured;
        });
        if (request.clear === true) {
            this.networkEntries.length = 0;
        }
        return {entries};
    }

    /**
     * 采集当前页面的可交互元素并分配世代化引用
     *
     * @returns 经过内容安全处理的页面元素列表
     */
    private async snapshot(): Promise<{items: Array<Record<string, unknown>>}> {
        const page = this.page();
        const pageId = this.activeId!;
        this.invalidateRefs(pageId);
        const generation = this.generations.get(pageId)!;
        const items: Array<Record<string, unknown>> = [];
        const refs = new Map<string, Locator>();
        await markHiddenBrowserElements(page);
        try {
            const locator = page.locator("a,button,input,select,textarea,[role]");
            const indices = await locator.evaluateAll((elements) => elements.flatMap((element, index) =>
                element.closest("[data-parax-hidden]") ? [] : [index],
            ).slice(0, 500));
            const locators = indices.map((index) => locator.nth(index));
            const cursorSelectors = await page.evaluate((limit) => {
                const selectors: string[] = [];
                for (const element of document.querySelectorAll("*")) {
                    if (selectors.length >= limit) {
                        break;
                    }
                    if (element === document.documentElement
                        || element.matches("a,button,input,select,textarea,[role]")
                        || element.closest("[data-parax-hidden]")) {
                        continue;
                    }
                    const style = window.getComputedStyle(element);
                    if (style.display === "none" || style.visibility === "hidden"
                        || element.getClientRects().length === 0) {
                        continue;
                    }
                    if (style.cursor !== "pointer" && !element.hasAttribute("onclick")
                        && !(Number.parseInt(element.getAttribute("tabindex") ?? "", 10) >= 0)) {
                        continue;
                    }
                    // 引用不依赖临时隐藏标记，清理标记后仍定位同一元素
                    const parts: string[] = [];
                    let current: Element = element;
                    while (current.parentElement) {
                        const parent = current.parentElement;
                        const childIndex = Array.from(parent.children).indexOf(current) + 1;
                        parts.unshift(`:nth-child(${childIndex})`);
                        current = parent;
                    }
                    selectors.push([":root", ...parts].join(" > "));
                }
                return selectors;
            }, 500 - locators.length);
            locators.push(...cursorSelectors.map((selector) => page.locator(`css:light=${selector}`)));
            for (let index = 0; index < locators.length; index++) {
                const item = locators[index]!;
                const details = await item.evaluate((element) => {
                    const label = (element as HTMLInputElement).labels?.[0];
                    let name = element.getAttribute("aria-label");
                    if (name === null) {
                        const source = label && !label.closest("[data-parax-hidden]") ? label : element;
                        const clone = source.cloneNode(true) as Element;
                        clone.querySelectorAll("[data-parax-hidden]").forEach((node) => node.remove());
                        name = clone.textContent?.trim() ?? "";
                    }
                    return {
                        tag: element.tagName.toLowerCase(),
                        role: element.getAttribute("role"),
                        name,
                        type: element.getAttribute("type"),
                    };
                });
                const ref = `@e${index + 1}`;
                refs.set(ref, item);
                items.push(this.secureRecordValues({ref, ...details}, TRUSTED_SNAPSHOT_FIELDS));
            }
        } finally {
            await cleanupHiddenBrowserElements(page);
        }
        if (this.generations.get(pageId) !== generation) {
            throw new Error("Snapshot was superseded; take a fresh snapshot");
        }
        for (const [ref, locator] of refs) {
            this.refs.set(ref, {generation, pageId, locator});
        }
        return {items};
    }

    /**
     * 将过大 PNG 截图按最长边限制等比缩放
     *
     * @param page 用于浏览器内图像重编码的页面
     * @param input 原始 PNG 缓冲区
     * @returns 缩放后的缓冲区及前后尺寸信息
     */
    private async resizeScreenshot(
        page: Page,
        input: Buffer,
    ): Promise<{buffer: Buffer; size: ScreenshotSize}> {
        if (input.length < 24 || input.toString("ascii", 1, 4) !== "PNG") {
            throw new Error("Browser screenshot is not a valid PNG");
        }
        const originalWidth = input.readUInt32BE(16);
        const originalHeight = input.readUInt32BE(20);
        const longest = Math.max(originalWidth, originalHeight);
        if (longest <= MAX_SCREENSHOT_DIMENSION) {
            return {
                buffer: input,
                size: {
                    resized: false,
                    width: originalWidth,
                    height: originalHeight,
                    originalWidth,
                    originalHeight,
                },
            };
        }
        const scale = MAX_SCREENSHOT_DIMENSION / longest;
        const width = Math.max(1, Math.round(originalWidth * scale));
        const height = Math.max(1, Math.round(originalHeight * scale));
        const encoded = await page.evaluate(async ({base64, width: targetWidth, height: targetHeight}) => {
            const bytes = Uint8Array.from(atob(base64), (value) => value.charCodeAt(0));
            const image = await createImageBitmap(new Blob([bytes], {type: "image/png"}));
            const canvas = document.createElement("canvas");
            canvas.width = targetWidth;
            canvas.height = targetHeight;
            const context = canvas.getContext("2d");
            if (!context) {
                throw new Error("Canvas 2D context is unavailable");
            }
            context.drawImage(image, 0, 0, targetWidth, targetHeight);
            image.close();
            return canvas.toDataURL("image/png").slice("data:image/png;base64,".length);
        }, {base64: input.toString("base64"), width, height});
        return {
            buffer: Buffer.from(encoded, "base64"),
            size: {resized: true, width, height, originalWidth, originalHeight},
        };
    }

    /**
     * 截取当前页面并在路径与大小边界内写入文件
     *
     * @param page 要截图的页面
     * @param request 包含输出路径和截图选项的浏览器请求
     * @returns 输出路径、字节数和实际尺寸
     */
    private async screenshot(
        page: Page,
        request: BrowserRequest,
    ): Promise<{path: string; bytes: number} & ScreenshotSize> {
        const {projectBrowserDir, browserDir} = this.options.paths;
        const requested = request.path as string;
        const flatPng = /\.png$/i.test(requested) && browserPathKey(dirname(requested)) === browserPathKey(projectBrowserDir);
        const output = flatPng ? join(browserDir, basename(requested)) : requested;
        const path = validateBrowserPath(output, this.options.allowedDirectories);
        const original = await page.screenshot({fullPage: request.fullPage === true});
        const {buffer, size} = await this.resizeScreenshot(page, original);
        if (buffer.byteLength > MAX_SCREENSHOT_BYTES) {
            throw new Error("Screenshot exceeds the output size limit");
        }
        mkdirSync(dirname(path), {recursive: true, mode: 0o700});
        writeFileSync(path, buffer, {mode: 0o600});
        return {path, bytes: buffer.byteLength, ...size};
    }

    /**
     * 按多个视口宽度采集响应式页面截图
     *
     * @param page 要截图的页面
     * @param request 包含输出目录和视口列表的浏览器请求
     * @returns 各视口截图的路径与字节数
     */
    private async responsive(
        page: Page,
        request: BrowserRequest,
    ): Promise<{
        captures: Array<{width: number; path: string; bytes: number}>;
    }> {
        const {projectBrowserDir, browserDir} = this.options.paths;
        const requested = request.path as string;
        // 设计预览在项目目录分配名称，截图随当前工作树保存
        const preview = /^preview-[a-zA-Z0-9]{6}$/.test(basename(requested))
            && browserPathKey(dirname(requested)) === browserPathKey(projectBrowserDir);
        const directory = validateBrowserPath(preview ? join(browserDir, basename(requested)) : requested, this.options.allowedDirectories);
        mkdirSync(directory, {recursive: true, mode: 0o700});
        const widths = (request.widths as number[] | undefined) ?? DEFAULT_RESPONSIVE_VIEWPORT.widths;
        const height = (request.height as number | undefined) ?? DEFAULT_RESPONSIVE_VIEWPORT.height;
        const previous = page.viewportSize();
        const captures: Array<{width: number; path: string; bytes: number}> = [];
        try {
            for (const width of widths) {
                await page.setViewportSize({width, height});
                const image = await page.screenshot();
                if (image.byteLength > MAX_SCREENSHOT_BYTES) {
                    throw new Error("Responsive screenshot exceeds the output size limit");
                }
                const path = validateBrowserPath(join(directory, `${width}.png`), this.options.allowedDirectories);
                writeFileSync(path, image, {mode: 0o600});
                captures.push({width, path, bytes: image.byteLength});
            }
        } finally {
            if (previous) {
                await page.setViewportSize(previous);
            }
        }
        return {captures};
    }

    /**
     * 校验并导入与当前页面域名匹配的 Cookie 文件
     *
     * @param pathInput Cookie JSON 文件路径
     * @returns 成功导入的 Cookie 数量
     */
    private async importCookies(pathInput: string): Promise<{imported: number}> {
        const path = validateBrowserPath(
            pathInput,
            this.options.allowedDirectories,
            {mustExist: true},
        );
        if (statSync(path).size > MAX_UPLOAD_BYTES) {
            throw new Error("Cookie import exceeds the size limit");
        }
        const parsed = JSON.parse(readFileSync(path, "utf8")) as unknown;
        if (!Array.isArray(parsed)) {
            throw new Error("Cookie import must be an array of cookies");
        }
        const currentUrl = new URL(this.page().url());
        if (!/^https?:$/.test(currentUrl.protocol)) {
            throw new Error("Cookie import requires an HTTP or HTTPS page");
        }
        const targetDomain = currentUrl.hostname.toLowerCase();
        const cookies = parsed.map((value, index) => {
            if (typeof value !== "object" || value === null || Array.isArray(value)) {
                throw new Error(`Cookie ${index} must be an object`);
            }
            const cookie = {...value as Record<string, unknown>};
            if (
                typeof cookie.name !== "string"
                || !cookie.name
                || typeof cookie.value !== "string"
            ) {
                throw new Error(`Cookie ${index} requires name and value strings`);
            }
            if (cookie.domain !== undefined && cookie.url !== undefined) {
                throw new Error(`Cookie ${index} must use either domain or url`);
            }
            if (cookie.domain === undefined && cookie.url === undefined) {
                cookie.domain = targetDomain;
            }
            let suppliedDomain = "";
            if (typeof cookie.domain === "string") {
                suppliedDomain = cookie.domain.replace(/^\./, "").toLowerCase();
            } else if (typeof cookie.url === "string") {
                const cookieUrl = new URL(cookie.url);
                if (!/^https?:$/.test(cookieUrl.protocol)) {
                    throw new Error(`Cookie ${index} URL must use HTTP or HTTPS`);
                }
                suppliedDomain = cookieUrl.hostname.toLowerCase();
                cookie.domain = suppliedDomain;
                delete cookie.url;
            }
            if (
                suppliedDomain !== targetDomain
                && !targetDomain.endsWith(`.${suppliedDomain}`)
            ) {
                throw new Error(
                    `Cookie domain "${suppliedDomain}" does not match current page domain "${targetDomain}"`,
                );
            }
            cookie.path ??= "/";
            return cookie as Parameters<BrowserContext["addCookies"]>[0][number];
        });
        await this.context!.addCookies(cookies);
        return {imported: cookies.length};
    }

    /**
     * 下载受控 URL 内容并在大小与路径边界内写入文件
     *
     * @param urlInput 待下载的 URL
     * @param pathInput 输出文件路径
     * @returns 输出路径与实际字节数
     */
    private async download(
        urlInput: string,
        pathInput: string,
    ): Promise<{path: string; bytes: number}> {
        let url = await validateBrowserNavigationUrl(urlInput);
        const path = validateBrowserPath(pathInput, this.options.allowedDirectories);
        const context = this.context!;
        const headers = {...this.headers};
        let needsSeparateClient = false;
        let redirected: APIRequestContext | undefined;
        let sharedResponse: APIResponse | undefined;
        let bytes: Buffer;
        try {
            let response = await context.request.get(url, {maxRedirects: 0});
            // 沿用 Playwright 的跳转上限和跨站请求头规则
            for (let hops = 0; [301, 302, 303, 307, 308].includes(response.status()) && response.headers().location; hops++) {
                const location = Buffer.from(response.headers().location!, "latin1").toString("utf8");
                await response.dispose();
                await redirected?.dispose();
                redirected = undefined;
                if (hops === 20) {
                    throw new Error("Max redirect count exceeded");
                }
                const next = new URL(location, url);
                const crossOrigin = next.origin !== new URL(url).origin;
                url = await validateBrowserNavigationUrl(next.href);
                headers.host = next.host;
                for (const key of Object.keys(headers)) {
                    if (crossOrigin ? isSensitiveHeader(key) : key === "cookie") {
                        delete headers[key];
                        needsSeparateClient = true;
                    }
                }
                // 共享客户端会补回默认头，只有需要去掉默认头时才隔离本次请求
                if (!needsSeparateClient) {
                    response = await context.request.get(url, {maxRedirects: 0, headers});
                    continue;
                }
                if (!headers["user-agent"]) {
                    const session = await context.browser()!.newBrowserCDPSession();
                    try {
                        headers["user-agent"] = (await session.send("Browser.getVersion")).userAgent;
                    } finally {
                        await session.detach();
                    }
                }
                // 响应可以删除同域其他路径的 Cookie，实际发送仍由 Playwright 按网址筛选
                const previous = (await context.cookies()).filter(({domain}) =>
                    next.hostname === domain || (domain.startsWith(".") && `.${next.hostname}`.endsWith(domain)),
                );
                redirected = await playwrightRequest.newContext({storageState: {cookies: previous, origins: []}});
                response = await redirected.get(url, {maxRedirects: 0, headers});
                if (response.headers()["set-cookie"]) {
                    const {cookies} = await redirected.storageState();
                    for (const {name, domain, path: cookiePath} of previous) {
                        if (!cookies.some((c) => c.name === name && c.domain === domain && c.path === cookiePath)) {
                            await context.clearCookies({name, domain, path: cookiePath});
                        }
                    }
                    await context.addCookies(cookies.filter((cookie) => !previous.some((prior) => isDeepStrictEqual(prior, cookie))));
                }
            }
            // 跳转响应已逐次释放，独立客户端负责释放自己的末次响应
            if (!redirected) {
                sharedResponse = response;
            }
            if (!response.ok()) {
                throw new Error(`Download failed with HTTP ${response.status()}`);
            }
            const declared = Number(response.headers()["content-length"] ?? 0);
            if (declared > MAX_DOWNLOAD_BYTES) {
                throw new Error("Download exceeds the output size limit");
            }
            bytes = await response.body();
            if (bytes.byteLength > MAX_DOWNLOAD_BYTES) {
                throw new Error("Download exceeds the output size limit");
            }
        } finally {
            try {
                await sharedResponse?.dispose();
            } catch {
                // 清理共享响应时保留原下载结果和错误
            }
            await redirected?.dispose();
        }
        mkdirSync(dirname(path), {recursive: true, mode: 0o700});
        writeFileSync(path, bytes, {mode: 0o600});
        return {path, bytes: bytes.byteLength};
    }

    /**
     * 等待关闭操作完成，并在配置时限后拒绝等待
     *
     * @param operation 正在进行的关闭操作
     * @param label 超时错误中使用的操作名称
     * @returns 操作完成或超时后的异步结果
     */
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
            if (timeout !== undefined) {
                clearTimeout(timeout);
            }
        }
    }

    /**
     * 关闭自有浏览器资源并释放配置锁
     *
     * @returns 浏览器停止后的异步结果
     */
    async stop(): Promise<void> {
        if (this.stopping) {
            return;
        }
        this.stopping = true;
        let stopped = false;
        try {
            if (this.ownsContext && this.context) {
                try {
                    await this.waitForShutdown(this.context.close(), "browser context shutdown");
                } catch (contextError) {
                    if (!this.connectedBrowser) {
                        throw contextError;
                    }
                    await this.waitForShutdown(
                        this.connectedBrowser.close(),
                        "browser process shutdown",
                    );
                }
            } else if (this.connectedBrowser) {
                await this.connectedBrowser.close();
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
                this.headed = false;
                this.handoffActive = false;
                if (this.profileLock) {
                    cleanBrowserSingletonLocks(this.options.paths.profileDir, this.options.paths.profileDir);
                }
                await this.xvfb?.close();
                this.xvfb = null;
                this.profileLock?.release();
                this.profileLock = null;
            }
            this.stopping = false;
        }
    }

    /**
     * 判断当前是否仍有浏览器命令在执行
     *
     * @returns 是否存在活动命令
     */
    isActive(): boolean {
        return this.activeCommands > 0 || this.handoffActive;
    }
}
