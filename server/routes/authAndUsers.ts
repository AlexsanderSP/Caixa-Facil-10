import type Database from 'better-sqlite3';
import express, {type Router} from 'express';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import {
  authenticateMiddleware,
  checkBruteForce,
  clearLoginFailures,
  generateSessionToken,
  getProfileFromReq,
  hashPassword,
  parsePermissions,
  recordLoginFailure,
  requirePermission,
  verifyPassword,
  type AuthenticatedRequest,
} from '../auth.ts';
import {logAudit, type AppPaths} from '../db.ts';
import {getDefaultPermissions, type UserRole} from '../types.ts';

export function createAuthAndUsersRouter(db: Database.Database, paths: AppPaths): Router {
  const router = express.Router();
  const auth = authenticateMiddleware(db);

  const logoUpload = multer({
    storage: multer.memoryStorage(),
    limits: {fileSize: 2 * 1024 * 1024},
  });

  // Public auth status
  router.get('/auth/status', (_req, res) => {
    const row = db.prepare('SELECT COUNT(*) as c FROM users').get() as {c: number};
    res.json({needsInitialSetup: row.c === 0});
  });

  // First-run initial admin setup
  router.post('/auth/setup-initial', (req, res) => {
    const count = (db.prepare('SELECT COUNT(*) as c FROM users').get() as {c: number}).c;
    if (count > 0) {
      res.status(409).json({error: 'Administrador inicial já configurado.'});
      return;
    }

    const {username, name, email, password} = req.body || {};
    if (!username || !name || !password || String(password).length < 6) {
      res.status(400).json({error: 'Informe usuário, nome e senha com pelo menos 6 caracteres.'});
      return;
    }

    const cleanUser = String(username).trim().toLowerCase();
    const passHash = hashPassword(String(password));
    const perms = JSON.stringify(getDefaultPermissions('admin'));

    const info = db
      .prepare(
        `INSERT INTO users (username, name, email, password_hash, role, permissions_json, is_active)
         VALUES (?, ?, ?, ?, 'admin', ?, 1)`,
      )
      .run(cleanUser, String(name).trim(), String(email || '').trim(), passHash, perms);

    const userId = Number(info.lastInsertRowid);
    const token = generateSessionToken();
    const expiresAt = new Date(Date.now() + 1000 * 60 * 60 * 24 * 7).toISOString();
    db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)').run(
      token,
      userId,
      expiresAt,
    );

    logAudit(db, {id: userId, name: String(name)}, 'create', 'user', userId, 'Administrador inicial criado');

    res.status(201).json({
      token,
      user: {
        id: userId,
        username: cleanUser,
        name: String(name).trim(),
        email: String(email || '').trim(),
        role: 'admin',
        permissions: getDefaultPermissions('admin'),
        is_active: 1,
      },
    });
  });

  // Login with anti-brute force (HTTP 429 + Retry-After after 5 errors)
  router.post('/auth/login', (req, res) => {
    const {username, password} = req.body || {};
    const cleanUser = String(username || '').trim().toLowerCase();
    const ip = req.ip || req.socket.remoteAddress || 'local';
    const attemptKey = `${cleanUser || 'unknown'}@${ip}`;

    const lockState = checkBruteForce(db, attemptKey);
    if (lockState.locked) {
      res.setHeader('Retry-After', String(lockState.retryAfter));
      res.status(429).json({
        error: `Muitas tentativas inválidas. Aguarde ${lockState.retryAfter}s para tentar novamente.`,
        retryAfter: lockState.retryAfter,
      });
      return;
    }

    if (!cleanUser || !password) {
      res.status(400).json({error: 'Usuário e senha são obrigatórios.'});
      return;
    }

    const userRow = db
      .prepare('SELECT * FROM users WHERE username = ?')
      .get(cleanUser) as
      | {
          id: number;
          username: string;
          name: string;
          email: string;
          password_hash: string;
          role: UserRole;
          permissions_json: string;
          is_active: number;
        }
      | undefined;

    if (!userRow || !userRow.is_active || !verifyPassword(String(password), userRow.password_hash)) {
      const fail = recordLoginFailure(db, attemptKey);
      if (fail.locked) {
        res.setHeader('Retry-After', String(fail.retryAfter));
        res.status(429).json({
          error: `Conta temporariamente bloqueada após ${fail.attempts} erros. Tente em ${fail.retryAfter}s.`,
          retryAfter: fail.retryAfter,
        });
        return;
      }
      res.status(401).json({
        error: 'Usuário ou senha inválidos.',
        remainingAttempts: Math.max(0, 5 - fail.attempts),
      });
      return;
    }

    clearLoginFailures(db, attemptKey);
    const token = generateSessionToken();
    const expiresAt = new Date(Date.now() + 1000 * 60 * 60 * 24 * 7).toISOString();
    db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)').run(
      token,
      userRow.id,
      expiresAt,
    );

    logAudit(db, {id: userRow.id, name: userRow.name}, 'login', 'session', userRow.id, 'Login efetuado');

    res.json({
      token,
      user: {
        id: userRow.id,
        username: userRow.username,
        name: userRow.name,
        email: userRow.email,
        role: userRow.role,
        permissions: parsePermissions(userRow.permissions_json, userRow.role),
        is_active: userRow.is_active,
      },
    });
  });

  router.post('/auth/logout', auth, (req: AuthenticatedRequest, res) => {
    if (req.authToken) {
      db.prepare('DELETE FROM sessions WHERE token = ?').run(req.authToken);
    }
    res.json({ok: true});
  });

  router.post('/auth/change-password', auth, (req: AuthenticatedRequest, res) => {
    const {currentPassword, newPassword} = req.body || {};
    if (!currentPassword || !newPassword || String(newPassword).length < 6) {
      res.status(400).json({error: 'Informe a senha atual e a nova senha (mínimo 6 caracteres).'});
      return;
    }
    const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user!.id) as
      | {password_hash: string}
      | undefined;
    if (!row || !verifyPassword(String(currentPassword), row.password_hash)) {
      res.status(400).json({error: 'Senha atual incorreta.'});
      return;
    }
    const newHash = hashPassword(String(newPassword));
    db.prepare("UPDATE users SET password_hash = ?, updated_at = datetime('now') WHERE id = ?").run(
      newHash,
      req.user!.id,
    );
    logAudit(db, req.user!, 'update', 'user_password', req.user!.id, 'Senha própria alterada');
    res.json({ok: true});
  });

  // Bootstrap authenticated state
  router.get('/bootstrap', auth, (req: AuthenticatedRequest, res) => {
    const profileType = getProfileFromReq(req);
    const company = db.prepare('SELECT * FROM company_settings WHERE profile_type = ?').get(profileType);
    const accounts = db
      .prepare('SELECT * FROM accounts WHERE profile_type = ? ORDER BY id ASC')
      .all(profileType);
    const categories = db
      .prepare('SELECT * FROM categories WHERE profile_type = ? ORDER BY code ASC, name ASC')
      .all(profileType);
    const costCenters = db
      .prepare('SELECT * FROM cost_centers WHERE profile_type = ? ORDER BY code ASC, name ASC')
      .all(profileType);
    const locks = db
      .prepare('SELECT * FROM accounting_locks WHERE profile_type = ? ORDER BY month DESC')
      .all(profileType);
    const prefRows = db.prepare('SELECT key, value FROM app_preferences').all() as Array<{
      key: string;
      value: string;
    }>;
    const preferences: Record<string, string> = {};
    for (const r of prefRows) preferences[r.key] = r.value;

    res.json({
      user: req.user,
      profileType,
      company,
      accounts,
      categories,
      costCenters,
      accountingLocks: locks,
      preferences,
    });
  });

  router.put('/preferences/:key', auth, (req: AuthenticatedRequest, res) => {
    const key = String(req.params.key).replace(/[^a-zA-Z0-9_.-]/g, '');
    const value = String(req.body?.value ?? '');
    db.prepare(
      'INSERT INTO app_preferences (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = ?',
    ).run(key, value, value);
    res.json({ok: true, key, value});
  });

  // Users CRUD & RBAC
  router.get('/users', auth, requirePermission('users', 'view'), (_req, res) => {
    const rows = db
      .prepare('SELECT id, username, name, email, role, permissions_json, is_active, created_at FROM users ORDER BY id ASC')
      .all() as Array<{
      id: number;
      username: string;
      name: string;
      email: string;
      role: UserRole;
      permissions_json: string;
      is_active: number;
      created_at: string;
    }>;
    res.json(
      rows.map((u) => ({
        ...u,
        permissions: parsePermissions(u.permissions_json, u.role),
      })),
    );
  });

  router.post('/users', auth, requirePermission('users', 'edit'), (req: AuthenticatedRequest, res) => {
    const {username, name, email, password, role, permissions, is_active} = req.body || {};
    if (!username || !name || !password || String(password).length < 6) {
      res.status(400).json({error: 'Informe usuário, nome e senha (mín. 6 caracteres).'});
      return;
    }
    const cleanUser = String(username).trim().toLowerCase();
    const validRole: UserRole = ['admin', 'manager', 'operator', 'viewer'].includes(role)
      ? role
      : 'operator';
    const perms = permissions || getDefaultPermissions(validRole);

    try {
      const info = db
        .prepare(
          `INSERT INTO users (username, name, email, password_hash, role, permissions_json, is_active)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          cleanUser,
          String(name).trim(),
          String(email || '').trim(),
          hashPassword(String(password)),
          validRole,
          JSON.stringify(perms),
          is_active === 0 ? 0 : 1,
        );
      logAudit(db, req.user!, 'create', 'user', Number(info.lastInsertRowid), `Usuário ${cleanUser} (${validRole}) criado`);
      res.status(201).json({id: Number(info.lastInsertRowid)});
    } catch {
      res.status(409).json({error: 'Nome de usuário já existe.'});
    }
  });

  router.put('/users/:id', auth, requirePermission('users', 'edit'), (req: AuthenticatedRequest, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as
      | {id: number; username: string; role: UserRole}
      | undefined;
    if (!existing) {
      res.status(404).json({error: 'Usuário não encontrado.'});
      return;
    }
    const {name, email, role, permissions, is_active, password} = req.body || {};
    const validRole: UserRole = ['admin', 'manager', 'operator', 'viewer'].includes(role)
      ? role
      : existing.role;
    const perms = permissions || getDefaultPermissions(validRole);

    db.prepare(
      `UPDATE users
       SET name = COALESCE(?, name),
           email = COALESCE(?, email),
           role = ?,
           permissions_json = ?,
           is_active = COALESCE(?, is_active),
           updated_at = datetime('now')
       WHERE id = ?`,
    ).run(
      name ?? null,
      email ?? null,
      validRole,
      JSON.stringify(perms),
      is_active !== undefined ? (is_active ? 1 : 0) : null,
      id,
    );

    if (password && String(password).length >= 6) {
      db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(String(password)), id);
    }

    logAudit(db, req.user!, 'update', 'user', id, `Usuário ${existing.username} atualizado`);
    res.json({ok: true});
  });

  router.delete('/users/:id', auth, requirePermission('users', 'edit'), (req: AuthenticatedRequest, res) => {
    const id = Number(req.params.id);
    if (id === req.user!.id) {
      res.status(400).json({error: 'Não é possível excluir o próprio usuário logado.'});
      return;
    }
    const existing = db.prepare('SELECT username FROM users WHERE id = ?').get(id) as
      | {username: string}
      | undefined;
    if (!existing) {
      res.status(404).json({error: 'Usuário não encontrado.'});
      return;
    }
    db.prepare('DELETE FROM users WHERE id = ?').run(id);
    logAudit(db, req.user!, 'delete', 'user', id, `Usuário ${existing.username} excluído`);
    res.json({ok: true});
  });

  // Audit logs
  router.get('/audit-logs', auth, requirePermission('users', 'view'), (req, res) => {
    const {user_name, action, entity, from, to, limit} = req.query;
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (user_name) {
      clauses.push('user_name LIKE ?');
      params.push(`%${String(user_name)}%`);
    }
    if (action) {
      clauses.push('action = ?');
      params.push(String(action));
    }
    if (entity) {
      clauses.push('entity = ?');
      params.push(String(entity));
    }
    if (from) {
      clauses.push('date(created_at) >= date(?)');
      params.push(String(from));
    }
    if (to) {
      clauses.push('date(created_at) <= date(?)');
      params.push(String(to));
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const lim = Math.min(500, Math.max(10, Number(limit || 150)));
    const rows = db
      .prepare(`SELECT * FROM audit_logs ${where} ORDER BY id DESC LIMIT ?`)
      .all(...params, lim);
    res.json(rows);
  });

  // Company Settings
  router.get('/company', auth, (req, res) => {
    const profileType = getProfileFromReq(req);
    const row = db.prepare('SELECT * FROM company_settings WHERE profile_type = ?').get(profileType);
    res.json(row || {});
  });

  router.put('/company', auth, requirePermission('commercial', 'edit'), (req: AuthenticatedRequest, res) => {
    const profileType = getProfileFromReq(req);
    const {legal_name, trade_name, document, ie, address, phone, email, pix_key, footer_text} =
      req.body || {};
    db.prepare(
      `UPDATE company_settings
       SET legal_name = COALESCE(?, legal_name),
           trade_name = COALESCE(?, trade_name),
           document = COALESCE(?, document),
           ie = COALESCE(?, ie),
           address = COALESCE(?, address),
           phone = COALESCE(?, phone),
           email = COALESCE(?, email),
           pix_key = COALESCE(?, pix_key),
           footer_text = COALESCE(?, footer_text),
           updated_at = datetime('now')
       WHERE profile_type = ?`,
    ).run(
      legal_name ?? null,
      trade_name ?? null,
      document ?? null,
      ie ?? null,
      address ?? null,
      phone ?? null,
      email ?? null,
      pix_key ?? null,
      footer_text ?? null,
      profileType,
    );
    logAudit(db, req.user!, 'update', 'company_settings', profileType, 'Dados da empresa atualizados', profileType);
    res.json(db.prepare('SELECT * FROM company_settings WHERE profile_type = ?').get(profileType));
  });

  router.post(
    '/company/logo',
    auth,
    requirePermission('commercial', 'edit'),
    logoUpload.single('logo'),
    (req: AuthenticatedRequest, res) => {
      const profileType = getProfileFromReq(req);
      if (!req.file) {
        res.status(400).json({error: 'Arquivo de logotipo não enviado.'});
        return;
      }
      const ext = path.extname(req.file.originalname).toLowerCase();
      if (!['.png', '.jpg', '.jpeg', '.webp', '.svg'].includes(ext)) {
        res.status(400).json({error: 'Formato de imagem inválido (use PNG, JPG, WEBP ou SVG).'});
        return;
      }
      const filename = `logo_${profileType}${ext}`;
      const target = path.resolve(paths.logosDir, filename);
      if (!target.startsWith(paths.logosDir + path.sep)) {
        res.status(400).json({error: 'Caminho inválido.'});
        return;
      }
      fs.writeFileSync(target, req.file.buffer);
      const urlPath = `/api/company/logo/${filename}`;
      db.prepare("UPDATE company_settings SET logo_path = ?, updated_at = datetime('now') WHERE profile_type = ?").run(
        urlPath,
        profileType,
      );
      logAudit(db, req.user!, 'update', 'company_logo', profileType, 'Logotipo atualizado', profileType);
      res.json({logo_path: urlPath});
    },
  );

  router.get('/company/logo/:filename', (req, res) => {
    const safeName = path.basename(req.params.filename);
    const target = path.resolve(paths.logosDir, safeName);
    if (!target.startsWith(paths.logosDir + path.sep) || !fs.existsSync(target)) {
      res.status(404).end();
      return;
    }
    res.sendFile(target);
  });

  return router;
}
