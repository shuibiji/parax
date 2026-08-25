import {readFileSync} from "node:fs";

export interface BrowserXvfbHandle {
    pid: number;
    display: string;
    isOwned(): boolean;
    close(): void;
}

export function shouldSpawnBrowserXvfb(options: {
    headed: boolean;
    platform: NodeJS.Platform;
    env: Readonly<Record<string, string | undefined>>;
}): boolean {
    return options.headed
        && options.platform === "linux"
        && !options.env.DISPLAY
        && !options.env.WAYLAND_DISPLAY;
}

function displayIsFree(display: number): boolean {
    const result = Bun.spawnSync(["xdpyinfo", "-display", `:${display}`], {
        stdout: "ignore",
        stderr: "ignore",
        timeout: 2_000,
    });
    return result.exitCode !== 0;
}

function findFreeDisplay(): number | null {
    for (let display = 99; display <= 120; display++) {
        if (displayIsFree(display)) {return display;}
    }
    return null;
}

function processStartTime(pid: number): string {
    const result = Bun.spawnSync(["ps", "-p", String(pid), "-o", "lstart="], {
        stdout: "pipe",
        stderr: "ignore",
        timeout: 2_000,
    });
    return result.exitCode === 0 ? result.stdout.toString().trim() : "";
}

function processCommand(pid: number): string {
    try {
        return readFileSync(`/proc/${pid}/cmdline`, "utf8").replaceAll("\0", " ").trim();
    } catch {
        return "";
    }
}

function ownsProcess(pid: number, startTime: string): boolean {
    return startTime.length > 0
        && processCommand(pid).toLowerCase().includes("xvfb")
        && processStartTime(pid) === startTime;
}

export async function spawnBrowserXvfb(): Promise<BrowserXvfbHandle> {
    const displayNumber = findFreeDisplay();
    if (displayNumber === null) {throw new Error("No free X display in range :99-:120");}
    const display = `:${displayNumber}`;
    const process = Bun.spawn(["Xvfb", display, "-screen", "0", "1920x1080x24", "-ac"], {
        stdin: "ignore",
        stdout: "ignore",
        stderr: "ignore",
    });
    process.unref();

    const deadline = Date.now() + 3_000;
    while (Date.now() < deadline) {
        await Bun.sleep(100);
        if (!displayIsFree(displayNumber)) {break;}
        if (process.exitCode !== null) {
            throw new Error(`Xvfb on ${display} exited during startup with code ${process.exitCode}`);
        }
    }
    if (displayIsFree(displayNumber)) {
        try {process.kill("SIGKILL");} catch {}
        throw new Error(`Xvfb on ${display} did not become ready`);
    }

    const startTime = processStartTime(process.pid);
    let closed = false;
    return {
        pid: process.pid,
        display,
        isOwned: () => !closed && ownsProcess(process.pid, startTime),
        close(): void {
            if (closed) {return;}
            closed = true;
            if (!ownsProcess(process.pid, startTime)) {return;}
            try {process.kill("SIGTERM");} catch {}
        },
    };
}
