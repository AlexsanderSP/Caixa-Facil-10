import type Database from 'better-sqlite3';
import express, {type Express, type NextFunction, type Request, type Response} from 'express';
import {initDatabase, resolveAppPaths, type AppPaths} from './db.ts';
import {createAnalyticsRouter} from './routes/analytics.ts';
import {createAuthAndUsersRouter} from './routes/authAndUsers.ts';
import {createBackupRouter} from './routes/backup.ts';
import {createCommercialRouter} from './routes/commercial.ts';
import {createFinanceRouter} from './routes/finance.ts';
import {createPosRouter} from './routes/pos.ts';
import {createReconciliationRouter} from './routes/reconciliation.ts';
import {runScheduledBackupOnce} from './services/backupService.ts';

export interface ServerAppContext {
  app: Express;
  db: Database.Database;
  paths: AppPaths;
  stopScheduler: () => void;
}

export function createApp(customDbPath?: string): ServerAppContext {
  const paths = resolveAppPaths(customDbPath);
  const db = initDatabase(paths.dbPath);

  const app = express();
  app.set('trust proxy', true);
  app.use(express.json({limit: '15mb'}));
  app.use(express.urlencoded({extended: true, limit: '15mb'}));

  // Healthcheck
  app.get('/api/health', (_req, res) => {
    res.json({ok: true, app: 'CaixaFácil'});
  });

  // Mount API routes
  app.use('/api', createAuthAndUsersRouter(db, paths));
  app.use('/api', createFinanceRouter(db, paths));
  app.use('/api', createReconciliationRouter(db));
  app.use('/api', createCommercialRouter(db));
  app.use('/api', createPosRouter(db));
  app.use('/api', createAnalyticsRouter(db));
  app.use('/api', createBackupRouter(db, paths));

  // Central error handler (handles HTTP 423 Locked and validation errors cleanly)
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const e = err as Error & {status?: number};
    const status = e.status || 500;
    res.status(status).json({error: e.message || 'Erro interno no servidor.'});
  });

  // Scheduled backup timer (checks every 15 minutes)
  const intervalMs = 15 * 60 * 1000;
  const timer = setInterval(() => {
    try {
      const cfg = db.prepare('SELECT * FROM backup_settings WHERE id = 1').get() as
        | {schedule: string; retention_count: number; last_backup_at: string | null}
        | undefined;
      if (!cfg || cfg.schedule === 'off') return;
      const dueHours =
        cfg.schedule === '6h' ? 6 : cfg.schedule === '12h' ? 12 : cfg.schedule === 'daily' ? 24 : 168;
      const lastMs = cfg.last_backup_at ? Date.parse(cfg.last_backup_at) : 0;
      if (Date.now() - lastMs >= dueHours * 3600 * 1000) {
        void runScheduledBackupOnce(db, paths, cfg.retention_count);
      }
    } catch {
      // ignore scheduler background errors
    }
  }, intervalMs);
  timer.unref();

  return {
    app,
    db,
    paths,
    stopScheduler: () => clearInterval(timer),
  };
}
