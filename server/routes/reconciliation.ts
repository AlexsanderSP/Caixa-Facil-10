import type Database from 'better-sqlite3';
import express, {type Router} from 'express';
import multer from 'multer';
import {
  assertAccountingUnlocked,
  authenticateMiddleware,
  getProfileFromReq,
  requirePermission,
  type AuthenticatedRequest,
} from '../auth.ts';
import {logAudit} from '../db.ts';
import {runHybridAi} from '../services/aiProvider.ts';
import {extractTextFromPdfBuffer} from '../services/pdfText.ts';
import {
  buildStatementDedupHash,
  computeMatchScore,
  parseCsvStatement,
  parseJsonStatement,
  parseOfxStatement,
  type ParsedStatementLine,
} from '../services/statementParser.ts';

export function createReconciliationRouter(db: Database.Database): Router {
  const router = express.Router();
  const auth = authenticateMiddleware(db);
  const upload = multer({storage: multer.memoryStorage(), limits: {fileSize: 10 * 1024 * 1024}});

  // Rules CRUD
  router.get('/reconciliation/rules', auth, requirePermission('reconciliation', 'view'), (req, res) => {
    const profileType = getProfileFromReq(req);
    const rows = db
      .prepare(
        `SELECT r.*, c.name as category_name, cc.name as cost_center_name, ct.name as contact_name
         FROM reconciliation_rules r
         LEFT JOIN categories c ON c.id = r.category_id
         LEFT JOIN cost_centers cc ON cc.id = r.cost_center_id
         LEFT JOIN contacts ct ON ct.id = r.contact_id
         WHERE r.profile_type = ?
         ORDER BY r.priority ASC, r.id DESC`,
      )
      .all(profileType);
    res.json(rows);
  });

  router.post('/reconciliation/rules', auth, requirePermission('reconciliation', 'edit'), (req: AuthenticatedRequest, res) => {
    const profileType = getProfileFromReq(req);
    const {
      name,
      pattern,
      is_regex,
      priority,
      optional_amount,
      account_type,
      action,
      tx_type,
      category_id,
      cost_center_id,
      contact_id,
      is_active,
    } = req.body || {};
    if (!name || !pattern) {
      res.status(400).json({error: 'Nome e padrão de correspondência são obrigatórios.'});
      return;
    }
    const info = db
      .prepare(
        `INSERT INTO reconciliation_rules (
          profile_type, name, pattern, is_regex, priority, optional_amount, account_type, action, tx_type,
          category_id, cost_center_id, contact_id, is_active
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        profileType,
        String(name).trim(),
        String(pattern).trim(),
        is_regex ? 1 : 0,
        Number(priority || 10),
        optional_amount !== undefined && optional_amount !== '' && optional_amount !== null ? Number(optional_amount) : null,
        account_type || null,
        action === 'auto_create_reconcile' ? 'auto_create_reconcile' : 'classify',
        tx_type === 'income' ? 'income' : 'expense',
        category_id ? Number(category_id) : null,
        cost_center_id ? Number(cost_center_id) : null,
        contact_id ? Number(contact_id) : null,
        is_active === 0 ? 0 : 1,
      );
    logAudit(db, req.user!, 'create', 'reconciliation_rule', Number(info.lastInsertRowid), `Regra "${name}" criada`, profileType);
    res.status(201).json({id: Number(info.lastInsertRowid)});
  });

  router.delete('/reconciliation/rules/:id', auth, requirePermission('reconciliation', 'edit'), (req: AuthenticatedRequest, res) => {
    const profileType = getProfileFromReq(req);
    const id = Number(req.params.id);
    db.prepare('DELETE FROM reconciliation_rules WHERE id = ? AND profile_type = ?').run(id, profileType);
    logAudit(db, req.user!, 'delete', 'reconciliation_rule', id, `Regra #${id} removida`, profileType);
    res.json({ok: true});
  });

  // Import statement (OFX, CSV, JSON, or AI fallback for PDF/image)
  router.post(
    '/reconciliation/import',
    auth,
    requirePermission('reconciliation', 'edit'),
    upload.single('file'),
    async (req: AuthenticatedRequest, res) => {
      const profileType = getProfileFromReq(req);
      const accountId = Number(req.body?.account_id);
      if (!accountId) {
        res.status(400).json({error: 'Selecione a conta bancária do extrato.'});
        return;
      }

      const account = db
        .prepare('SELECT id, type FROM accounts WHERE id = ? AND profile_type = ?')
        .get(accountId, profileType) as {id: number; type: string} | undefined;
      if (!account) {
        res.status(404).json({error: 'Conta não encontrada.'});
        return;
      }

      const filename = req.file?.originalname || String(req.body?.filename || 'extrato.csv');
      const ext = filename.toLowerCase().split('.').pop() || '';
      let parsedLines: ParsedStatementLine[] = [];
      let format = ext.toUpperCase();

      try {
        if (req.file && (ext === 'pdf' || ['png', 'jpg', 'jpeg', 'webp'].includes(ext))) {
          let extractedText = '';
          let fileBase64: string | undefined;
          let mimeType: string | undefined;
          if (ext === 'pdf') {
            extractedText = extractTextFromPdfBuffer(req.file.buffer);
            if (extractedText.length < 25) {
              fileBase64 = req.file.buffer.toString('base64');
              mimeType = 'application/pdf';
            }
          } else {
            fileBase64 = req.file.buffer.toString('base64');
            mimeType = req.file.mimetype;
          }
          const aiRes = (await runHybridAi({
            mode: 'statement',
            text: extractedText || 'Extraia as linhas do extrato.',
            fileBase64,
            mimeType,
          })) as {lines?: Array<{date: string; amount: number; type: 'income' | 'expense'; description: string}>};
          parsedLines = (aiRes.lines || []).map((l) => ({
            date: l.date,
            amount: Math.abs(Number(l.amount)),
            type: l.type === 'income' ? 'income' : 'expense',
            description: l.description,
            fitid: '',
            dedup_hash: buildStatementDedupHash(
              accountId,
              l.date,
              Math.abs(Number(l.amount)),
              l.type === 'income' ? 'income' : 'expense',
              '',
              l.description,
            ),
          }));
          format = `${ext.toUpperCase()}-IA`;
        } else {
          const text = req.file ? req.file.buffer.toString('utf8') : String(req.body?.content || '');
          if (ext === 'ofx' || /<OFX>/i.test(text)) {
            parsedLines = parseOfxStatement(text, accountId);
            format = 'OFX';
          } else if (ext === 'json' || text.trim().startsWith('[') || text.trim().startsWith('{')) {
            parsedLines = parseJsonStatement(text, accountId);
            format = 'JSON';
          } else {
            parsedLines = parseCsvStatement(text, accountId);
            format = 'CSV';
          }
        }
      } catch (err) {
        res.status(400).json({error: err instanceof Error ? err.message : 'Erro ao interpretar extrato.'});
        return;
      }

      const rules = db
        .prepare('SELECT * FROM reconciliation_rules WHERE profile_type = ? AND is_active = 1 ORDER BY priority ASC')
        .all(profileType) as Array<{
        id: number;
        pattern: string;
        is_regex: number;
        optional_amount: number | null;
        account_type: string | null;
        action: string;
        tx_type: string;
        category_id: number | null;
        cost_center_id: number | null;
        contact_id: number | null;
      }>;

      const candidateTxs = db
        .prepare(
          "SELECT id, type, description, amount, due_date, paid_date FROM transactions WHERE profile_type = ? AND reconciled = 0 AND status != 'cancelled'",
        )
        .all(profileType) as Array<{
        id: number;
        type: string;
        description: string;
        amount: number;
        due_date: string;
        paid_date: string | null;
      }>;

      const summary = db.transaction(() => {
        const bInfo = db
          .prepare(
            'INSERT INTO bank_import_batches (profile_type, account_id, filename, format, total_lines) VALUES (?, ?, ?, ?, ?)',
          )
          .run(profileType, accountId, filename, format, parsedLines.length);
        const batchId = Number(bInfo.lastInsertRowid);

        let imported = 0;
        let skipped = 0;
        let autoReconciled = 0;

        for (const line of parsedLines) {
          const dup = db
            .prepare('SELECT id FROM bank_statement_lines WHERE account_id = ? AND dedup_hash = ?')
            .get(accountId, line.dedup_hash);
          if (dup) {
            skipped++;
            continue;
          }

          // Check automatic rules
          let matchedRule: (typeof rules)[number] | null = null;
          for (const rule of rules) {
            if (rule.account_type && rule.account_type !== account.type) continue;
            if (rule.optional_amount !== null && Math.abs(rule.optional_amount - line.amount) > 0.01) continue;
            let hit = false;
            if (rule.is_regex) {
              try {
                hit = new RegExp(rule.pattern, 'i').test(line.description);
              } catch {
                hit = false;
              }
            } else {
              hit = line.description.toLowerCase().includes(rule.pattern.toLowerCase());
            }
            if (hit) {
              matchedRule = rule;
              break;
            }
          }

          if (matchedRule && matchedRule.action === 'auto_create_reconcile') {
            assertAccountingUnlocked(db, profileType, line.date);
            const txInfo = db
              .prepare(
                `INSERT INTO transactions (
                  profile_type, type, description, amount, paid_amount, competence_date, due_date, paid_date,
                  status, account_id, category_id, cost_center_id, contact_id, reconciled
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'paid', ?, ?, ?, ?, 1)`,
              )
              .run(
                profileType,
                line.type,
                line.description,
                line.amount,
                line.amount,
                line.date,
                line.date,
                line.date,
                accountId,
                matchedRule.category_id,
                matchedRule.cost_center_id,
                matchedRule.contact_id,
              );
            const newTxId = Number(txInfo.lastInsertRowid);
            db.prepare(
              `INSERT INTO bank_statement_lines (
                batch_id, profile_type, account_id, date, amount, type, description, fitid, dedup_hash,
                status, matched_transaction_id, suggestion_score
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'matched', ?, 1)`,
            ).run(
              batchId,
              profileType,
              accountId,
              line.date,
              line.amount,
              line.type,
              line.description,
              line.fitid,
              line.dedup_hash,
              newTxId,
            );
            imported++;
            autoReconciled++;
            continue;
          }

          // Compute best suggestion
          let bestId: number | null = null;
          let bestScore = 0;
          for (const tx of candidateTxs) {
            const sc = computeMatchScore(line, tx);
            if (sc > bestScore) {
              bestScore = sc;
              bestId = tx.id;
            }
          }

          const lineStatus = bestScore >= 0.55 ? 'suggested' : 'unmatched';
          db.prepare(
            `INSERT INTO bank_statement_lines (
              batch_id, profile_type, account_id, date, amount, type, description, fitid, dedup_hash,
              status, suggested_transaction_id, suggestion_score
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          ).run(
            batchId,
            profileType,
            accountId,
            line.date,
            line.amount,
            line.type,
            line.description,
            line.fitid,
            line.dedup_hash,
            lineStatus,
            bestId,
            bestScore,
          );
          imported++;
        }

        db.prepare('UPDATE bank_import_batches SET imported_lines = ?, skipped_lines = ? WHERE id = ?').run(
          imported,
          skipped,
          batchId,
        );
        return {batchId, total: parsedLines.length, imported, skipped, autoReconciled};
      })();

      logAudit(
        db,
        req.user!,
        'import_statement',
        'reconciliation',
        summary.batchId,
        `Extrato ${filename}: ${summary.imported} importadas, ${summary.skipped} duplicadas`,
        profileType,
      );
      res.status(201).json(summary);
    },
  );

  router.get('/reconciliation/lines', auth, requirePermission('reconciliation', 'view'), (req, res) => {
    const profileType = getProfileFromReq(req);
    const status = String(req.query.status || 'all');
    const accountId = req.query.account_id ? Number(req.query.account_id) : null;

    const clauses = ['l.profile_type = ?'];
    const params: unknown[] = [profileType];
    if (status !== 'all') {
      clauses.push('l.status = ?');
      params.push(status);
    }
    if (accountId) {
      clauses.push('l.account_id = ?');
      params.push(accountId);
    }

    const rows = db
      .prepare(
        `SELECT l.*,
                a.name as account_name,
                st.description as suggested_description, st.due_date as suggested_due_date, st.amount as suggested_amount,
                mt.description as matched_description, mt.due_date as matched_due_date, mt.amount as matched_amount
         FROM bank_statement_lines l
         LEFT JOIN accounts a ON a.id = l.account_id
         LEFT JOIN transactions st ON st.id = l.suggested_transaction_id
         LEFT JOIN transactions mt ON mt.id = l.matched_transaction_id
         WHERE ${clauses.join(' AND ')}
         ORDER BY l.date DESC, l.id DESC
         LIMIT 500`,
      )
      .all(...params);
    res.json(rows);
  });

  router.get('/reconciliation/batches', auth, requirePermission('reconciliation', 'view'), (req, res) => {
    const profileType = getProfileFromReq(req);
    const rows = db
      .prepare(
        `SELECT b.*, a.name as account_name
         FROM bank_import_batches b
         LEFT JOIN accounts a ON a.id = b.account_id
         WHERE b.profile_type = ?
         ORDER BY b.id DESC`,
      )
      .all(profileType);
    res.json(rows);
  });

  router.post('/reconciliation/confirm-batch', auth, requirePermission('reconciliation', 'edit'), (req: AuthenticatedRequest, res) => {
    const profileType = getProfileFromReq(req);
    const minScore = Number(req.body?.minScore ?? 0.8);
    const lines = db
      .prepare(
        "SELECT * FROM bank_statement_lines WHERE profile_type = ? AND status = 'suggested' AND suggestion_score >= ? AND suggested_transaction_id IS NOT NULL",
      )
      .all(profileType, minScore) as Array<{
      id: number;
      date: string;
      account_id: number;
      amount: number;
      suggested_transaction_id: number;
    }>;

    let confirmed = 0;
    db.transaction(() => {
      for (const l of lines) {
        assertAccountingUnlocked(db, profileType, l.date);
        db.prepare(
          "UPDATE transactions SET status = 'paid', paid_amount = ?, paid_date = ?, account_id = ?, reconciled = 1 WHERE id = ?",
        ).run(l.amount, l.date, l.account_id, l.suggested_transaction_id);
        db.prepare(
          "UPDATE bank_statement_lines SET status = 'matched', matched_transaction_id = ? WHERE id = ?",
        ).run(l.suggested_transaction_id, l.id);
        confirmed++;
      }
    })();

    logAudit(db, req.user!, 'confirm_batch', 'reconciliation', null, `${confirmed} sugestões confirmadas em lote`, profileType);
    res.json({confirmed});
  });

  router.post('/reconciliation/lines/:id/confirm', auth, requirePermission('reconciliation', 'edit'), (req: AuthenticatedRequest, res) => {
    const profileType = getProfileFromReq(req);
    const id = Number(req.params.id);
    const line = db
      .prepare('SELECT * FROM bank_statement_lines WHERE id = ? AND profile_type = ?')
      .get(id, profileType) as
      | {id: number; date: string; amount: number; account_id: number; suggested_transaction_id: number | null}
      | undefined;
    if (!line) {
      res.status(404).json({error: 'Linha do extrato não encontrada.'});
      return;
    }
    const txId = Number(req.body?.transaction_id || line.suggested_transaction_id);
    if (!txId) {
      res.status(400).json({error: 'Informe o lançamento para conciliar.'});
      return;
    }
    assertAccountingUnlocked(db, profileType, line.date);

    db.transaction(() => {
      db.prepare(
        "UPDATE transactions SET status = 'paid', paid_amount = ?, paid_date = ?, account_id = ?, reconciled = 1 WHERE id = ? AND profile_type = ?",
      ).run(line.amount, line.date, line.account_id, txId, profileType);
      db.prepare(
        "UPDATE bank_statement_lines SET status = 'matched', matched_transaction_id = ? WHERE id = ?",
      ).run(txId, id);
    })();
    logAudit(db, req.user!, 'confirm', 'reconciliation_line', id, `Linha #${id} conciliada com lançamento #${txId}`, profileType);
    res.json({ok: true});
  });

  router.post('/reconciliation/lines/:id/create', auth, requirePermission('reconciliation', 'edit'), (req: AuthenticatedRequest, res) => {
    const profileType = getProfileFromReq(req);
    const id = Number(req.params.id);
    const line = db
      .prepare('SELECT * FROM bank_statement_lines WHERE id = ? AND profile_type = ?')
      .get(id, profileType) as
      | {id: number; date: string; amount: number; type: string; description: string; account_id: number}
      | undefined;
    if (!line) {
      res.status(404).json({error: 'Linha do extrato não encontrada.'});
      return;
    }
    assertAccountingUnlocked(db, profileType, line.date);
    const {category_id, cost_center_id, contact_id, description} = req.body || {};

    const txId = db.transaction(() => {
      const info = db
        .prepare(
          `INSERT INTO transactions (
            profile_type, type, description, amount, paid_amount, competence_date, due_date, paid_date,
            status, account_id, category_id, cost_center_id, contact_id, reconciled
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'paid', ?, ?, ?, ?, 1)`,
        )
        .run(
          profileType,
          line.type,
          String(description || line.description),
          line.amount,
          line.amount,
          line.date,
          line.date,
          line.date,
          line.account_id,
          category_id ? Number(category_id) : null,
          cost_center_id ? Number(cost_center_id) : null,
          contact_id ? Number(contact_id) : null,
        );
      const newTxId = Number(info.lastInsertRowid);
      db.prepare(
        "UPDATE bank_statement_lines SET status = 'matched', matched_transaction_id = ? WHERE id = ?",
      ).run(newTxId, id);
      return newTxId;
    })();

    logAudit(db, req.user!, 'create_reconcile', 'reconciliation_line', id, `Lançamento #${txId} criado e conciliado`, profileType);
    res.status(201).json({transaction_id: txId});
  });

  router.post('/reconciliation/lines/:id/ignore', auth, requirePermission('reconciliation', 'edit'), (req: AuthenticatedRequest, res) => {
    const profileType = getProfileFromReq(req);
    const id = Number(req.params.id);
    db.prepare("UPDATE bank_statement_lines SET status = 'ignored' WHERE id = ? AND profile_type = ?").run(id, profileType);
    logAudit(db, req.user!, 'ignore', 'reconciliation_line', id, `Linha #${id} ignorada`, profileType);
    res.json({ok: true});
  });

  router.post('/reconciliation/lines/:id/undo', auth, requirePermission('reconciliation', 'edit'), (req: AuthenticatedRequest, res) => {
    const profileType = getProfileFromReq(req);
    const id = Number(req.params.id);
    const line = db
      .prepare('SELECT * FROM bank_statement_lines WHERE id = ? AND profile_type = ?')
      .get(id, profileType) as
      | {id: number; matched_transaction_id: number | null; suggested_transaction_id: number | null; suggestion_score: number}
      | undefined;
    if (!line) {
      res.status(404).json({error: 'Linha não encontrada.'});
      return;
    }
    db.transaction(() => {
      if (line.matched_transaction_id) {
        db.prepare('UPDATE transactions SET reconciled = 0 WHERE id = ?').run(line.matched_transaction_id);
      }
      const nextStatus = line.suggested_transaction_id && line.suggestion_score >= 0.55 ? 'suggested' : 'unmatched';
      db.prepare('UPDATE bank_statement_lines SET status = ?, matched_transaction_id = NULL WHERE id = ?').run(
        nextStatus,
        id,
      );
    })();
    logAudit(db, req.user!, 'undo', 'reconciliation_line', id, `Conciliação da linha #${id} desfeita`, profileType);
    res.json({ok: true});
  });

  router.delete('/reconciliation/batches/:id', auth, requirePermission('reconciliation', 'edit'), (req: AuthenticatedRequest, res) => {
    const profileType = getProfileFromReq(req);
    const id = Number(req.params.id);
    db.prepare('DELETE FROM bank_import_batches WHERE id = ? AND profile_type = ?').run(id, profileType);
    logAudit(db, req.user!, 'delete', 'bank_import_batch', id, `Lote de extrato #${id} excluído`, profileType);
    res.json({ok: true});
  });

  return router;
}
