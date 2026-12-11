import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import Database from 'better-sqlite3';
import type {AppPaths} from '../db.ts';

const MAGIC = Buffer.from('CFENC1', 'ascii'); // 6 bytes

export function encryptBufferAes256Gcm(plainBuffer: Buffer, password: string): Buffer {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.pbkdf2Sync(password, salt, 100_000, 32, 'sha256');
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plainBuffer), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return Buffer.concat([MAGIC, salt, iv, authTag, encrypted]);
}

export function decryptBufferAes256Gcm(encBuffer: Buffer, password: string): Buffer {
  if (encBuffer.length < 6 + 16 + 12 + 16 || !encBuffer.subarray(0, 6).equals(MAGIC)) {
    throw new Error('Arquivo criptografado inválido (.enc.cfbackup).');
  }
  const salt = encBuffer.subarray(6, 22);
  const iv = encBuffer.subarray(22, 34);
  const authTag = encBuffer.subarray(34, 50);
  const ciphertext = encBuffer.subarray(50);

  const key = crypto.pbkdf2Sync(password, salt, 100_000, 32, 'sha256');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  try {
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    throw new Error('Senha incorreta ou arquivo corrompido.');
  }
}

export async function createZipBackupBuffer(db: Database.Database, paths: AppPaths): Promise<Buffer> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-backup-'));
  const tmpDbPath = path.join(tmpDir, 'caixafacil.db');

  try {
    await db.backup(tmpDbPath);

    // Remove active session tokens from backup copy
    const cleanDb = new Database(tmpDbPath);
    try {
      cleanDb.prepare('DELETE FROM sessions').run();
      cleanDb.prepare('DELETE FROM login_attempts').run();
    } finally {
      cleanDb.close();
    }

    const zip = new AdmZip();
    zip.addLocalFile(tmpDbPath, '', 'caixafacil.db');

    if (fs.existsSync(paths.attachmentsDir)) {
      for (const file of fs.readdirSync(paths.attachmentsDir)) {
        const full = path.resolve(paths.attachmentsDir, file);
        if (full.startsWith(paths.attachmentsDir + path.sep) && fs.statSync(full).isFile()) {
          zip.addLocalFile(full, 'attachments');
        }
      }
    }

    if (fs.existsSync(paths.logosDir)) {
      for (const file of fs.readdirSync(paths.logosDir)) {
        const full = path.resolve(paths.logosDir, file);
        if (full.startsWith(paths.logosDir + path.sep) && fs.statSync(full).isFile()) {
          zip.addLocalFile(full, 'logos');
        }
      }
    }

    return zip.toBuffer();
  } finally {
    fs.rmSync(tmpDir, {recursive: true, force: true});
  }
}

export interface BackupPreview {
  format: 'zip' | 'encrypted' | 'db';
  users: number;
  accounts: number;
  transactions: number;
  products: number;
  attachmentsCount: number;
}

function extractArchiveToTemp(
  buffer: Buffer,
  filename: string,
  password?: string,
): {tmpDir: string; dbFilePath: string; format: 'zip' | 'encrypted' | 'db'; attachmentsCount: number} {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-restore-'));
  const lower = filename.toLowerCase();

  let workingBuf = buffer;
  let format: 'zip' | 'encrypted' | 'db' = 'zip';

  if (lower.endsWith('.enc.cfbackup') || (buffer.length >= 6 && buffer.subarray(0, 6).equals(MAGIC))) {
    if (!password) {
      fs.rmSync(tmpDir, {recursive: true, force: true});
      throw new Error('PASSWORD_REQUIRED');
    }
    workingBuf = decryptBufferAes256Gcm(buffer, password);
    format = 'encrypted';
  } else if (lower.endsWith('.db') || lower.endsWith('.sqlite') || buffer.subarray(0, 15).toString('ascii') === 'SQLite format 3') {
    const dbFilePath = path.join(tmpDir, 'caixafacil.db');
    fs.writeFileSync(dbFilePath, buffer);
    return {tmpDir, dbFilePath, format: 'db', attachmentsCount: 0};
  }

  const zip = new AdmZip(workingBuf);
  const entries = zip.getEntries();
  let dbFilePath = '';
  let attachmentsCount = 0;

  for (const entry of entries) {
    if (entry.isDirectory) continue;
    // Strict path traversal guard
    const normalized = path.posix.normalize(entry.entryName).replace(/^\/+/, '');
    if (normalized.includes('..') || path.isAbsolute(normalized)) {
      fs.rmSync(tmpDir, {recursive: true, force: true});
      throw new Error(`Entrada de arquivo insegura detectada: ${entry.entryName}`);
    }
    const targetPath = path.resolve(tmpDir, normalized);
    if (!targetPath.startsWith(tmpDir + path.sep)) {
      fs.rmSync(tmpDir, {recursive: true, force: true});
      throw new Error(`Violação de confinamento de caminho: ${entry.entryName}`);
    }
    fs.mkdirSync(path.dirname(targetPath), {recursive: true});
    fs.writeFileSync(targetPath, entry.getData());
    if (normalized === 'caixafacil.db' || normalized.endsWith('.db')) {
      if (!dbFilePath) dbFilePath = targetPath;
    } else if (normalized.startsWith('attachments/')) {
      attachmentsCount++;
    }
  }

  if (!dbFilePath || !fs.existsSync(dbFilePath)) {
    fs.rmSync(tmpDir, {recursive: true, force: true});
    throw new Error('Banco de dados SQLite não encontrado dentro do backup.');
  }

  return {tmpDir, dbFilePath, format, attachmentsCount};
}

export function inspectBackupBuffer(buffer: Buffer, filename: string, password?: string): BackupPreview {
  const {tmpDir, dbFilePath, format, attachmentsCount} = extractArchiveToTemp(buffer, filename, password);
  try {
    const src = new Database(dbFilePath, {readonly: true});
    try {
      const countOf = (tbl: string) => {
        try {
          return (src.prepare(`SELECT COUNT(*) as c FROM ${tbl}`).get() as {c: number}).c;
        } catch {
          return 0;
        }
      };
      return {
        format,
        users: countOf('users'),
        accounts: countOf('accounts'),
        transactions: countOf('transactions'),
        products: countOf('products'),
        attachmentsCount,
      };
    } finally {
      src.close();
    }
  } finally {
    fs.rmSync(tmpDir, {recursive: true, force: true});
  }
}

export function restoreBackupBuffer(
  db: Database.Database,
  paths: AppPaths,
  buffer: Buffer,
  filename: string,
  password?: string,
): BackupPreview {
  const {tmpDir, dbFilePath, format, attachmentsCount} = extractArchiveToTemp(buffer, filename, password);
  try {
    const src = new Database(dbFilePath, {readonly: true});
    const preview: BackupPreview = {
      format,
      users: 0,
      accounts: 0,
      transactions: 0,
      products: 0,
      attachmentsCount,
    };

    try {
      const srcTables = (
        src.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all() as Array<{
          name: string;
        }>
      ).map((r) => r.name);

      const destTables = (
        db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all() as Array<{
          name: string;
        }>
      ).map((r) => r.name);

      const commonTables = destTables.filter((t) => srcTables.includes(t) && t !== 'sessions' && t !== 'login_attempts');

      db.pragma('foreign_keys = OFF');
      try {
        db.transaction(() => {
          for (const tbl of destTables) {
            if (tbl === 'sessions' || tbl === 'login_attempts') {
              db.prepare(`DELETE FROM "${tbl}"`).run();
              continue;
            }
            db.prepare(`DELETE FROM "${tbl}"`).run();
          }

          for (const tbl of commonTables) {
            const srcCols = (src.prepare(`PRAGMA table_info("${tbl}")`).all() as Array<{name: string}>).map(
              (c) => c.name,
            );
            const dstCols = (db.prepare(`PRAGMA table_info("${tbl}")`).all() as Array<{name: string}>).map(
              (c) => c.name,
            );
            const cols = dstCols.filter((c) => srcCols.includes(c));
            if (cols.length === 0) continue;

            const colList = cols.map((c) => `"${c}"`).join(', ');
            const placeholders = cols.map(() => '?').join(', ');
            const rows = src.prepare(`SELECT ${colList} FROM "${tbl}"`).all() as Array<Record<string, unknown>>;
            const insertStmt = db.prepare(`INSERT INTO "${tbl}" (${colList}) VALUES (${placeholders})`);
            for (const row of rows) {
              insertStmt.run(...cols.map((c) => row[c]));
            }
          }
        })();
      } finally {
        db.pragma('foreign_keys = ON');
      }

      const countOf = (tbl: string) =>
        (db.prepare(`SELECT COUNT(*) as c FROM ${tbl}`).get() as {c: number}).c;
      preview.users = countOf('users');
      preview.accounts = countOf('accounts');
      preview.transactions = countOf('transactions');
      preview.products = countOf('products');
    } finally {
      src.close();
    }

    // Restore attachments & logos safely
    const srcAttDir = path.join(tmpDir, 'attachments');
    if (fs.existsSync(srcAttDir)) {
      fs.mkdirSync(paths.attachmentsDir, {recursive: true});
      for (const file of fs.readdirSync(srcAttDir)) {
        const safeName = path.basename(file);
        const destFile = path.resolve(paths.attachmentsDir, safeName);
        if (destFile.startsWith(paths.attachmentsDir + path.sep)) {
          fs.copyFileSync(path.join(srcAttDir, file), destFile);
        }
      }
    }
    const srcLogosDir = path.join(tmpDir, 'logos');
    if (fs.existsSync(srcLogosDir)) {
      fs.mkdirSync(paths.logosDir, {recursive: true});
      for (const file of fs.readdirSync(srcLogosDir)) {
        const safeName = path.basename(file);
        const destFile = path.resolve(paths.logosDir, safeName);
        if (destFile.startsWith(paths.logosDir + path.sep)) {
          fs.copyFileSync(path.join(srcLogosDir, file), destFile);
        }
      }
    }

    return preview;
  } finally {
    fs.rmSync(tmpDir, {recursive: true, force: true});
  }
}

export async function runScheduledBackupOnce(
  db: Database.Database,
  paths: AppPaths,
  retentionCount: number,
  encryptPassword?: string,
): Promise<string> {
  const zipBuf = await createZipBackupBuffer(db, paths);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const isEnc = Boolean(encryptPassword && encryptPassword.length > 0);
  const filename = isEnc ? `auto_caixafacil_${stamp}.enc.cfbackup` : `auto_caixafacil_${stamp}.zip`;
  const targetPath = path.resolve(paths.backupsDir, filename);
  if (!targetPath.startsWith(paths.backupsDir + path.sep)) {
    throw new Error('Caminho de backup inválido.');
  }
  const outBuf = isEnc ? encryptBufferAes256Gcm(zipBuf, encryptPassword!) : zipBuf;
  fs.writeFileSync(targetPath, outBuf);

  // Enforce retention
  const files = fs
    .readdirSync(paths.backupsDir)
    .filter((f) => f.startsWith('auto_caixafacil_') && (f.endsWith('.zip') || f.endsWith('.enc.cfbackup')))
    .map((f) => ({
      name: f,
      full: path.resolve(paths.backupsDir, f),
      mtime: fs.statSync(path.resolve(paths.backupsDir, f)).mtimeMs,
    }))
    .sort((a, b) => b.mtime - a.mtime);

  const keep = Math.max(1, retentionCount);
  for (let i = keep; i < files.length; i++) {
    if (files[i].full.startsWith(paths.backupsDir + path.sep)) {
      fs.unlinkSync(files[i].full);
    }
  }

  db.prepare("UPDATE backup_settings SET last_backup_at = datetime('now'), updated_at = datetime('now') WHERE id = 1").run();
  return filename;
}
