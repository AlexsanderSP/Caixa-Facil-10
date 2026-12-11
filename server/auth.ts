import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import type {NextFunction, Request, Response} from 'express';
import {
  getDefaultPermissions,
  type AuthUser,
  type ModuleKey,
  type ProfileType,
  type RolePermissionsMatrix,
  type UserRole,
} from './types.ts';

export interface AuthenticatedRequest extends Request {
  user?: AuthUser;
  authToken?: string;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(derived, expectedBuf);
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

export function parsePermissions(jsonStr: string | null | undefined, role: UserRole): RolePermissionsMatrix {
  if (!jsonStr) return getDefaultPermissions(role);
  try {
    const parsed = JSON.parse(jsonStr) as RolePermissionsMatrix;
    if (parsed && parsed.profiles && parsed.modules) return parsed;
  } catch {
    // fallback
  }
  return getDefaultPermissions(role);
}

const MAX_LOGIN_ATTEMPTS = 5;
const LOCK_DURATION_SECONDS = 300; // 5 minutes

export function checkBruteForce(
  db: Database.Database,
  attemptKey: string,
): {locked: boolean; retryAfter: number} {
  const row = db
    .prepare('SELECT attempts, locked_until FROM login_attempts WHERE key = ?')
    .get(attemptKey) as {attempts: number; locked_until: string | null} | undefined;
  if (!row || !row.locked_until) {
    return {locked: false, retryAfter: 0};
  }
  const lockedMs = Date.parse(row.locked_until);
  const nowMs = Date.now();
  if (lockedMs > nowMs) {
    return {locked: true, retryAfter: Math.max(1, Math.ceil((lockedMs - nowMs) / 1000))};
  }
  // lock expired, reset
  db.prepare('DELETE FROM login_attempts WHERE key = ?').run(attemptKey);
  return {locked: false, retryAfter: 0};
}

export function recordLoginFailure(
  db: Database.Database,
  attemptKey: string,
): {locked: boolean; retryAfter: number; attempts: number} {
  const row = db
    .prepare('SELECT attempts FROM login_attempts WHERE key = ?')
    .get(attemptKey) as {attempts: number} | undefined;
  const attempts = (row?.attempts ?? 0) + 1;
  if (attempts >= MAX_LOGIN_ATTEMPTS) {
    const lockedUntil = new Date(Date.now() + LOCK_DURATION_SECONDS * 1000).toISOString();
    db.prepare(
      `INSERT INTO login_attempts (key, attempts, locked_until, updated_at)
       VALUES (?, ?, ?, datetime('now'))
       ON CONFLICT(key) DO UPDATE SET attempts = ?, locked_until = ?, updated_at = datetime('now')`,
    ).run(attemptKey, attempts, lockedUntil, attempts, lockedUntil);
    return {locked: true, retryAfter: LOCK_DURATION_SECONDS, attempts};
  }
  db.prepare(
    `INSERT INTO login_attempts (key, attempts, locked_until, updated_at)
     VALUES (?, ?, NULL, datetime('now'))
     ON CONFLICT(key) DO UPDATE SET attempts = ?, locked_until = NULL, updated_at = datetime('now')`,
  ).run(attemptKey, attempts, attempts);
  return {locked: false, retryAfter: 0, attempts};
}

export function clearLoginFailures(db: Database.Database, attemptKey: string): void {
  db.prepare('DELETE FROM login_attempts WHERE key = ?').run(attemptKey);
}

export function authenticateMiddleware(db: Database.Database) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const authHeader = req.headers.authorization;
    const token =
      authHeader && authHeader.startsWith('Bearer ')
        ? authHeader.slice(7).trim()
        : (typeof req.query.token === 'string' ? req.query.token.trim() : '');

    if (!token) {
      res.status(401).json({error: 'Autenticação necessária.'});
      return;
    }

    const row = db
      .prepare(
        `SELECT s.token, s.expires_at, u.id, u.username, u.name, u.email, u.role, u.permissions_json, u.is_active
         FROM sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.token = ?`,
      )
      .get(token) as
      | {
          token: string;
          expires_at: string;
          id: number;
          username: string;
          name: string;
          email: string;
          role: UserRole;
          permissions_json: string;
          is_active: number;
        }
      | undefined;

    if (!row || !row.is_active) {
      res.status(401).json({error: 'Sessão inválida ou usuário inativo.'});
      return;
    }

    if (Date.parse(row.expires_at) <= Date.now()) {
      db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
      res.status(401).json({error: 'Sessão expirada. Faça login novamente.'});
      return;
    }

    req.user = {
      id: row.id,
      username: row.username,
      name: row.name,
      email: row.email,
      role: row.role,
      permissions: parsePermissions(row.permissions_json, row.role),
      is_active: row.is_active,
    };
    req.authToken = token;
    next();
  };
}

export function requirePermission(moduleKey: ModuleKey, level: 'view' | 'edit') {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const user = req.user;
    if (!user) {
      res.status(401).json({error: 'Não autenticado.'});
      return;
    }
    if (user.role === 'admin') {
      next();
      return;
    }
    const perm = user.permissions.modules?.[moduleKey];
    if (!perm || !perm[level]) {
      res.status(403).json({error: `Sem permissão de ${level === 'edit' ? 'edição' : 'visualização'} para ${moduleKey}.`});
      return;
    }
    const profileHeader = (req.headers['x-profile-type'] || req.query.profile_type || req.body?.profile_type) as
      | ProfileType
      | undefined;
    if (profileHeader === 'business' || profileHeader === 'personal') {
      if (!user.permissions.profiles?.[profileHeader]) {
        res.status(403).json({error: `Sem acesso ao perfil ${profileHeader}.`});
        return;
      }
    }
    next();
  };
}

export function getProfileFromReq(req: Request): ProfileType {
  const raw = String(req.headers['x-profile-type'] || req.query.profile_type || req.body?.profile_type || 'business');
  return raw === 'personal' ? 'personal' : 'business';
}

export function assertAccountingUnlocked(
  db: Database.Database,
  profileType: ProfileType,
  dateStr: string | null | undefined,
): void {
  if (!dateStr || dateStr.length < 7) return;
  const month = dateStr.slice(0, 7);
  const lock = db
    .prepare('SELECT month, locked_by FROM accounting_locks WHERE profile_type = ? AND month = ?')
    .get(profileType, month) as {month: string; locked_by: string} | undefined;
  if (lock) {
    const err = new Error(`Período contábil ${month} está travado por ${lock.locked_by}.`) as Error & {
      status?: number;
    };
    err.status = 423;
    throw err;
  }
}
