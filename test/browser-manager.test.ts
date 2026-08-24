// Tier: gate · Cost: free · Method: isolated real Chromium persistent contexts and command flows.
import {afterEach, describe, expect, test} from "bun:test";
import {existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {basename, join} from "node:path";
import {chromium} from "playwright";

import {BrowserManager} from "../lib/browser-manager.ts";
import {browserPaths, readBrowserSession} from "../lib/browser-state.ts";

const roots: string[] = [];
const servers: Array<ReturnType<typeof Bun.serve>> = [];
const executablePath = [
    process.env.PARAX_TEST_BROWSER_EXECUTABLE,
    chromium.executablePath(),
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
].find((candidate): candidate is string => typeof candidate === "string" && existsSync(candidate));

function fixture(): {root: string; stateRoot: string; repo: string} {
    const root = mkdtempSync(join(tmpdir(), "parax-browser-manager-"));
    roots.push(root);
    const repo = join(root, "repo");
    Bun.spawnSync(["mkdir", "-p", repo]);
    return {root, stateRoot: join(root, "state"), repo};
}

function serve(): {origin: string} {
    const server = Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        fetch(request) {
            const url = new URL(request.url);
            if (url.pathname === "/page") {
                return new Response(`<!doctype html>
<title>Fixture Page</title>
<a id="next" href="/second">Second page</a>
<form action="/submit" method="post"><label>Name <input id="name" name="name"></label>
<select id="choice"><option value="a">A</option><option value="b">B</option></select>
<input id="upload" type="file"><button id="action" type="button">Continue</button></form>
<div id="result"></div><div style="height:1800px"></div>
<button id="prompt" type="button">Prompt</button>
<script>
document.querySelector('#action').addEventListener('click', () => document.querySelector('#result').textContent = document.querySelector('#name').value + ':' + document.querySelector('#choice').value)
document.querySelector('#prompt').addEventListener('click', () => window.prompt('Fixture prompt', 'default'))
console.error('fixture-console-entry')
fetch('/asset?token=network-secret')
</script>` , {headers: {"content-type": "text/html"}});
            }
            if (url.pathname === "/second") return new Response("<!doctype html><title>Second Page</title><main>Second body</main>", {headers: {"content-type": "text/html"}});
            if (url.pathname === "/headers") {
                return Response.json({
                    language: request.headers.get("accept-language"),
                    userAgent: request.headers.get("user-agent"),
                });
            }
            if (url.pathname === "/asset") return new Response("asset-body");
            if (url.pathname === "/download") return new Response("download-body");
            return new Response("not found", {status: 404});
        },
    });
    servers.push(server);
    return {origin: `http://127.0.0.1:${server.port}`};
}

function manager(fx: ReturnType<typeof fixture>, slug = "owner-repo"): BrowserManager {
    return new BrowserManager({
        slug,
        paths: browserPaths(fx.stateRoot, slug),
        headless: true,
        executablePath,
        allowedDirectories: [fx.repo],
    });
}

async function createDatabase(browser: BrowserManager): Promise<void> {
    await browser.execute({
        command: "js",
        script: `new Promise((resolve, reject) => {
            const request = indexedDB.open('parax-fixture', 1)
            request.onupgradeneeded = () => request.result.createObjectStore('items')
            request.onsuccess = () => { request.result.close(); resolve('created') }
            request.onerror = () => reject(request.error)
        })`,
    });
}

afterEach(() => {
    for (const server of servers.splice(0)) server.stop(true);
    for (const root of roots.splice(0)) rmSync(root, {recursive: true, force: true});
});

describe("browser manager", () => {
    test("falls back to browser-process shutdown when context shutdown stalls", async () => {
        const browser = manager(fixture());
        const internal = browser as unknown as {
            context: {close(): Promise<void>} | null;
            connectedBrowser: {close(): Promise<void>} | null;
            ownsContext: boolean;
            profileLock: {release(): void} | null;
            shutdownTimeoutMs: number;
        };
        let processCloses = 0;
        let releases = 0;
        internal.context = {close: () => new Promise(() => undefined)};
        internal.connectedBrowser = {close: async () => {processCloses += 1;}};
        internal.ownsContext = true;
        internal.profileLock = {release: () => {releases += 1;}};
        internal.shutdownTimeoutMs = 5;

        await browser.stop();

        expect(processCloses).toBe(1);
        expect(releases).toBe(1);
        expect(internal.context).toBeNull();
    });

    test("keeps profile ownership when both browser shutdown paths stall", async () => {
        const browser = manager(fixture());
        const internal = browser as unknown as {
            context: {close(): Promise<void>} | null;
            connectedBrowser: {close(): Promise<void>} | null;
            ownsContext: boolean;
            profileLock: {release(): void} | null;
            shutdownTimeoutMs: number;
        };
        let releases = 0;
        internal.context = {close: () => new Promise(() => undefined)};
        internal.connectedBrowser = {close: () => new Promise(() => undefined)};
        internal.ownsContext = true;
        internal.profileLock = {release: () => {releases += 1;}};
        internal.shutdownTimeoutMs = 5;

        await expect(browser.stop()).rejects.toThrow(
            "Timed out waiting for browser process shutdown",
        );
        expect(releases).toBe(0);
        expect(internal.context).not.toBeNull();

        internal.context = {close: async () => undefined};
        internal.connectedBrowser = {close: async () => undefined};
        await browser.stop();
        expect(releases).toBe(1);
    });

    test.skipIf(!executablePath)("persists Profile state and tabs but reports sessionStorage loss after restart", async () => {
        const fx = fixture();
        const {origin} = serve();
        const first = manager(fx);
        await first.start();
        await first.execute({command: "goto", url: `${origin}/page?token=tab-secret#session=fragment-secret`});
        await first.execute({command: "cookie", name: "fixture-session", value: "cookie-secret"});
        await first.execute({command: "js", script: "localStorage.setItem('theme', 'storage-secret')"});
        await createDatabase(first);
        await first.execute({command: "tab-new", url: `${origin}/second`});
        await first.execute({command: "js", script: "sessionStorage.setItem('live-only', 'session-secret')"});
        await first.stop();

        const sessionPath = browserPaths(fx.stateRoot, "owner-repo").sessionFile;
        const serialized = readFileSync(sessionPath, "utf8");
        expect(serialized).not.toContain("cookie-secret");
        expect(serialized).not.toContain("storage-secret");
        expect(serialized).not.toContain("session-secret");
        expect(serialized).not.toContain("tab-secret");
        expect(serialized).not.toContain("fragment-secret");
        expect(serialized).toContain("%5BREDACTED%5D");
        expect(readBrowserSession(sessionPath)?.tabs).toHaveLength(2);

        const second = manager(fx);
        try {
            await second.start();
            const tabs = await second.execute({command: "tabs"}) as {tabs: unknown[]};
            expect(tabs.tabs).toHaveLength(2);
            expect(await second.execute({command: "cookies"})).toMatchObject({
                cookies: [expect.objectContaining({name: "fixture-session", value: "[REDACTED]"})],
            });
            expect(await second.execute({command: "cookies", valueAccessAuthorized: true})).toMatchObject({
                cookies: [expect.objectContaining({name: "fixture-session", value: "cookie-secret"})],
            });
            expect(await second.execute({command: "storage", area: "local", valueAccessAuthorized: true})).toMatchObject({
                entries: [expect.objectContaining({name: "theme", value: "storage-secret"})],
            });
            expect(await second.execute({command: "js", script: "indexedDB.databases().then(x => x.map(d => d.name))"}))
                .toMatchObject({value: ["parax-fixture"]});
            expect(await second.execute({command: "storage", area: "session", valueAccessAuthorized: true}))
                .toMatchObject({entries: []});
            expect(readBrowserSession(sessionPath)?.ephemeralStorageLost).toBe(true);
        } finally {
            await second.stop();
        }

        const isolated = manager(fx, "other-repo");
        try {
            await isolated.start();
            await isolated.execute({command: "goto", url: `${origin}/page`});
            expect(await isolated.execute({command: "cookies", valueAccessAuthorized: true})).toMatchObject({cookies: []});
            expect(await isolated.execute({command: "storage", area: "local", valueAccessAuthorized: true})).toMatchObject({entries: []});
        } finally {
            await isolated.stop();
        }
    }, 60_000);

    test.skipIf(!executablePath)("executes the retained Design inspection, interaction, and evidence commands", async () => {
        const fx = fixture();
        const {origin} = serve();
        const browser = manager(fx);
        const localHtml = join(fx.repo, "prototype.html");
        writeFileSync(localHtml, "<!doctype html><title>Local Prototype</title><main>Prototype body</main>");
        const upload = join(fx.repo, "fixture.txt");
        writeFileSync(upload, "upload-body");
        const screenshot = join(fx.repo, "audit", "page.png");
        const responsive = join(fx.repo, "audit", "responsive");
        const download = join(fx.repo, "audit", "export.txt");

        try {
            await browser.start();
            expect(await browser.execute({command: "load-html", path: localHtml})).toMatchObject({url: expect.stringMatching(/^file:/)});
            await browser.execute({command: "goto", url: `${origin}/page`});
            const snapshot = await browser.execute({command: "snapshot"}) as {items: Array<{ref: string; name: string}>};
            const byName = (name: string): string => snapshot.items.find((item) => item.name.includes(name))!.ref;
            expect(snapshot.items.length).toBeGreaterThan(5);
            expect(await browser.execute({command: "accessibility"})).toMatchObject({items: expect.any(Array)});
            expect(await browser.execute({command: "links"})).toMatchObject({links: [expect.objectContaining({text: "Second page"})]});
            expect(await browser.execute({command: "forms"})).toMatchObject({forms: [expect.objectContaining({method: "post"})]});
            expect(await browser.execute({command: "attrs", target: "#name"})).toMatchObject({attributes: expect.objectContaining({id: "name"})});
            expect(await browser.execute({command: "is", target: "#name"})).toMatchObject({visible: true, enabled: true});
            expect(await browser.execute({command: "css", target: "#action", property: "display"})).toMatchObject({value: expect.any(String)});
            await browser.execute({command: "fill", target: "#name", value: "Ada"});
            await browser.execute({command: "select", target: "#choice", value: "b"});
            await browser.execute({command: "hover", target: "#action"});
            await browser.execute({command: "click", target: byName("Continue")});
            expect(await browser.execute({command: "text", target: "#result"})).toEqual({text: "Ada:b"});
            await browser.execute({command: "type", target: "#name", value: " Lovelace"});
            await browser.execute({command: "press", key: "Tab"});
            await browser.execute({command: "scroll", x: 0, y: 500});
            await browser.execute({command: "wait", ms: 25});
            await browser.execute({command: "upload", target: "#upload", path: upload});
            expect(await browser.execute({command: "js", script: "document.querySelector('#upload').files[0].name"}))
                .toEqual({value: basename(upload)});
            expect(await browser.execute({command: "html", target: "#result"})).toEqual({html: "Ada:b"});

            const consoleOutput = JSON.stringify(await browser.execute({command: "console"}));
            expect(consoleOutput).toContain("fixture-console-entry");
            const networkOutput = JSON.stringify(await browser.execute({command: "network"}));
            expect(networkOutput).toContain("/asset?token=%5BREDACTED%5D");
            expect(networkOutput).not.toContain("network-secret");
            expect(await browser.execute({command: "perf"})).toMatchObject({timing: expect.any(Object)});

            await browser.execute({command: "header", name: "accept-language", value: "en-US"});
            await browser.execute({command: "useragent", value: "ParaxBrowser/1.0"});
            await browser.execute({command: "goto", url: `${origin}/headers`});
            const headers = await browser.execute({command: "js", script: "JSON.parse(document.body.textContent)"});
            expect(headers).toMatchObject({value: {language: "en-US", userAgent: "ParaxBrowser/1.0"}});
            await browser.execute({command: "back"});
            await browser.execute({command: "forward"});
            await browser.execute({command: "reload"});

            expect(await browser.execute({command: "viewport", width: 1024, height: 768})).toEqual({viewport: {width: 1024, height: 768}});
            expect(await browser.execute({command: "screenshot", path: screenshot, fullPage: true})).toMatchObject({path: screenshot, bytes: expect.any(Number)});
            expect(existsSync(screenshot)).toBe(true);
            const captures = await browser.execute({command: "responsive", path: responsive, widths: [375, 768, 1024, 1440]}) as {captures: Array<{path: string}>};
            expect(captures.captures).toHaveLength(4);
            expect(captures.captures.every((capture) => existsSync(capture.path))).toBe(true);
            expect(readdirSync(responsive).filter((file) => file.endsWith(".png"))).toHaveLength(4);

            expect(await browser.execute({command: "download", url: `${origin}/download`, path: download})).toMatchObject({path: download, bytes: 13});
            expect(readFileSync(download, "utf8")).toBe("download-body");

            await browser.execute({command: "goto", url: `${origin}/page`});
            await browser.execute({command: "dialog-accept", value: "confirmed"});
            await browser.execute({command: "click", target: "#prompt"});
            expect(await browser.execute({command: "dialog"})).toMatchObject({last: {type: "prompt", action: "accepted"}});

            const beforeNew = await browser.execute({command: "tabs"}) as {tabs: Array<{id: string}>};
            const created = await browser.execute({command: "tab-new", url: `${origin}/second`}) as {id: string};
            expect((await browser.execute({command: "tabs"}) as {tabs: unknown[]}).tabs.length).toBe(beforeNew.tabs.length + 1);
            await browser.execute({command: "tab-select", id: beforeNew.tabs[0]!.id});
            await browser.execute({command: "tab-close", id: created.id});
        } finally {
            await browser.stop();
        }
    }, 60_000);

    test.skipIf(!executablePath)("relaunches once after a real browser disconnect and preserves native Profile state", async () => {
        const fx = fixture();
        const {origin} = serve();
        const browser = manager(fx);
        try {
            await browser.start();
            await browser.execute({command: "goto", url: `${origin}/page`});
            await browser.execute({command: "js", script: "localStorage.setItem('after-crash', 'preserved')"});
            await browser.execute({command: "js", script: "sessionStorage.setItem('after-crash', 'lost')"});
            const internal = browser as unknown as {context: {browser(): {close(): Promise<void>} | null}};
            await internal.context.browser()!.close();
            const crashedSession = readBrowserSession(browserPaths(fx.stateRoot, "owner-repo").sessionFile);
            expect(crashedSession?.tabs).toContainEqual(expect.objectContaining({url: `${origin}/page`}));
            const tabs = await browser.execute({command: "tabs"}) as {tabs: Array<{url: string}>};
            expect(tabs.tabs).toContainEqual(expect.objectContaining({url: `${origin}/page`}));
            expect(await browser.execute({command: "storage", area: "local", valueAccessAuthorized: true}))
                .toMatchObject({entries: [expect.objectContaining({name: "after-crash", value: "preserved"})]});
            expect(await browser.execute({command: "storage", area: "session", valueAccessAuthorized: true}))
                .toMatchObject({entries: []});
            expect(readBrowserSession(browserPaths(fx.stateRoot, "owner-repo").sessionFile)?.ephemeralStorageLost).toBe(true);
        } finally {
            await browser.stop();
        }
    }, 60_000);
});
