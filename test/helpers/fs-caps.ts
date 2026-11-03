/**
 * @fileoverview 探测测试环境是否真正执行文件读取权限限制
 */
import {chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

/**
 * 用临时文件确认撤销读取权限是否生效
 */
export function canRevokeReads(): boolean {
    const directory = mkdtempSync(join(tmpdir(), "parax-fs-caps-"));
    const path = join(directory, "probe");
    try {
        writeFileSync(path, "probe");
        chmodSync(path, 0);
        try {
            readFileSync(path);
            return false;
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "EACCES") {
                throw error;
            }
            return true;
        }
    } finally {
        chmodSync(path, 0o600);
        rmSync(directory, {recursive: true, force: true});
    }
}
