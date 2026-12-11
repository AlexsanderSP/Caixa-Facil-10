import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import express, {type Router} from 'express';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import * as XLSX from 'xlsx';
import {
  assertAccountingUnlocked,
  authenticateMiddleware,
  getProfileFromReq,
  requirePermission,
  type AuthenticatedRequest,
} from '../auth.ts';
import {logAudit, type AppPaths} from '../db.ts';
import {getAiStatus, runHybridAi} from '../services/aiProvider.ts';
import {extractTextFromPdfBuffer} from '../services/pdfText.ts';
import {generatePixQrDataUrl} from '../services/pix.ts';
import {parseFiscalXml} from '../services/xmlParser.ts';

function addMonths(dateStr: string, months: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1 + months, d);
  // clamp end of month
  const expectedMonth = (m - 1 + months) % 12;
  const normalizedExpected = expectedMonth < 0 ? expectedMonth + 12 : expectedMonth;
  if (dt.getMonth() !== normalizedExpected) {
    dt.setDate(0);
  }
  return dt.toISOString().slice(0, 10);
}

function addDays(dateStr: string, days: number): string {
  const dt = new Date(`${dateStr}T12:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

export function computeAccountBalance(db: Database.Database, accountId: number): number {
  const acc = db.prepare('SELECT initial_balance, type FROM accounts WHERE id = ?').get(accountId) as
    | {initial_balance: number; type: string}
    | undefined;
  if (!acc) return 0;

  const inflows = (
    db
      .prepare(
        "SELECT COALESCE(SUM(CASE WHEN paid_amount > 0 THEN paid_amount ELSE amount END), 0) as s FROM transactions WHERE account_id = ? AND type = 'income' AND status = 'paid'",
      )
      .get(accountId) as {s: number}
  ).s;
  const outflows = (
    db
      .prepare(
        "SELECT COALESCE(SUM(CASE WHEN paid_amount > 0 THEN paid_amount ELSE amount END), 0) as s FROM transactions WHERE account_id = ? AND type = 'expense' AND status = 'paid'",
      )
      .get(accountId) as {s: number}
  ).s;
  const txIn = (
    db.prepare('SELECT COALESCE(SUM(amount), 0) as s FROM transfers WHERE to_account_id = ?').get(accountId) as {
      s: number;
    }
  ).s;
  const txOut = (
    db.prepare('SELECT COALESCE(SUM(amount), 0) as s FROM transfers WHERE from_account_id = ?').get(accountId) as {
      s: number;
    }
  ).s;

  return Number((acc.initial_balance + inflows - outflows + txIn - txOut).toFixed(2));
}

export function createFinanceRouter(db: Database.Database, paths: AppPaths): Router {
  const router = express.Router();
  const auth = authenticateMiddleware(db);

  const memUpload = multer({
    storage: multer.memoryStorage(),
    limits: {fileSize: 15 * 1024 * 1024},
  });

  // ---------------- ACCOUNTS & CREDIT CARDS ----------------
  router.get('/accounts', auth, requirePermission('accounts', 'view'), (req, res) => {
    const profileType = getProfileFromReq(req);
    const rows = db
      .prepare('SELECT * FROM accounts WHERE profile_type = ? ORDER BY id ASC')
      .all(profileType) as Array<Record<string, unknown> & {id: number; type: string; credit_limit: number}>;

    const enriched = rows.map((a) => {
      const current_balance = computeAccountBalance(db, a.id);
      let open_invoice = 0;
      if (a.type === 'credit_card') {
        open_invoice = (
          db
            .prepare(
              "SELECT COALESCE(SUM(amount), 0) as s FROM transactions WHERE account_id = ? AND type = 'expense' AND status IN ('pending','overdue','partial')",
            )
            .get(a.id) as {s: number}
        ).s;
      }
      return {...a, current_balance, open_invoice};
    });
    res.json(enriched);
  });

  router.post('/accounts', auth, requirePermission('accounts', 'edit'), (req: AuthenticatedRequest, res) => {
    const profileType = getProfileFromReq(req);
    const {
      name,
      type,
      institution,
      initial_balance,
      pix_key,
      accounting_code,
      credit_limit,
      closing_day,
      due_day,
      is_active,
    } = req.body || {};
    if (!name || !['checking', 'savings', 'cash', 'credit_card'].includes(type)) {
      res.status(400).json({error: 'Nome e tipo válido de conta são obrigatórios.'});
      return;
    }
    const info = db
      .prepare(
        `INSERT INTO accounts (profile_type, name, type, institution, initial_balance, pix_key, accounting_code, credit_limit, closing_day, due_day, is_active)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        profileType,
        String(name).trim(),
        type,
        String(institution || ''),
        Number(initial_balance || 0),
        String(pix_key || ''),
        String(accounting_code || ''),
        Number(credit_limit || 0),
        closing_day ? Number(closing_day) : null,
        due_day ? Number(due_day) : null,
        is_active === 0 ? 0 : 1,
      );
    logAudit(db, req.user!, 'create', 'account', Number(info.lastInsertRowid), `Conta ${name} criada`, profileType);
    res.status(201).json({id: Number(info.lastInsertRowid)});
  });

  router.put('/accounts/:id', auth, requirePermission('accounts', 'edit'), (req: AuthenticatedRequest, res) => {
    const profileType = getProfileFromReq(req);
    const id = Number(req.params.id);
    const {
      name,
      type,
      institution,
      initial_balance,
      pix_key,
      accounting_code,
      credit_limit,
      closing_day,
      due_day,
      is_active,
    } = req.body || {};
    const existing = db
      .prepare('SELECT id FROM accounts WHERE id = ? AND profile_type = ?')
      .get(id, profileType);
    if (!existing) {
      res.status(404).json({error: 'Conta não encontrada.'});
      return;
    }
    db.prepare(
      `UPDATE accounts
       SET name = COALESCE(?, name),
           type = COALESCE(?, type),
           institution = COALESCE(?, institution),
           initial_balance = COALESCE(?, initial_balance),
           pix_key = COALESCE(?, pix_key),
           accounting_code = COALESCE(?, accounting_code),
           credit_limit = COALESCE(?, credit_limit),
           closing_day = ?,
           due_day = ?,
           is_active = COALESCE(?, is_active)
       WHERE id = ? AND profile_type = ?`,
    ).run(
      name ?? null,
      type ?? null,
      institution ?? null,
      initial_balance !== undefined ? Number(initial_balance) : null,
      pix_key ?? null,
      accounting_code ?? null,
      credit_limit !== undefined ? Number(credit_limit) : null,
      closing_day ? Number(closing_day) : null,
      due_day ? Number(due_day) : null,
      is_active !== undefined ? (is_active ? 1 : 0) : null,
      id,
      profileType,
    );
    logAudit(db, req.user!, 'update', 'account', id, `Conta #${id} atualizada`, profileType);
    res.json({ok: true});
  });

  router.delete('/accounts/:id', auth, requirePermission('accounts', 'edit'), (req: AuthenticatedRequest, res) => {
    const profileType = getProfileFromReq(req);
    const id = Number(req.params.id);
    const txCount = (
      db.prepare('SELECT COUNT(*) as c FROM transactions WHERE account_id = ?').get(id) as {c: number}
    ).c;
    if (txCount > 0) {
      res.status(400).json({error: 'Conta possui lançamentos vinculados. Inative-a em vez de excluir.'});
      return;
    }
    db.prepare('DELETE FROM accounts WHERE id = ? AND profile_type = ?').run(id, profileType);
    logAudit(db, req.user!, 'delete', 'account', id, `Conta #${id} excluída`, profileType);
    res.json({ok: true});
  });

  router.get('/accounts/:id/invoice', auth, requirePermission('accounts', 'view'), (req, res) => {
    const profileType = getProfileFromReq(req);
    const id = Number(req.params.id);
    const card = db
      .prepare('SELECT * FROM accounts WHERE id = ? AND profile_type = ?')
      .get(id, profileType) as {closing_day?: number; due_day?: number; name: string} | undefined;
    if (!card) {
      res.status(404).json({error: 'Cartão não encontrado.'});
      return;
    }
    const items = db
      .prepare(
        `SELECT t.*, c.name as category_name
         FROM transactions t
         LEFT JOIN categories c ON c.id = t.category_id
         WHERE t.account_id = ? AND t.profile_type = ? AND t.type = 'expense' AND t.status != 'cancelled'
         ORDER BY t.due_date ASC`,
      )
      .all(id, profileType) as Array<{status: string; amount: number; due_date: string}>;

    const closingDay = card.closing_day || 25;
    const today = new Date();
    const openTotal = items
      .filter((i) => i.status !== 'paid')
      .reduce((s, i) => s + Number(i.amount), 0);
    const closedTotal = items
      .filter((i) => i.status !== 'paid' && Number(i.due_date.slice(8, 10)) <= closingDay && i.due_date <= today.toISOString().slice(0, 10))
      .reduce((s, i) => s + Number(i.amount), 0);

    res.json({card, items, openTotal, closedTotal});
  });

  router.post('/accounts/:id/pay-invoice', auth, requirePermission('accounts', 'edit'), (req: AuthenticatedRequest, res) => {
    const profileType = getProfileFromReq(req);
    const cardId = Number(req.params.id);
    const {transactionIds, payAccountId, paidDate} = req.body || {};
    if (!Array.isArray(transactionIds) || transactionIds.length === 0 || !payAccountId) {
      res.status(400).json({error: 'Selecione os itens da fatura e a conta pagadora.'});
      return;
    }
    const payDateStr = String(paidDate || new Date().toISOString().slice(0, 10));
    assertAccountingUnlocked(db, profileType, payDateStr);

    const card = db
      .prepare('SELECT id, name FROM accounts WHERE id = ? AND profile_type = ?')
      .get(cardId, profileType) as {id: number; name: string} | undefined;
    if (!card) {
      res.status(404).json({error: 'Cartão não encontrado.'});
      return;
    }

    const totalPaid = db.transaction(() => {
      let sum = 0;
      for (const txId of transactionIds) {
        const tx = db
          .prepare('SELECT id, amount, status FROM transactions WHERE id = ? AND account_id = ? AND profile_type = ?')
          .get(Number(txId), cardId, profileType) as {id: number; amount: number; status: string} | undefined;
        if (tx && tx.status !== 'paid') {
          sum += Number(tx.amount);
          db.prepare(
            "UPDATE transactions SET status = 'paid', paid_amount = amount, paid_date = ?, payment_method = 'Cartão de Crédito' WHERE id = ?",
          ).run(payDateStr, tx.id);
        }
      }
      if (sum > 0) {
        db.prepare(
          `INSERT INTO transfers (profile_type, from_account_id, to_account_id, amount, date, description)
           VALUES (?, ?, ?, ?, ?, ?)`,
        ).run(profileType, Number(payAccountId), cardId, sum, payDateStr, `Pagamento fatura ${card.name}`);
      }
      return sum;
    })();

    logAudit(
      db,
      req.user!,
      'pay_invoice',
      'account',
      cardId,
      `Fatura ${card.name} quitada (R$ ${totalPaid.toFixed(2)})`,
      profileType,
    );
    res.json({ok: true, totalPaid});
  });

  // ---------------- TRANSFERS ----------------
  router.get('/transfers', auth, requirePermission('transfers', 'view'), (req, res) => {
    const profileType = getProfileFromReq(req);
    const rows = db
      .prepare(
        `SELECT tr.*, a1.name as from_account_name, a2.name as to_account_name
         FROM transfers tr
         JOIN accounts a1 ON a1.id = tr.from_account_id
         JOIN accounts a2 ON a2.id = tr.to_account_id
         WHERE tr.profile_type = ?
         ORDER BY tr.date DESC, tr.id DESC`,
      )
      .all(profileType);
    res.json(rows);
  });

  router.post('/transfers', auth, requirePermission('transfers', 'edit'), (req: AuthenticatedRequest, res) => {
    const profileType = getProfileFromReq(req);
    const {from_account_id, to_account_id, amount, date, description} = req.body || {};
    const amt = Number(amount);
    if (!from_account_id || !to_account_id || Number(from_account_id) === Number(to_account_id) || !(amt > 0)) {
      res.status(400).json({error: 'Contas de origem/destino distintas e valor positivo são obrigatórios.'});
      return;
    }
    const dt = String(date || new Date().toISOString().slice(0, 10));
    assertAccountingUnlocked(db, profileType, dt);

    const info = db
      .prepare(
        'INSERT INTO transfers (profile_type, from_account_id, to_account_id, amount, date, description) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(profileType, Number(from_account_id), Number(to_account_id), amt, dt, String(description || 'Transferência interna'));
    logAudit(db, req.user!, 'create', 'transfer', Number(info.lastInsertRowid), `Transferência de R$ ${amt.toFixed(2)}`, profileType);
    res.status(201).json({id: Number(info.lastInsertRowid)});
  });

  router.delete('/transfers/:id', auth, requirePermission('transfers', 'edit'), (req: AuthenticatedRequest, res) => {
    const profileType = getProfileFromReq(req);
    const id = Number(req.params.id);
    const existing = db
      .prepare('SELECT date FROM transfers WHERE id = ? AND profile_type = ?')
      .get(id, profileType) as {date: string} | undefined;
    if (!existing) {
      res.status(404).json({error: 'Transferência não encontrada.'});
      return;
    }
    assertAccountingUnlocked(db, profileType, existing.date);
    db.prepare('DELETE FROM transfers WHERE id = ? AND profile_type = ?').run(id, profileType);
    logAudit(db, req.user!, 'delete', 'transfer', id, `Transferência #${id} excluída`, profileType);
    res.json({ok: true});
  });

  // ---------------- CATEGORIES (CHART OF ACCOUNTS) ----------------
  router.get('/categories', auth, requirePermission('categories', 'view'), (req, res) => {
    const profileType = getProfileFromReq(req);
    const rows = db
      .prepare('SELECT * FROM categories WHERE profile_type = ? ORDER BY code ASC, name ASC')
      .all(profileType);
    res.json(rows);
  });

  router.post('/categories', auth, requirePermission('categories', 'edit'), (req: AuthenticatedRequest, res) => {
    const profileType = getProfileFromReq(req);
    const {code, name, type, dre_group, keywords, accounting_code, is_active} = req.body || {};
    if (!code || !name || !['income', 'expense'].includes(type)) {
      res.status(400).json({error: 'Código, nome e tipo (income/expense) são obrigatórios.'});
      return;
    }
    const info = db
      .prepare(
        `INSERT INTO categories (profile_type, code, name, type, dre_group, keywords, accounting_code, is_active)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        profileType,
        String(code).trim(),
        String(name).trim(),
        type,
        String(dre_group || (type === 'income' ? 'receita_bruta' : 'despesas_operacionais')),
        String(keywords || ''),
        String(accounting_code || ''),
        is_active === 0 ? 0 : 1,
      );
    logAudit(db, req.user!, 'create', 'category', Number(info.lastInsertRowid), `Categoria ${code} - ${name}`, profileType);
    res.status(201).json({id: Number(info.lastInsertRowid)});
  });

  router.put('/categories/:id', auth, requirePermission('categories', 'edit'), (req: AuthenticatedRequest, res) => {
    const profileType = getProfileFromReq(req);
    const id = Number(req.params.id);
    const {code, name, type, dre_group, keywords, accounting_code, is_active} = req.body || {};
    db.prepare(
      `UPDATE categories
       SET code = COALESCE(?, code),
           name = COALESCE(?, name),
           type = COALESCE(?, type),
           dre_group = COALESCE(?, dre_group),
           keywords = COALESCE(?, keywords),
           accounting_code = COALESCE(?, accounting_code),
           is_active = COALESCE(?, is_active)
       WHERE id = ? AND profile_type = ?`,
    ).run(
      code ?? null,
      name ?? null,
      type ?? null,
      dre_group ?? null,
      keywords ?? null,
      accounting_code ?? null,
      is_active !== undefined ? (is_active ? 1 : 0) : null,
      id,
      profileType,
    );
    logAudit(db, req.user!, 'update', 'category', id, `Categoria #${id} atualizada`, profileType);
    res.json({ok: true});
  });

  router.delete('/categories/:id', auth, requirePermission('categories', 'edit'), (req: AuthenticatedRequest, res) => {
    const profileType = getProfileFromReq(req);
    const id = Number(req.params.id);
    db.prepare('DELETE FROM categories WHERE id = ? AND profile_type = ?').run(id, profileType);
    logAudit(db, req.user!, 'delete', 'category', id, `Categoria #${id} excluída`, profileType);
    res.json({ok: true});
  });

  router.get('/categories/template', auth, (_req, res) => {
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet([
      {
        code: '1.01',
        name: 'Venda de Produtos',
        type: 'income',
        dre_group: 'receita_bruta',
        keywords: 'venda,cliente,pdv',
        accounting_code: '3.1.1.01',
      },
      {
        code: '4.01',
        name: 'Despesas com Aluguel',
        type: 'expense',
        dre_group: 'despesas_operacionais',
        keywords: 'aluguel,imobiliaria',
        accounting_code: '4.3.1.01',
      },
    ]);
    XLSX.utils.book_append_sheet(wb, ws, 'PlanoDeContas');
    const buf = XLSX.write(wb, {type: 'buffer', bookType: 'xlsx'});
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="modelo_plano_contas.xlsx"');
    res.send(buf);
  });

  router.get('/categories/export', auth, requirePermission('categories', 'view'), (req, res) => {
    const profileType = getProfileFromReq(req);
    const format = String(req.query.format || 'xlsx');
    const rows = db
      .prepare('SELECT code, name, type, dre_group, keywords, accounting_code FROM categories WHERE profile_type = ? ORDER BY code ASC')
      .all(profileType);
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(rows);
    XLSX.utils.book_append_sheet(wb, ws, 'PlanoDeContas');
    if (format === 'csv') {
      const csv = XLSX.utils.sheet_to_csv(ws);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="plano_contas_${profileType}.csv"`);
      res.send(csv);
      return;
    }
    const buf = XLSX.write(wb, {type: 'buffer', bookType: 'xlsx'});
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="plano_contas_${profileType}.xlsx"`);
    res.send(buf);
  });

  router.post(
    '/categories/import',
    auth,
    requirePermission('categories', 'edit'),
    memUpload.single('file'),
    (req: AuthenticatedRequest, res) => {
      const profileType = getProfileFromReq(req);
      const conflictMode = String(req.body?.conflictMode || 'skip'); // skip | overwrite
      if (!req.file) {
        res.status(400).json({error: 'Arquivo não enviado.'});
        return;
      }
      const wb = XLSX.read(req.file.buffer, {type: 'buffer'});
      const sheet = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet);

      let inserted = 0;
      let updated = 0;
      let skipped = 0;

      db.transaction(() => {
        for (const r of rows) {
          const code = String(r.code || r.codigo || '').trim();
          const name = String(r.name || r.nome || '').trim();
          const type = String(r.type || r.tipo || 'expense').trim() === 'income' ? 'income' : 'expense';
          if (!code || !name) continue;
          const dreGroup = String(r.dre_group || r.grupo_dre || (type === 'income' ? 'receita_bruta' : 'despesas_operacionais'));
          const keywords = String(r.keywords || r.palavras_chave || '');
          const accCode = String(r.accounting_code || r.codigo_contabil || '');

          const existing = db
            .prepare('SELECT id FROM categories WHERE profile_type = ? AND code = ?')
            .get(profileType, code) as {id: number} | undefined;
          if (existing) {
            if (conflictMode === 'overwrite') {
              db.prepare(
                'UPDATE categories SET name = ?, type = ?, dre_group = ?, keywords = ?, accounting_code = ? WHERE id = ?',
              ).run(name, type, dreGroup, keywords, accCode, existing.id);
              updated++;
            } else {
              skipped++;
            }
          } else {
            db.prepare(
              'INSERT INTO categories (profile_type, code, name, type, dre_group, keywords, accounting_code) VALUES (?, ?, ?, ?, ?, ?, ?)',
            ).run(profileType, code, name, type, dreGroup, keywords, accCode);
            inserted++;
          }
        }
      })();

      logAudit(db, req.user!, 'import', 'categories', null, `Plano de Contas importado: +${inserted}, ~${updated}`, profileType);
      res.json({inserted, updated, skipped});
    },
  );

  // ---------------- COST CENTERS ----------------
  router.get('/cost-centers', auth, requirePermission('cost_centers', 'view'), (req, res) => {
    const profileType = getProfileFromReq(req);
    const rows = db
      .prepare('SELECT * FROM cost_centers WHERE profile_type = ? ORDER BY code ASC, name ASC')
      .all(profileType);
    res.json(rows);
  });

  router.post('/cost-centers', auth, requirePermission('cost_centers', 'edit'), (req: AuthenticatedRequest, res) => {
    const profileType = getProfileFromReq(req);
    const {code, name, is_active} = req.body || {};
    if (!code || !name) {
      res.status(400).json({error: 'Código e nome são obrigatórios.'});
      return;
    }
    const info = db
      .prepare('INSERT INTO cost_centers (profile_type, code, name, is_active) VALUES (?, ?, ?, ?)')
      .run(profileType, String(code).trim(), String(name).trim(), is_active === 0 ? 0 : 1);
    logAudit(db, req.user!, 'create', 'cost_center', Number(info.lastInsertRowid), `Centro de Custo ${code} - ${name}`, profileType);
    res.status(201).json({id: Number(info.lastInsertRowid)});
  });

  router.put('/cost-centers/:id', auth, requirePermission('cost_centers', 'edit'), (req: AuthenticatedRequest, res) => {
    const profileType = getProfileFromReq(req);
    const id = Number(req.params.id);
    const {code, name, is_active} = req.body || {};
    db.prepare(
      `UPDATE cost_centers
       SET code = COALESCE(?, code),
           name = COALESCE(?, name),
           is_active = COALESCE(?, is_active)
       WHERE id = ? AND profile_type = ?`,
    ).run(code ?? null, name ?? null, is_active !== undefined ? (is_active ? 1 : 0) : null, id, profileType);
    logAudit(db, req.user!, 'update', 'cost_center', id, `Centro de Custo #${id} atualizado`, profileType);
    res.json({ok: true});
  });

  router.delete('/cost-centers/:id', auth, requirePermission('cost_centers', 'edit'), (req: AuthenticatedRequest, res) => {
    const profileType = getProfileFromReq(req);
    const id = Number(req.params.id);
    db.prepare('DELETE FROM cost_centers WHERE id = ? AND profile_type = ?').run(id, profileType);
    logAudit(db, req.user!, 'delete', 'cost_center', id, `Centro de Custo #${id} excluído`, profileType);
    res.json({ok: true});
  });

  // ---------------- CONTACTS (CLIENTS & SUPPLIERS) ----------------
  router.get('/contacts', auth, requirePermission('contacts', 'view'), (req, res) => {
    const profileType = getProfileFromReq(req);
    const today = new Date().toISOString().slice(0, 10);
    const rows = db
      .prepare(
        `SELECT c.*,
                (SELECT COALESCE(SUM(t.amount - t.paid_amount), 0)
                 FROM transactions t
                 WHERE t.contact_id = c.id AND t.type = 'income' AND t.status IN ('pending','overdue','partial')) as open_receivables,
                (SELECT COUNT(*)
                 FROM transactions t
                 WHERE t.contact_id = c.id AND t.type = 'income' AND t.status IN ('pending','overdue','partial') AND t.due_date < ?) as overdue_count
         FROM contacts c
         WHERE c.profile_type = ?
         ORDER BY c.name ASC`,
      )
      .all(today, profileType);
    res.json(rows);
  });

  router.post('/contacts', auth, requirePermission('contacts', 'edit'), (req: AuthenticatedRequest, res) => {
    const profileType = getProfileFromReq(req);
    const {
      type,
      name,
      document,
      phone,
      email,
      pix_key,
      default_category_id,
      credit_limit,
      store_credit_balance,
      address,
      notes,
    } = req.body || {};
    if (!name) {
      res.status(400).json({error: 'Nome do contato é obrigatório.'});
      return;
    }
    const info = db
      .prepare(
        `INSERT INTO contacts (profile_type, type, name, document, phone, email, pix_key, default_category_id, credit_limit, store_credit_balance, address, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        profileType,
        ['client', 'supplier', 'both'].includes(type) ? type : 'client',
        String(name).trim(),
        String(document || ''),
        String(phone || ''),
        String(email || ''),
        String(pix_key || ''),
        default_category_id ? Number(default_category_id) : null,
        Number(credit_limit || 0),
        Number(store_credit_balance || 0),
        String(address || ''),
        String(notes || ''),
      );
    logAudit(db, req.user!, 'create', 'contact', Number(info.lastInsertRowid), `Contato ${name} cadastrado`, profileType);
    res.status(201).json({id: Number(info.lastInsertRowid)});
  });

  router.put('/contacts/:id', auth, requirePermission('contacts', 'edit'), (req: AuthenticatedRequest, res) => {
    const profileType = getProfileFromReq(req);
    const id = Number(req.params.id);
    const {
      type,
      name,
      document,
      phone,
      email,
      pix_key,
      default_category_id,
      credit_limit,
      store_credit_balance,
      address,
      notes,
      is_active,
    } = req.body || {};
    db.prepare(
      `UPDATE contacts
       SET type = COALESCE(?, type),
           name = COALESCE(?, name),
           document = COALESCE(?, document),
           phone = COALESCE(?, phone),
           email = COALESCE(?, email),
           pix_key = COALESCE(?, pix_key),
           default_category_id = ?,
           credit_limit = COALESCE(?, credit_limit),
           store_credit_balance = COALESCE(?, store_credit_balance),
           address = COALESCE(?, address),
           notes = COALESCE(?, notes),
           is_active = COALESCE(?, is_active)
       WHERE id = ? AND profile_type = ?`,
    ).run(
      type ?? null,
      name ?? null,
      document ?? null,
      phone ?? null,
      email ?? null,
      pix_key ?? null,
      default_category_id ? Number(default_category_id) : null,
      credit_limit !== undefined ? Number(credit_limit) : null,
      store_credit_balance !== undefined ? Number(store_credit_balance) : null,
      address ?? null,
      notes ?? null,
      is_active !== undefined ? (is_active ? 1 : 0) : null,
      id,
      profileType,
    );
    logAudit(db, req.user!, 'update', 'contact', id, `Contato #${id} atualizado`, profileType);
    res.json({ok: true});
  });

  router.delete('/contacts/:id', auth, requirePermission('contacts', 'edit'), (req: AuthenticatedRequest, res) => {
    const profileType = getProfileFromReq(req);
    const id = Number(req.params.id);
    db.prepare('DELETE FROM contacts WHERE id = ? AND profile_type = ?').run(id, profileType);
    logAudit(db, req.user!, 'delete', 'contact', id, `Contato #${id} excluído`, profileType);
    res.json({ok: true});
  });

  router.get('/contacts/:id/alerts', auth, (req, res) => {
    const profileType = getProfileFromReq(req);
    const id = Number(req.params.id);
    const today = new Date().toISOString().slice(0, 10);
    const contact = db
      .prepare('SELECT id, name, credit_limit, store_credit_balance FROM contacts WHERE id = ? AND profile_type = ?')
      .get(id, profileType) as
      | {id: number; name: string; credit_limit: number; store_credit_balance: number}
      | undefined;
    if (!contact) {
      res.status(404).json({error: 'Contato não encontrado.'});
      return;
    }
    const overdue = db
      .prepare(
        "SELECT COUNT(*) as cnt, COALESCE(SUM(amount - paid_amount), 0) as total FROM transactions WHERE contact_id = ? AND type = 'income' AND status IN ('pending','overdue','partial') AND due_date < ?",
      )
      .get(id, today) as {cnt: number; total: number};
    const open = (
      db
        .prepare(
          "SELECT COALESCE(SUM(amount - paid_amount), 0) as total FROM transactions WHERE contact_id = ? AND type = 'income' AND status IN ('pending','overdue','partial')",
        )
        .get(id) as {total: number}
    ).total;

    res.json({
      hasOverdue: overdue.cnt > 0,
      overdueCount: overdue.cnt,
      overdueTotal: overdue.total,
      openReceivables: open,
      creditLimit: contact.credit_limit,
      creditExceeded: contact.credit_limit > 0 && open > contact.credit_limit,
      storeCreditBalance: contact.store_credit_balance,
    });
  });

  // ---------------- TRANSACTIONS (AP / AR + INSTALLMENTS + SPLITS + SETTLE) ----------------
  router.get('/transactions', auth, requirePermission('transactions', 'view'), (req, res) => {
    const profileType = getProfileFromReq(req);
    const {type, status, account_id, category_id, cost_center_id, contact_id, q, from, to} = req.query;
    const today = new Date().toISOString().slice(0, 10);

    // Refresh overdue status cleanly on pending items past due
    db.prepare(
      "UPDATE transactions SET status = 'overdue' WHERE profile_type = ? AND status = 'pending' AND due_date < ?",
    ).run(profileType, today);

    const clauses = ['t.profile_type = ?'];
    const params: unknown[] = [profileType];
    if (type && type !== 'all') {
      clauses.push('t.type = ?');
      params.push(String(type));
    }
    if (status && status !== 'all') {
      clauses.push('t.status = ?');
      params.push(String(status));
    }
    if (account_id) {
      clauses.push('t.account_id = ?');
      params.push(Number(account_id));
    }
    if (category_id) {
      clauses.push('t.category_id = ?');
      params.push(Number(category_id));
    }
    if (cost_center_id) {
      clauses.push('t.cost_center_id = ?');
      params.push(Number(cost_center_id));
    }
    if (contact_id) {
      clauses.push('t.contact_id = ?');
      params.push(Number(contact_id));
    }
    if (from) {
      clauses.push('t.due_date >= ?');
      params.push(String(from));
    }
    if (to) {
      clauses.push('t.due_date <= ?');
      params.push(String(to));
    }
    if (q) {
      clauses.push('(t.description LIKE ? OR t.document_number LIKE ? OR ct.name LIKE ?)');
      const like = `%${String(q)}%`;
      params.push(like, like, like);
    }

    const rows = db
      .prepare(
        `SELECT t.*,
                a.name as account_name,
                c.name as category_name,
                cc.name as cost_center_name,
                ct.name as contact_name,
                ct.document as contact_document,
                ct.pix_key as contact_pix_key,
                (SELECT COUNT(*) FROM attachments att WHERE att.transaction_id = t.id) as attachment_count
         FROM transactions t
         LEFT JOIN accounts a ON a.id = t.account_id
         LEFT JOIN categories c ON c.id = t.category_id
         LEFT JOIN cost_centers cc ON cc.id = t.cost_center_id
         LEFT JOIN contacts ct ON ct.id = t.contact_id
         WHERE ${clauses.join(' AND ')}
         ORDER BY t.due_date DESC, t.id DESC
         LIMIT 500`,
      )
      .all(...params) as Array<Record<string, unknown> & {id: number}>;

    // Attach splits
    const splitStmt = db.prepare(
      `SELECT s.*, c.name as category_name, cc.name as cost_center_name
       FROM transaction_splits s
       LEFT JOIN categories c ON c.id = s.category_id
       LEFT JOIN cost_centers cc ON cc.id = s.cost_center_id
       WHERE s.transaction_id = ?`,
    );
    const withSplits = rows.map((r) => ({
      ...r,
      splits: splitStmt.all(r.id),
    }));

    res.json(withSplits);
  });

  router.post('/transactions', auth, requirePermission('transactions', 'edit'), (req: AuthenticatedRequest, res) => {
    const profileType = getProfileFromReq(req);
    const {
      type,
      description,
      amount,
      competence_date,
      due_date,
      paid_date,
      status,
      account_id,
      category_id,
      cost_center_id,
      contact_id,
      document_number,
      payment_method,
      notes,
      installments,
      splits,
    } = req.body || {};

    const totalAmt = Number(amount);
    if (!['income', 'expense'].includes(type) || !description || !(totalAmt > 0)) {
      res.status(400).json({error: 'Tipo, descrição e valor positivo são obrigatórios.'});
      return;
    }

    const instCount = Math.min(24, Math.max(1, Number(installments || 1)));
    const baseDue = String(due_date || new Date().toISOString().slice(0, 10));
    const compDate = String(competence_date || baseDue);

    // Check accounting lock for every installment date
    for (let i = 0; i < instCount; i++) {
      assertAccountingUnlocked(db, profileType, i === 0 ? compDate : addMonths(baseDue, i));
    }

    // Validate splits if provided (must sum to 100%)
    const splitList = Array.isArray(splits) ? splits : [];
    if (splitList.length > 0) {
      const sumPct = splitList.reduce((s: number, x: {percentage?: number}) => s + Number(x.percentage || 0), 0);
      if (Math.abs(sumPct - 100) > 0.01) {
        res.status(400).json({error: 'O rateio por Centro de Custo / Categoria deve somar exatamente 100%.'});
        return;
      }
    }

    const groupId = instCount > 1 ? crypto.randomUUID() : null;
    const perInst = Number((totalAmt / instCount).toFixed(2));
    const remainder = Number((totalAmt - perInst * instCount).toFixed(2));

    const createdIds = db.transaction(() => {
      const ids: number[] = [];
      for (let i = 0; i < instCount; i++) {
        const instAmt = i === instCount - 1 ? Number((perInst + remainder).toFixed(2)) : perInst;
        const instDue = addMonths(baseDue, i);
        const instComp = instCount > 1 ? instDue : compDate;
        const instDesc = instCount > 1 ? `${String(description).trim()} (${i + 1}/${instCount})` : String(description).trim();
        const instStatus = i === 0 && status === 'paid' ? 'paid' : 'pending';
        const instPaidDate = instStatus === 'paid' ? String(paid_date || instDue) : null;
        const instPaidAmt = instStatus === 'paid' ? instAmt : 0;

        const info = db
          .prepare(
            `INSERT INTO transactions (
              profile_type, type, description, amount, paid_amount, competence_date, due_date, paid_date,
              status, account_id, category_id, cost_center_id, contact_id, document_number, payment_method,
              notes, installment_group_id, installment_number, installment_total
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            profileType,
            type,
            instDesc,
            instAmt,
            instPaidAmt,
            instComp,
            instDue,
            instPaidDate,
            instStatus,
            account_id ? Number(account_id) : null,
            category_id ? Number(category_id) : null,
            cost_center_id ? Number(cost_center_id) : null,
            contact_id ? Number(contact_id) : null,
            String(document_number || ''),
            String(payment_method || ''),
            String(notes || ''),
            groupId,
            i + 1,
            instCount,
          );
        const newId = Number(info.lastInsertRowid);
        ids.push(newId);

        for (const sp of splitList) {
          const pct = Number(sp.percentage);
          const spAmt = Number(((instAmt * pct) / 100).toFixed(2));
          db.prepare(
            'INSERT INTO transaction_splits (transaction_id, category_id, cost_center_id, percentage, amount) VALUES (?, ?, ?, ?, ?)',
          ).run(
            newId,
            sp.category_id ? Number(sp.category_id) : null,
            sp.cost_center_id ? Number(sp.cost_center_id) : null,
            pct,
            spAmt,
          );
        }
      }
      return ids;
    })();

    logAudit(
      db,
      req.user!,
      'create',
      'transaction',
      createdIds[0],
      `Lançamento "${description}" (${instCount}x, R$ ${totalAmt.toFixed(2)})`,
      profileType,
    );
    res.status(201).json({ids: createdIds, id: createdIds[0]});
  });

  router.put('/transactions/:id', auth, requirePermission('transactions', 'edit'), (req: AuthenticatedRequest, res) => {
    const profileType = getProfileFromReq(req);
    const id = Number(req.params.id);
    const existing = db
      .prepare('SELECT * FROM transactions WHERE id = ? AND profile_type = ?')
      .get(id, profileType) as {competence_date: string; due_date: string} | undefined;
    if (!existing) {
      res.status(404).json({error: 'Lançamento não encontrado.'});
      return;
    }
    assertAccountingUnlocked(db, profileType, existing.competence_date);

    const {
      type,
      description,
      amount,
      competence_date,
      due_date,
      account_id,
      category_id,
      cost_center_id,
      contact_id,
      document_number,
      payment_method,
      notes,
      splits,
    } = req.body || {};

    if (competence_date) assertAccountingUnlocked(db, profileType, String(competence_date));

    const splitList = Array.isArray(splits) ? splits : null;
    if (splitList && splitList.length > 0) {
      const sumPct = splitList.reduce((s: number, x: {percentage?: number}) => s + Number(x.percentage || 0), 0);
      if (Math.abs(sumPct - 100) > 0.01) {
        res.status(400).json({error: 'O rateio deve somar exatamente 100%.'});
        return;
      }
    }

    db.transaction(() => {
      db.prepare(
        `UPDATE transactions
         SET type = COALESCE(?, type),
             description = COALESCE(?, description),
             amount = COALESCE(?, amount),
             competence_date = COALESCE(?, competence_date),
             due_date = COALESCE(?, due_date),
             account_id = ?,
             category_id = ?,
             cost_center_id = ?,
             contact_id = ?,
             document_number = COALESCE(?, document_number),
             payment_method = COALESCE(?, payment_method),
             notes = COALESCE(?, notes)
         WHERE id = ? AND profile_type = ?`,
      ).run(
        type ?? null,
        description ?? null,
        amount !== undefined ? Number(amount) : null,
        competence_date ?? null,
        due_date ?? null,
        account_id ? Number(account_id) : null,
        category_id ? Number(category_id) : null,
        cost_center_id ? Number(cost_center_id) : null,
        contact_id ? Number(contact_id) : null,
        document_number ?? null,
        payment_method ?? null,
        notes ?? null,
        id,
        profileType,
      );

      if (splitList !== null) {
        db.prepare('DELETE FROM transaction_splits WHERE transaction_id = ?').run(id);
        const updatedAmt = Number(
          (db.prepare('SELECT amount FROM transactions WHERE id = ?').get(id) as {amount: number}).amount,
        );
        for (const sp of splitList) {
          const pct = Number(sp.percentage);
          db.prepare(
            'INSERT INTO transaction_splits (transaction_id, category_id, cost_center_id, percentage, amount) VALUES (?, ?, ?, ?, ?)',
          ).run(
            id,
            sp.category_id ? Number(sp.category_id) : null,
            sp.cost_center_id ? Number(sp.cost_center_id) : null,
            pct,
            Number(((updatedAmt * pct) / 100).toFixed(2)),
          );
        }
      }
    })();

    logAudit(db, req.user!, 'update', 'transaction', id, `Lançamento #${id} editado`, profileType);
    res.json({ok: true});
  });

  // Settle (quick or partial with interest/fine/discount creating residual)
  router.post('/transactions/:id/settle', auth, requirePermission('transactions', 'edit'), (req: AuthenticatedRequest, res) => {
    const profileType = getProfileFromReq(req);
    const id = Number(req.params.id);
    const tx = db
      .prepare('SELECT * FROM transactions WHERE id = ? AND profile_type = ?')
      .get(id, profileType) as
      | {
          id: number;
          type: string;
          description: string;
          amount: number;
          paid_amount: number;
          competence_date: string;
          due_date: string;
          account_id: number | null;
          category_id: number | null;
          cost_center_id: number | null;
          contact_id: number | null;
          document_number: string;
        }
      | undefined;

    if (!tx) {
      res.status(404).json({error: 'Lançamento não encontrado.'});
      return;
    }

    const {
      paid_date,
      account_id,
      interest = 0,
      fine = 0,
      discount = 0,
      paid_amount,
      is_partial = false,
      residual_due_date,
      payment_method,
    } = req.body || {};

    const pDate = String(paid_date || new Date().toISOString().slice(0, 10));
    assertAccountingUnlocked(db, profileType, pDate);
    assertAccountingUnlocked(db, profileType, tx.competence_date);

    const intr = Math.max(0, Number(interest || 0));
    const fn = Math.max(0, Number(fine || 0));
    const disc = Math.max(0, Number(discount || 0));
    const expectedTotal = Math.max(0, Number((tx.amount + intr + fn - disc).toFixed(2)));
    const actualPaid = paid_amount !== undefined ? Number(paid_amount) : expectedTotal;

    if (!(actualPaid > 0)) {
      res.status(400).json({error: 'Valor pago deve ser maior que zero.'});
      return;
    }

    let residualId: number | null = null;
    db.transaction(() => {
      if (is_partial && actualPaid < tx.amount - 0.01) {
        const remaining = Number((tx.amount - actualPaid).toFixed(2));
        db.prepare(
          `UPDATE transactions
           SET amount = ?, paid_amount = ?, interest = ?, fine = ?, discount = ?,
               paid_date = ?, status = 'paid', account_id = COALESCE(?, account_id),
               payment_method = COALESCE(?, payment_method)
           WHERE id = ?`,
        ).run(
          actualPaid,
          actualPaid,
          intr,
          fn,
          disc,
          pDate,
          account_id ? Number(account_id) : null,
          payment_method ?? null,
          id,
        );

        const resInfo = db
          .prepare(
            `INSERT INTO transactions (
              profile_type, type, description, amount, competence_date, due_date, status,
              account_id, category_id, cost_center_id, contact_id, document_number, parent_transaction_id, notes
            ) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            profileType,
            tx.type,
            `${tx.description} (Saldo residual)`,
            remaining,
            tx.competence_date,
            String(residual_due_date || addDays(tx.due_date, 15)),
            account_id ? Number(account_id) : tx.account_id,
            tx.category_id,
            tx.cost_center_id,
            tx.contact_id,
            tx.document_number,
            id,
            `Saldo residual da baixa parcial do lançamento #${id}`,
          );
        residualId = Number(resInfo.lastInsertRowid);
      } else {
        db.prepare(
          `UPDATE transactions
           SET paid_amount = ?, interest = ?, fine = ?, discount = ?,
               paid_date = ?, status = 'paid', account_id = COALESCE(?, account_id),
               payment_method = COALESCE(?, payment_method)
           WHERE id = ?`,
        ).run(
          actualPaid,
          intr,
          fn,
          disc,
          pDate,
          account_id ? Number(account_id) : null,
          payment_method ?? null,
          id,
        );
      }
    })();

    logAudit(
      db,
      req.user!,
      is_partial ? 'partial_settle' : 'settle',
      'transaction',
      id,
      `Baixa ${is_partial ? 'parcial' : 'integral'} de R$ ${actualPaid.toFixed(2)}${residualId ? ` (residual #${residualId})` : ''}`,
      profileType,
    );
    res.json({ok: true, residualId});
  });

  // Batch actions (settle, reopen, apply_cost_center, delete)
  router.post('/transactions/batch', auth, requirePermission('transactions', 'edit'), (req: AuthenticatedRequest, res) => {
    const profileType = getProfileFromReq(req);
    const {ids, action, cost_center_id, account_id, paid_date} = req.body || {};
    if (!Array.isArray(ids) || ids.length === 0) {
      res.status(400).json({error: 'Nenhum lançamento selecionado.'});
      return;
    }

    const pDate = String(paid_date || new Date().toISOString().slice(0, 10));
    const txRows = db
      .prepare(
        `SELECT id, competence_date, amount FROM transactions WHERE profile_type = ? AND id IN (${ids.map(() => '?').join(',')})`,
      )
      .all(profileType, ...ids.map(Number)) as Array<{id: number; competence_date: string; amount: number}>;

    for (const r of txRows) {
      assertAccountingUnlocked(db, profileType, r.competence_date);
    }
    if (action === 'settle') assertAccountingUnlocked(db, profileType, pDate);

    db.transaction(() => {
      for (const r of txRows) {
        if (action === 'settle') {
          db.prepare(
            "UPDATE transactions SET status = 'paid', paid_amount = amount, paid_date = ?, account_id = COALESCE(?, account_id) WHERE id = ?",
          ).run(pDate, account_id ? Number(account_id) : null, r.id);
        } else if (action === 'reopen') {
          db.prepare(
            "UPDATE transactions SET status = 'pending', paid_amount = 0, paid_date = NULL WHERE id = ?",
          ).run(r.id);
        } else if (action === 'apply_cost_center') {
          db.prepare('UPDATE transactions SET cost_center_id = ? WHERE id = ?').run(
            cost_center_id ? Number(cost_center_id) : null,
            r.id,
          );
        } else if (action === 'delete') {
          db.prepare('DELETE FROM transactions WHERE id = ?').run(r.id);
        }
      }
    })();

    logAudit(db, req.user!, `batch_${action}`, 'transaction', null, `Ação em lote (${action}) em ${txRows.length} títulos`, profileType);
    res.json({ok: true, affected: txRows.length});
  });

  router.delete('/transactions/:id', auth, requirePermission('transactions', 'edit'), (req: AuthenticatedRequest, res) => {
    const profileType = getProfileFromReq(req);
    const id = Number(req.params.id);
    const existing = db
      .prepare('SELECT competence_date, description FROM transactions WHERE id = ? AND profile_type = ?')
      .get(id, profileType) as {competence_date: string; description: string} | undefined;
    if (!existing) {
      res.status(404).json({error: 'Lançamento não encontrado.'});
      return;
    }
    assertAccountingUnlocked(db, profileType, existing.competence_date);
    db.prepare('DELETE FROM transactions WHERE id = ? AND profile_type = ?').run(id, profileType);
    logAudit(db, req.user!, 'delete', 'transaction', id, `Lançamento "${existing.description}" excluído`, profileType);
    res.json({ok: true});
  });

  // PIX QR Code for receivable
  router.get('/transactions/:id/pix', auth, requirePermission('transactions', 'view'), async (req, res) => {
    const profileType = getProfileFromReq(req);
    const id = Number(req.params.id);
    const tx = db
      .prepare(
        `SELECT t.*, a.pix_key as account_pix_key
         FROM transactions t
         LEFT JOIN accounts a ON a.id = t.account_id
         WHERE t.id = ? AND t.profile_type = ?`,
      )
      .get(id, profileType) as
      | {id: number; amount: number; paid_amount: number; account_pix_key: string | null}
      | undefined;
    if (!tx) {
      res.status(404).json({error: 'Lançamento não encontrado.'});
      return;
    }
    const comp = db
      .prepare('SELECT trade_name, legal_name, pix_key FROM company_settings WHERE profile_type = ?')
      .get(profileType) as {trade_name: string; legal_name: string; pix_key: string} | undefined;

    const pixKey = tx.account_pix_key || comp?.pix_key || 'pix@caixafacil.local';
    const remaining = Math.max(0.01, Number((tx.amount - tx.paid_amount).toFixed(2)));
    const result = await generatePixQrDataUrl({
      pixKey,
      merchantName: comp?.trade_name || comp?.legal_name || 'CaixaFacil',
      amount: remaining,
      txid: `CF${tx.id}`,
    });
    res.json({...result, pixKey, amount: remaining});
  });

  // ---------------- RECURRENCES ----------------
  router.get('/recurrences', auth, requirePermission('transactions', 'view'), (req, res) => {
    const profileType = getProfileFromReq(req);
    const rows = db
      .prepare(
        `SELECT r.*, c.name as category_name, a.name as account_name, ct.name as contact_name
         FROM recurrences r
         LEFT JOIN categories c ON c.id = r.category_id
         LEFT JOIN accounts a ON a.id = r.account_id
         LEFT JOIN contacts ct ON ct.id = r.contact_id
         WHERE r.profile_type = ?
         ORDER BY r.next_due_date ASC`,
      )
      .all(profileType);
    res.json(rows);
  });

  function advanceDateByFrequency(dateStr: string, frequency: string): string {
    if (frequency === 'weekly') return addDays(dateStr, 7);
    if (frequency === 'quarterly') return addMonths(dateStr, 3);
    if (frequency === 'yearly') return addMonths(dateStr, 12);
    return addMonths(dateStr, 1);
  }

  function generateRecurrencesForRule(
    rule: {
      id: number;
      profile_type: 'business' | 'personal';
      type: string;
      description: string;
      amount: number;
      frequency: string;
      next_due_date: string;
      end_date: string | null;
      account_id: number | null;
      category_id: number | null;
      cost_center_id: number | null;
      contact_id: number | null;
    },
    horizonDays: number,
    oneCycleOnly: boolean,
  ): number {
    const cutoff = addDays(new Date().toISOString().slice(0, 10), horizonDays);
    let cursor = rule.next_due_date;
    let created = 0;

    while (oneCycleOnly ? created < 1 : cursor <= cutoff) {
      if (rule.end_date && cursor > rule.end_date) break;
      const exists = db
        .prepare('SELECT id FROM transactions WHERE recurrence_id = ? AND due_date = ?')
        .get(rule.id, cursor);
      if (!exists) {
        assertAccountingUnlocked(db, rule.profile_type, cursor);
        db.prepare(
          `INSERT INTO transactions (
            profile_type, type, description, amount, competence_date, due_date, status,
            account_id, category_id, cost_center_id, contact_id, recurrence_id
          ) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?)`,
        ).run(
          rule.profile_type,
          rule.type,
          rule.description,
          rule.amount,
          cursor,
          cursor,
          rule.account_id,
          rule.category_id,
          rule.cost_center_id,
          rule.contact_id,
          rule.id,
        );
        created++;
      }
      cursor = advanceDateByFrequency(cursor, rule.frequency);
      if (oneCycleOnly) break;
    }
    db.prepare('UPDATE recurrences SET next_due_date = ? WHERE id = ?').run(cursor, rule.id);
    return created;
  }

  router.post('/recurrences', auth, requirePermission('transactions', 'edit'), (req: AuthenticatedRequest, res) => {
    const profileType = getProfileFromReq(req);
    const {
      type,
      description,
      amount,
      frequency,
      day_of_month,
      start_date,
      end_date,
      account_id,
      category_id,
      cost_center_id,
      contact_id,
      generate_immediately,
      horizon_days,
    } = req.body || {};
    const amt = Number(amount);
    if (!['income', 'expense'].includes(type) || !description || !(amt > 0)) {
      res.status(400).json({error: 'Tipo, descrição e valor positivo são obrigatórios.'});
      return;
    }
    const start = String(start_date || new Date().toISOString().slice(0, 10));
    const freq = ['weekly', 'monthly', 'quarterly', 'yearly'].includes(frequency) ? frequency : 'monthly';

    const info = db
      .prepare(
        `INSERT INTO recurrences (
          profile_type, type, description, amount, frequency, day_of_month, start_date, end_date, next_due_date,
          account_id, category_id, cost_center_id, contact_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        profileType,
        type,
        String(description).trim(),
        amt,
        freq,
        Number(day_of_month || Number(start.slice(8, 10))),
        start,
        end_date || null,
        start,
        account_id ? Number(account_id) : null,
        category_id ? Number(category_id) : null,
        cost_center_id ? Number(cost_center_id) : null,
        contact_id ? Number(contact_id) : null,
      );
    const ruleId = Number(info.lastInsertRowid);
    let generated = 0;
    if (generate_immediately) {
      const rule = db.prepare('SELECT * FROM recurrences WHERE id = ?').get(ruleId) as Parameters<
        typeof generateRecurrencesForRule
      >[0];
      generated = generateRecurrencesForRule(rule, Number(horizon_days || 30), false);
    }
    logAudit(db, req.user!, 'create', 'recurrence', ruleId, `Recorrência "${description}" criada`, profileType);
    res.status(201).json({id: ruleId, generated});
  });

  router.post('/recurrences/generate', auth, requirePermission('transactions', 'edit'), (req: AuthenticatedRequest, res) => {
    const profileType = getProfileFromReq(req);
    const {recurrence_id, days, one_cycle} = req.body || {};
    const horizon = Number(days || 30);
    const oneCycleOnly = Boolean(one_cycle);

    const rules = recurrence_id
      ? (db
          .prepare('SELECT * FROM recurrences WHERE id = ? AND profile_type = ? AND is_active = 1')
          .all(Number(recurrence_id), profileType) as Array<Parameters<typeof generateRecurrencesForRule>[0]>)
      : (db
          .prepare('SELECT * FROM recurrences WHERE profile_type = ? AND is_active = 1')
          .all(profileType) as Array<Parameters<typeof generateRecurrencesForRule>[0]>);

    let totalCreated = 0;
    db.transaction(() => {
      for (const r of rules) {
        totalCreated += generateRecurrencesForRule(r, horizon, oneCycleOnly);
      }
    })();

    logAudit(db, req.user!, 'generate', 'recurrence', recurrence_id ?? null, `${totalCreated} vencimentos gerados`, profileType);
    res.json({generated: totalCreated});
  });

  router.delete('/recurrences/:id', auth, requirePermission('transactions', 'edit'), (req: AuthenticatedRequest, res) => {
    const profileType = getProfileFromReq(req);
    const id = Number(req.params.id);
    db.prepare('DELETE FROM recurrences WHERE id = ? AND profile_type = ?').run(id, profileType);
    logAudit(db, req.user!, 'delete', 'recurrence', id, `Recorrência #${id} excluída`, profileType);
    res.json({ok: true});
  });

  // ---------------- ATTACHMENTS VAULT ----------------
  router.get('/transactions/:id/attachments', auth, requirePermission('transactions', 'view'), (req, res) => {
    const profileType = getProfileFromReq(req);
    const txId = Number(req.params.id);
    const rows = db
      .prepare('SELECT * FROM attachments WHERE transaction_id = ? AND profile_type = ? ORDER BY id DESC')
      .all(txId, profileType);
    res.json(rows);
  });

  router.post(
    '/transactions/:id/attachments',
    auth,
    requirePermission('transactions', 'edit'),
    memUpload.single('file'),
    (req: AuthenticatedRequest, res) => {
      const profileType = getProfileFromReq(req);
      const txId = Number(req.params.id);
      if (!req.file) {
        res.status(400).json({error: 'Arquivo não enviado.'});
        return;
      }
      const ext = path.extname(req.file.originalname).toLowerCase();
      if (!['.pdf', '.png', '.jpg', '.jpeg', '.webp', '.xml'].includes(ext)) {
        res.status(400).json({error: 'Formato não permitido. Envie PDF, imagem ou XML.'});
        return;
      }
      const storedName = `${Date.now()}_${crypto.randomBytes(6).toString('hex')}${ext}`;
      const target = path.resolve(paths.attachmentsDir, storedName);
      if (!target.startsWith(paths.attachmentsDir + path.sep)) {
        res.status(400).json({error: 'Caminho inválido.'});
        return;
      }
      fs.writeFileSync(target, req.file.buffer);
      const info = db
        .prepare(
          'INSERT INTO attachments (profile_type, transaction_id, original_name, stored_name, mime_type, size_bytes) VALUES (?, ?, ?, ?, ?, ?)',
        )
        .run(
          profileType,
          txId,
          path.basename(req.file.originalname),
          storedName,
          req.file.mimetype,
          req.file.size,
        );
      logAudit(db, req.user!, 'upload', 'attachment', Number(info.lastInsertRowid), `Anexo ${req.file.originalname} enviado`, profileType);
      res.status(201).json({id: Number(info.lastInsertRowid), stored_name: storedName});
    },
  );

  router.get('/attachments/:id/download', auth, (req, res) => {
    const id = Number(req.params.id);
    const att = db.prepare('SELECT * FROM attachments WHERE id = ?').get(id) as
      | {stored_name: string; original_name: string; mime_type: string}
      | undefined;
    if (!att) {
      res.status(404).json({error: 'Anexo não encontrado.'});
      return;
    }
    const safeName = path.basename(att.stored_name);
    const target = path.resolve(paths.attachmentsDir, safeName);
    if (!target.startsWith(paths.attachmentsDir + path.sep) || !fs.existsSync(target)) {
      res.status(404).json({error: 'Arquivo físico não encontrado.'});
      return;
    }
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(att.original_name)}"`);
    res.type(att.mime_type || 'application/octet-stream');
    res.sendFile(target);
  });

  router.delete('/attachments/:id', auth, requirePermission('transactions', 'edit'), (req: AuthenticatedRequest, res) => {
    const profileType = getProfileFromReq(req);
    const id = Number(req.params.id);
    const att = db
      .prepare('SELECT * FROM attachments WHERE id = ? AND profile_type = ?')
      .get(id, profileType) as {stored_name: string; original_name: string} | undefined;
    if (!att) {
      res.status(404).json({error: 'Anexo não encontrado.'});
      return;
    }
    const target = path.resolve(paths.attachmentsDir, path.basename(att.stored_name));
    if (target.startsWith(paths.attachmentsDir + path.sep) && fs.existsSync(target)) {
      fs.unlinkSync(target);
    }
    db.prepare('DELETE FROM attachments WHERE id = ?').run(id);
    logAudit(db, req.user!, 'delete', 'attachment', id, `Anexo ${att.original_name} removido`, profileType);
    res.json({ok: true});
  });

  // ---------------- A4: NF-e / NFS-e XML OFFLINE IMPORT ----------------
  router.post(
    '/transactions/parse-xml',
    auth,
    requirePermission('transactions', 'view'),
    memUpload.single('file'),
    (req, res) => {
      const profileType = getProfileFromReq(req);
      const xmlText = req.file ? req.file.buffer.toString('utf8') : String(req.body?.xml || '');
      if (!xmlText.trim()) {
        res.status(400).json({error: 'Conteúdo XML não fornecido.'});
        return;
      }
      const comp = db
        .prepare('SELECT document FROM company_settings WHERE profile_type = ?')
        .get(profileType) as {document?: string} | undefined;
      const parsed = parseFiscalXml(xmlText, comp?.document);
      res.json(parsed);
    },
  );

  router.post('/transactions/import-xml', auth, requirePermission('transactions', 'edit'), (req: AuthenticatedRequest, res) => {
    const profileType = getProfileFromReq(req);
    const {
      parsed,
      account_id,
      category_id,
      cost_center_id,
      create_stock_entry = true,
      create_contact_if_missing = true,
      raw_xml,
    } = req.body || {};

    if (!parsed || !Array.isArray(parsed.installments)) {
      res.status(400).json({error: 'Dados da NF-e/NFS-e inválidos.'});
      return;
    }

    for (const dup of parsed.installments) {
      assertAccountingUnlocked(db, profileType, dup.dueDate || parsed.issueDate);
    }

    const result = db.transaction(() => {
      const txType = parsed.direction === 'sale' ? 'income' : 'expense';
      const counterpartyName = parsed.direction === 'sale' ? parsed.recipientName : parsed.issuerName;
      const counterpartyDoc = parsed.direction === 'sale' ? parsed.recipientDocument : parsed.issuerDocument;
      const cleanDoc = String(counterpartyDoc || '').replace(/\D/g, '');

      let contactId: number | null = null;
      if (cleanDoc || counterpartyName) {
        const found = cleanDoc
          ? (db
              .prepare("SELECT id FROM contacts WHERE profile_type = ? AND replace(replace(replace(document, '.', ''), '-', ''), '/', '') = ?")
              .get(profileType, cleanDoc) as {id: number} | undefined)
          : (db
              .prepare('SELECT id FROM contacts WHERE profile_type = ? AND lower(name) = lower(?)')
              .get(profileType, counterpartyName) as {id: number} | undefined);
        if (found) {
          contactId = found.id;
        } else if (create_contact_if_missing && counterpartyName) {
          const cInfo = db
            .prepare('INSERT INTO contacts (profile_type, type, name, document) VALUES (?, ?, ?, ?)')
            .run(profileType, parsed.direction === 'sale' ? 'client' : 'supplier', counterpartyName, counterpartyDoc || '');
          contactId = Number(cInfo.lastInsertRowid);
        }
      }

      const txIds: number[] = [];
      const totalInst = parsed.installments.length;
      const groupId = totalInst > 1 ? crypto.randomUUID() : null;

      for (let i = 0; i < totalInst; i++) {
        const dup = parsed.installments[i];
        const due = dup.dueDate || parsed.issueDate;
        const desc = `${parsed.kind} ${parsed.invoiceNumber} · ${counterpartyName}${totalInst > 1 ? ` (${i + 1}/${totalInst})` : ''}`;
        const tInfo = db
          .prepare(
            `INSERT INTO transactions (
              profile_type, type, description, amount, competence_date, due_date, status,
              account_id, category_id, cost_center_id, contact_id, document_number,
              installment_group_id, installment_number, installment_total
            ) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            profileType,
            txType,
            desc,
            Number(dup.amount || parsed.totalAmount),
            parsed.issueDate,
            due,
            account_id ? Number(account_id) : null,
            category_id ? Number(category_id) : null,
            cost_center_id ? Number(cost_center_id) : null,
            contactId,
            `${parsed.kind}-${parsed.invoiceNumber}`,
            groupId,
            i + 1,
            totalInst,
          );
        txIds.push(Number(tInfo.lastInsertRowid));
      }

      // Optional raw XML attachment on first transaction
      if (raw_xml && txIds[0]) {
        const storedName = `${Date.now()}_nfe_${parsed.invoiceNumber}.xml`;
        const target = path.resolve(paths.attachmentsDir, storedName);
        if (target.startsWith(paths.attachmentsDir + path.sep)) {
          fs.writeFileSync(target, String(raw_xml), 'utf8');
          db.prepare(
            'INSERT INTO attachments (profile_type, transaction_id, original_name, stored_name, mime_type, size_bytes) VALUES (?, ?, ?, ?, ?, ?)',
          ).run(
            profileType,
            txIds[0],
            `${parsed.kind}_${parsed.invoiceNumber}.xml`,
            storedName,
            'application/xml',
            Buffer.byteLength(String(raw_xml), 'utf8'),
          );
        }
      }

      let stockEntered = 0;
      if (profileType === 'business' && create_stock_entry && parsed.direction === 'purchase' && Array.isArray(parsed.items)) {
        for (const item of parsed.items) {
          if (!item.name || !(item.quantity > 0)) continue;
          let prod = item.sku
            ? (db
                .prepare('SELECT id, current_stock, cost_price FROM products WHERE profile_type = ? AND sku = ?')
                .get('business', item.sku) as {id: number; current_stock: number; cost_price: number} | undefined)
            : undefined;
          if (!prod) {
            prod = db
              .prepare('SELECT id, current_stock, cost_price FROM products WHERE profile_type = ? AND lower(name) = lower(?)')
              .get('business', item.name) as {id: number; current_stock: number; cost_price: number} | undefined;
          }
          if (!prod) {
            const pInfo = db
              .prepare(
                `INSERT INTO products (profile_type, type, sku, name, ncm, unit, cost_price, retail_price, wholesale_price, current_stock, default_supplier_id)
                 VALUES ('business', 'product', ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
              )
              .run(
                item.sku || `NFE-${Date.now().toString().slice(-5)}`,
                item.name,
                item.ncm || '',
                item.unit || 'UN',
                item.unitCost,
                Number((item.unitCost * 1.4).toFixed(2)),
                Number((item.unitCost * 1.25).toFixed(2)),
                contactId,
              );
            prod = {id: Number(pInfo.lastInsertRowid), current_stock: 0, cost_price: item.unitCost};
          }
          const newBal = Number((prod.current_stock + item.quantity).toFixed(4));
          const weightedCost =
            newBal > 0
              ? Number(
                  (
                    (Math.max(0, prod.current_stock) * prod.cost_price + item.quantity * item.unitCost) /
                    (Math.max(0, prod.current_stock) + item.quantity)
                  ).toFixed(4),
                )
              : item.unitCost;
          db.prepare('UPDATE products SET current_stock = ?, cost_price = ? WHERE id = ?').run(
            newBal,
            weightedCost,
            prod.id,
          );
          db.prepare(
            `INSERT INTO stock_movements (profile_type, product_id, type, quantity, unit_cost, balance_after, reason, reference_type, reference_id, user_id)
             VALUES ('business', ?, 'in', ?, ?, ?, ?, 'nfe_import', ?, ?)`,
          ).run(
            prod.id,
            item.quantity,
            item.unitCost,
            newBal,
            `Entrada NF-e ${parsed.invoiceNumber}`,
            txIds[0] || null,
            req.user!.id,
          );
          stockEntered++;
        }
      }

      return {txIds, stockEntered, contactId};
    })();

    logAudit(
      db,
      req.user!,
      'import_xml',
      'transaction',
      result.txIds[0] ?? null,
      `${parsed.kind} ${parsed.invoiceNumber} importada (${result.txIds.length} títulos, ${result.stockEntered} itens estoque)`,
      profileType,
    );
    res.status(201).json(result);
  });

  // ---------------- A4: SPREADSHEET TEMPLATE & IMPORT ----------------
  router.get('/transactions/spreadsheet-template', auth, (_req, res) => {
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet([
      {
        tipo: 'expense',
        descricao: 'Conta de Energia Elétrica',
        valor: 245.9,
        vencimento: new Date().toISOString().slice(0, 10),
        documento: 'FAT-1029',
        status: 'pending',
      },
      {
        tipo: 'income',
        descricao: 'Venda Balcão Cliente',
        valor: 890.0,
        vencimento: new Date().toISOString().slice(0, 10),
        documento: 'NF-501',
        status: 'paid',
      },
    ]);
    XLSX.utils.book_append_sheet(wb, ws, 'Lancamentos');
    const buf = XLSX.write(wb, {type: 'buffer', bookType: 'xlsx'});
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="modelo_lancamentos.xlsx"');
    res.send(buf);
  });

  router.post(
    '/transactions/preview-spreadsheet',
    auth,
    requirePermission('transactions', 'view'),
    memUpload.single('file'),
    (req, res) => {
      const profileType = getProfileFromReq(req);
      if (!req.file) {
        res.status(400).json({error: 'Planilha não enviada.'});
        return;
      }
      const wb = XLSX.read(req.file.buffer, {type: 'buffer'});
      const sheet = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet);

      const categories = db
        .prepare('SELECT id, name, type, keywords FROM categories WHERE profile_type = ? AND is_active = 1')
        .all(profileType) as Array<{id: number; name: string; type: string; keywords: string}>;

      const preview = rows.map((r, idx) => {
        const desc = String(r.descricao || r.description || r.historico || `Item ${idx + 1}`).trim();
        const rawAmt = Number(String(r.valor || r.amount || 0).replace(',', '.'));
        const type =
          String(r.tipo || r.type || '').toLowerCase() === 'income' ||
          String(r.tipo || r.type || '').toLowerCase() === 'receita' ||
          (rawAmt > 0 && String(r.tipo || r.type || '') === '')
            ? 'income'
            : 'expense';
        const amount = Math.abs(rawAmt);
        const dueDate = String(r.vencimento || r.due_date || r.data || new Date().toISOString().slice(0, 10)).slice(0, 10);
        const status = String(r.status || 'pending').toLowerCase() === 'paid' ? 'paid' : 'pending';
        const doc = String(r.documento || r.document_number || '');

        // Suggest category via keywords
        const lowerDesc = desc.toLowerCase();
        let suggestedCategoryId: number | null = null;
        for (const c of categories) {
          if (c.type !== type) continue;
          const kws = (c.keywords || '')
            .split(',')
            .map((k) => k.trim().toLowerCase())
            .filter(Boolean);
          if (kws.some((kw) => lowerDesc.includes(kw))) {
            suggestedCategoryId = c.id;
            break;
          }
        }

        return {
          type,
          description: desc,
          amount,
          due_date: /^\d{4}-\d{2}-\d{2}$/.test(dueDate) ? dueDate : new Date().toISOString().slice(0, 10),
          status,
          document_number: doc,
          category_id: suggestedCategoryId,
        };
      });

      res.json({rows: preview.filter((p) => p.amount > 0)});
    },
  );

  router.post('/transactions/import-batch', auth, requirePermission('transactions', 'edit'), (req: AuthenticatedRequest, res) => {
    const profileType = getProfileFromReq(req);
    const {rows, account_id, cost_center_id} = req.body || {};
    if (!Array.isArray(rows) || rows.length === 0) {
      res.status(400).json({error: 'Nenhuma linha para importar.'});
      return;
    }

    for (const r of rows) {
      assertAccountingUnlocked(db, profileType, r.due_date);
    }

    const inserted = db.transaction(() => {
      let count = 0;
      for (const r of rows) {
        const amt = Number(r.amount);
        if (!(amt > 0) || !r.description) continue;
        const st = r.status === 'paid' ? 'paid' : 'pending';
        db.prepare(
          `INSERT INTO transactions (
            profile_type, type, description, amount, paid_amount, competence_date, due_date, paid_date,
            status, account_id, category_id, cost_center_id, document_number
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          profileType,
          r.type === 'income' ? 'income' : 'expense',
          String(r.description).trim(),
          amt,
          st === 'paid' ? amt : 0,
          r.competence_date || r.due_date,
          r.due_date,
          st === 'paid' ? r.due_date : null,
          st,
          r.account_id ? Number(r.account_id) : account_id ? Number(account_id) : null,
          r.category_id ? Number(r.category_id) : null,
          r.cost_center_id ? Number(r.cost_center_id) : cost_center_id ? Number(cost_center_id) : null,
          String(r.document_number || ''),
        );
        count++;
      }
      return count;
    })();

    logAudit(db, req.user!, 'import_batch', 'transaction', null, `${inserted} lançamentos importados via planilha`, profileType);
    res.status(201).json({inserted});
  });

  // ---------------- A4: HYBRID AI EXTRACTION ----------------
  router.get('/ai/status', auth, (_req, res) => {
    res.json(getAiStatus());
  });

  router.post(
    '/ai/extract-transactions',
    auth,
    requirePermission('transactions', 'edit'),
    memUpload.single('file'),
    async (req, res) => {
      try {
        const promptText = String(req.body?.text || '');
        let extractedText = promptText;
        let fileBase64: string | undefined;
        let mimeType: string | undefined;

        if (req.file) {
          if (req.file.mimetype === 'application/pdf' || req.file.originalname.toLowerCase().endsWith('.pdf')) {
            const pdfTxt = extractTextFromPdfBuffer(req.file.buffer);
            if (pdfTxt.length > 20) {
              extractedText = `${promptText}\n\nTexto extraído do PDF:\n${pdfTxt}`.trim();
            } else {
              fileBase64 = req.file.buffer.toString('base64');
              mimeType = 'application/pdf';
            }
          } else {
            fileBase64 = req.file.buffer.toString('base64');
            mimeType = req.file.mimetype;
          }
        }

        const data = (await runHybridAi({
          mode: 'transaction',
          text: extractedText,
          fileBase64,
          mimeType,
        })) as {transactions?: Array<Record<string, unknown>>};

        res.json({transactions: data?.transactions || []});
      } catch (err) {
        res.status(502).json({error: err instanceof Error ? err.message : 'Falha ao extrair via IA.'});
      }
    },
  );

  return router;
}
