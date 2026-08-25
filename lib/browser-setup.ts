import {spawnSync} from "node:child_process";

export interface BrowserChromiumSetupOptions {
    probe(): boolean;
    install(): boolean;
}

export function probeBrowserChromium(runtimeRoot: string): boolean {
    const script = process.platform === "win32"
        ? "const {chromium}=require('playwright');(async()=>{const executablePath=process.env.PARAX_BROWSER_EXECUTABLE_PATH;const browser=await chromium.launch(executablePath?{executablePath}:{});await browser.close()})().catch(()=>process.exit(1))"
        : "import {chromium} from 'playwright'; const executablePath=process.env.PARAX_BROWSER_EXECUTABLE_PATH; const browser = await chromium.launch(executablePath?{executablePath}:{}); await browser.close();";
    const executable = process.platform === "win32" ? "node" : process.execPath;
    const result = spawnSync(executable, [process.platform === "win32" ? "-e" : "--eval", script], {
        cwd: runtimeRoot,
        stdio: "ignore",
        timeout: 30_000,
    });
    return result.status === 0;
}

export function installBrowserChromium(runtimeRoot: string, quiet = false): boolean {
    const result = spawnSync(process.execPath, ["x", "playwright", "install", "chromium"], {
        cwd: runtimeRoot,
        stdio: quiet ? "ignore" : "inherit",
        timeout: 300_000,
    });
    return result.status === 0;
}

export function ensureBrowserChromium(
    options: BrowserChromiumSetupOptions,
): {installed: boolean} {
    if (options.probe()) {return {installed: false};}
    if (!options.install()) {throw new Error("Playwright Chromium install failed");}
    if (!options.probe()) {throw new Error("Playwright Chromium was installed but could not be launched");}
    return {installed: true};
}
