import type Database from 'better-sqlite3';
import express, {type Router} from 'express';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import {authenticateMiddleware, requirePermission, type AuthenticatedRequest} from '../auth.ts';
import {logAudit, type AppPaths} from '../db.ts';
import {
  createZipBackupBuffer,
  encryptBufferAes256Gcm,
  inspectBackupBuffer,
  restoreBackupBuffer,
  runScheduledBackupOnce,
} from '../services/backupService.ts';

export function createBackupRouter(db: Database.Database, paths: AppPaths): Router {
  const router = express.Router();
  const auth = authenticateMiddleware(db);
  const upload = multer({storage: multer.memoryStorage(), limits: {fileSize: 100 * 1024 * 1024}});

  router.get('/backup/settings', auth, requirePermission('backup', 'view'), (_req, res) => {
    const settings = db.prepare('SELECT * FROM backup_settings WHERE id = 1').get();
    const files = fs.existsSync(paths.backupsDir)
      ? fs
          .readdirSync(paths.backupsDir)
          .filter((f) => f.endsWith('.zip') || f.endsWith('.enc.cfbackup'))
          .map((f) => {
            const full = path.resolve(paths.backupsDir, f);
            const st = fs.statSync(full);
            return {filename: f, sizeBytes: st.size, createdAt: st.mtime.toISOString()};
          })
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      : [];
    res.json({settings, files});
  });

  router.put('/backup/settings', auth, requirePermission('backup', 'edit'), (req: AuthenticatedRequest, res) => {
    const {schedule, retention_count, encrypt_auto} = req.body || {};
    const validSchedule = ['off', '6h', '12h', 'daily', 'weekly'].includes(schedule) ? schedule : 'off';
    const retention = Math.min(100, Math.max(1, Number(retention_count || 7)));
    db.prepare(
      "UPDATE backup_settings SET schedule = ?, retention_count = ?, encrypt_auto = ?, updated_at = datetime('now') WHERE id = 1",
    ).run(validSchedule, retention, encrypt_auto ? 1 : 0);
    logAudit(db, req.user!, 'update', 'backup_settings', 1, `Agendamento de backup: ${validSchedule} (reter ${retention})`);
    res.json(db.prepare('SELECT * FROM backup_settings WHERE id = 1').get());
  });

  router.post('/backup/export', auth, requirePermission('backup', 'view'), async (req: AuthenticatedRequest, res) => {
    const {password} = req.body || {};
    try {
      const zipBuf = await createZipBackupBuffer(db, paths);
      const stamp = new Date().toISOString().slice(0, 10);
      if (password && String(password).length > 0) {
        const enc = encryptBufferAes256Gcm(zipBuf, String(password));
        logAudit(db, req.user!, 'export', 'backup', null, 'Backup criptografado AES-256-GCM exportado');
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('Content-Disposition', `attachment; filename="caixafacil_${stamp}.enc.cfbackup"`);
        res.send(enc);
        return;
      }
      logAudit(db, req.user!, 'export', 'backup', null, 'Backup .zip exportado');
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="caixafacil_${stamp}.zip"`);
      res.send(zipBuf);
    } catch (err) {
      res.status(500).json({error: err instanceof Error ? err.message : 'Erro ao gerar backup.'});
    }
  });

  router.post('/backup/run-now', auth, requirePermission('backup', 'edit'), async (req: AuthenticatedRequest, res) => {
    const settings = db.prepare('SELECT * FROM backup_settings WHERE id = 1').get() as {
      retention_count: number;
      encrypt_auto: number;
    };
    const password = req.body?.password ? String(req.body.password) : undefined;
    try {
      const filename = await runScheduledBackupOnce(
        db,
        paths,
        settings.retention_count,
        settings.encrypt_auto ? password : undefined,
      );
      logAudit(db, req.user!, 'run_backup', 'backup', filename, `Snapshot local criado: ${filename}`);
      res.json({ok: true, filename});
    } catch (err) {
      res.status(500).json({error: err instanceof Error ? err.message : 'Falha ao executar backup.'});
    }
  });

  router.get('/backup/files/:filename', auth, requirePermission('backup', 'view'), (req, res) => {
    const safeName = path.basename(req.params.filename);
    const target = path.resolve(paths.backupsDir, safeName);
    if (!target.startsWith(paths.backupsDir + path.sep) || !fs.existsSync(target)) {
      res.status(404).json({error: 'Arquivo de backup não encontrado.'});
      return;
    }
    res.download(target, safeName);
  });

  router.post(
    '/backup/inspect',
    auth,
    requirePermission('backup', 'edit'),
    upload.single('file'),
    (req, res) => {
      if (!req.file) {
        res.status(400).json({error: 'Arquivo não enviado.'});
        return;
      }
      try {
        const preview = inspectBackupBuffer(
          req.file.buffer,
          req.file.originalname,
          req.body?.password ? String(req.body.password) : undefined,
        );
        res.json(preview);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Erro ao inspecionar backup.';
        if (msg === 'PASSWORD_REQUIRED') {
          res.status(422).json({error: 'Este arquivo é criptografado. Informe a senha de descriptografia.', requiresPassword: true});
          return;
        }
        res.status(400).json({error: msg});
      }
    },
  );

  router.post(
    '/backup/restore',
    auth,
    requirePermission('backup', 'edit'),
    upload.single('file'),
    (req: AuthenticatedRequest, res) => {
      if (!req.file) {
        res.status(400).json({error: 'Arquivo de backup não enviado.'});
        return;
      }
      try {
        const preview = restoreBackupBuffer(
          db,
          paths,
          req.file.buffer,
          req.file.originalname,
          req.body?.password ? String(req.body.password) : undefined,
        );
        res.json({ok: true, preview});
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Falha ao restaurar backup.';
        res.status(400).json({error: msg});
      }
    },
  );

  return router;
}
