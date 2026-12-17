/**
 * @fileoverview 管理本机单库的路径、初始化与连接寿命
 */
import {constants, Database, SQLiteError} from "bun:sqlite";
import {chmodSync, mkdirSync, statSync} from "node:fs";
import {isAbsolute, join} from "node:path";
import {pathToFileURL} from "node:url";
import {legacyDatabases, migrateLegacyDatabasesIfNeeded} from "./migrate";
import {PARAX_DDL, PARAX_SCHEMA_VERSION, PARAX_V3_DDL, PARAX_V4_DDL} from "./schema";
import {withTransaction} from "./transaction";

/**
 * 校验状态根目录的绝对路径
 * @param stateRoot 状态根目录
 */
function checkRoot(stateRoot: string): void {
    if (!isAbsolute(stateRoot)) {
        throw new Error("ParaX state root must be absolute");
    }
}

/**
 * 返回单库路径
 * @param stateRoot 状态根目录
 */
export function paraxDbPath(stateRoot: string): string {
    checkRoot(stateRoot);
    return join(stateRoot, "parax.db");
}

/**
 * 校验项目代号是否为合法的单段目录名
 * @param slug 项目代号
 */
export function assertProjectSlug(slug: string): void {
    if (!/^[A-Za-z0-9._-]+$/.test(slug) || /^\.+$/.test(slug)) {
        throw new Error("Invalid project slug");
    }
}

/**
 * 返回项目附件与日志目录
 * @param stateRoot 状态根目录
 * @param slug 项目代号
 */
export function projectStateDir(stateRoot: string, slug: string): string {
    checkRoot(stateRoot);
    assertProjectSlug(slug);
    return join(stateRoot, "projects", slug);
}

/**
 * 在首写争锁时给其他连接留出切换日志模式的时间
 * @param db 写连接
 */
function enableWal(db: Database): void {
    const deadline = Date.now() + 5000;
    while (true) {
        try {
            db.run("PRAGMA journal_mode = WAL");
            return;
        } catch (error) {
            if (!(error instanceof SQLiteError) || error.code !== "SQLITE_BUSY" || Date.now() >= deadline) {
                throw error;
            }
            Bun.sleepSync(10);
        }
    }
}

/**
 * 读取结构版本，拒绝打开由新版程序管理的库
 * @param db 当前连接
 */
function schemaVersion(db: Database): number {
    const {user_version: version} = db.query<{user_version: number}, []>("PRAGMA user_version").get()!;
    if (version > PARAX_SCHEMA_VERSION) {
        throw new Error(`ParaX database version ${version} exceeds supported version ${PARAX_SCHEMA_VERSION}`);
    }
    return version;
}

/**
 * 初始化单库并在当前连接上执行同步读写
 * @param stateRoot 状态根目录
 * @param fn 同步读写操作
 */
export function withParaxDb<T>(stateRoot: string, fn: (db: Database) => T): T {
    const path = paraxDbPath(stateRoot);
    migrateLegacyDatabasesIfNeeded(stateRoot);
    mkdirSync(stateRoot, {recursive: true, mode: 0o700});
    const fresh = !statSync(path, {throwIfNoEntry: false});
    const db = new Database(path, {create: true});
    try {
        if (fresh) {
            chmodSync(path, 0o600);
        }
        db.run("PRAGMA busy_timeout = 10000");
        withTransaction(db, () => {
            const version = schemaVersion(db);
            if (version === PARAX_SCHEMA_VERSION) {
                return;
            }
            if (version === 0) {
                db.run(PARAX_DDL);
            } else if (version === 2 || version === 3) {
                if (version === 2) {
                    db.run(PARAX_V3_DDL);
                }
                db.run(PARAX_V4_DDL);
            } else {
                throw new Error(`Unsupported ParaX database version ${version}`);
            }
            db.run(`PRAGMA user_version = ${PARAX_SCHEMA_VERSION}`);
        });
        enableWal(db);
        db.run("PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON");
        return fn(db);
    } finally {
        db.close();
    }
}

/**
 * 在没有 WAL 时读取主文件，避免创建日志和共享内存文件
 * @param path 单库路径
 */
function openImmutable(path: string): Database {
    return new Database(`${pathToFileURL(path).href}?immutable=1`, constants.SQLITE_OPEN_READONLY | constants.SQLITE_OPEN_URI);
}

/**
 * 只读打开正式库，仅有旧库时提示先授权迁入
 * @param stateRoot 状态根目录
 * @param fn 接收连接和结构版本的同步查询
 * @param mode 持续读取后续提交或仅读取本次配置快照
 */
export function withParaxDbReadOnly<T>(
    stateRoot: string, fn: (db: Database, version: number) => T, mode: "live" | "snapshot" = "live",
): T | null {
    const path = paraxDbPath(stateRoot);
    if (!statSync(path, {throwIfNoEntry: false})) {
        if (legacyDatabases(stateRoot)) {
            throw new Error("Legacy ParaX database found. Run an authorized write to migrate before reading.");
        }
        return null;
    }
    const snapshot = mode === "snapshot" && !statSync(`${path}-wal`, {throwIfNoEntry: false});
    let db = snapshot ? openImmutable(path) : new Database(path, {readonly: true});
    let version: number;
    try {
        const settings = "PRAGMA busy_timeout = 10000; PRAGMA foreign_keys = ON";
        try {
            db.run(settings);
            version = schemaVersion(db);
        } catch (error) {
            // 只读目录缺少写权限时，已有日志仍须交给标准 WAL 连接读取
            if (!(error instanceof SQLiteError) || error.code !== "SQLITE_READONLY_DIRECTORY" || statSync(`${path}-wal`, {throwIfNoEntry: false})) {
                throw error;
            }
            db.close();
            db = openImmutable(path);
            db.run(settings);
            version = schemaVersion(db);
        }
        return fn(db, version);
    } finally {
        db.close();
    }
}
