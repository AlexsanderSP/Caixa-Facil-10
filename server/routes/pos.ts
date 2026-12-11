import type Database from 'better-sqlite3';
import express, {type Router} from 'express';
import {
  assertAccountingUnlocked,
  authenticateMiddleware,
  requirePermission,
  type AuthenticatedRequest,
} from '../auth.ts';
import {logAudit} from '../db.ts';
import {generatePixQrDataUrl} from '../services/pix.ts';

function addMonths(dateStr: string, months: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1 + months, d);
  const exp = (m - 1 + months) % 12;
  if (dt.getMonth() !== (exp < 0 ? exp + 12 : exp)) dt.setDate(0);
  return dt.toISOString().slice(0, 10);
}

export function createPosRouter(db: Database.Database): Router {
  const router = express.Router();
  const auth = authenticateMiddleware(db);

  function computeExpectedCash(sessionId: number, openingBalance: number): number {
    const cashSales = (
      db
        .prepare(
          `SELECT COALESCE(SUM(p.amount), 0) as s
           FROM pos_sale_payments p
           JOIN pos_sales s ON s.id = p.sale_id
           WHERE s.session_id = ? AND s.status != 'cancelled' AND p.method = 'Dinheiro'`,
        )
        .get(sessionId) as {s: number}
    ).s;
    const suprimentos = (
      db
        .prepare("SELECT COALESCE(SUM(amount), 0) as s FROM pos_cash_movements WHERE session_id = ? AND type = 'suprimento'")
        .get(sessionId) as {s: number}
    ).s;
    const sangrias = (
      db
        .prepare("SELECT COALESCE(SUM(amount), 0) as s FROM pos_cash_movements WHERE session_id = ? AND type = 'sangria'")
        .get(sessionId) as {s: number}
    ).s;
    const cashRefunds = (
      db
        .prepare("SELECT COALESCE(SUM(total_refund), 0) as s FROM pos_returns WHERE session_id = ? AND refund_method = 'cash'")
        .get(sessionId) as {s: number}
    ).s;
    return Number((openingBalance + cashSales + suprimentos - sangrias - cashRefunds).toFixed(2));
  }

  // Current open session
  router.get('/pos/session/current', auth, requirePermission('pos', 'view'), (_req, res) => {
    const session = db
      .prepare(
        `SELECT s.*, a.name as account_name
         FROM pos_sessions s
         JOIN accounts a ON a.id = s.account_id
         WHERE s.profile_type = 'business' AND s.status = 'open'
         ORDER BY s.id DESC LIMIT 1`,
      )
      .get() as ({id: number; opening_balance: number} & Record<string, unknown>) | undefined;

    if (!session) {
      res.json({session: null});
      return;
    }

    const movements = db
      .prepare('SELECT * FROM pos_cash_movements WHERE session_id = ? ORDER BY id DESC')
      .all(session.id);
    const expected_cash = computeExpectedCash(session.id, session.opening_balance);
    res.json({session: {...session, expected_cash, movements}});
  });

  router.get('/pos/sessions', auth, requirePermission('pos', 'view'), (_req, res) => {
    const rows = db
      .prepare(
        `SELECT s.*, a.name as account_name
         FROM pos_sessions s
         JOIN accounts a ON a.id = s.account_id
         WHERE s.profile_type = 'business'
         ORDER BY s.id DESC LIMIT 50`,
      )
      .all();
    res.json(rows);
  });

  router.post('/pos/session/open', auth, requirePermission('pos', 'edit'), (req: AuthenticatedRequest, res) => {
    const existing = db
      .prepare("SELECT id FROM pos_sessions WHERE profile_type = 'business' AND status = 'open'")
      .get();
    if (existing) {
      res.status(409).json({error: 'Já existe um turno de caixa aberto.'});
      return;
    }
    const {account_id, opening_balance, notes} = req.body || {};
    if (!account_id) {
      res.status(400).json({error: 'Selecione a conta física / gaveta do PDV.'});
      return;
    }
    const openBal = Math.max(0, Number(opening_balance || 0));
    const info = db
      .prepare(
        `INSERT INTO pos_sessions (profile_type, user_id, user_name, account_id, opening_balance, status, notes)
         VALUES ('business', ?, ?, ?, ?, 'open', ?)`,
      )
      .run(req.user!.id, req.user!.name, Number(account_id), openBal, String(notes || ''));
    logAudit(db, req.user!, 'open_pos', 'pos_session', Number(info.lastInsertRowid), `Caixa aberto com fundo R$ ${openBal.toFixed(2)}`, 'business');
    res.status(201).json({id: Number(info.lastInsertRowid)});
  });

  router.post('/pos/session/movement', auth, requirePermission('pos', 'edit'), (req: AuthenticatedRequest, res) => {
    const session = db
      .prepare("SELECT * FROM pos_sessions WHERE profile_type = 'business' AND status = 'open' ORDER BY id DESC LIMIT 1")
      .get() as {id: number; account_id: number} | undefined;
    if (!session) {
      res.status(400).json({error: 'Nenhum turno aberto.'});
      return;
    }
    const {type, amount, reason} = req.body || {};
    const amt = Number(amount);
    if (!['suprimento', 'sangria'].includes(type) || !(amt > 0) || !reason) {
      res.status(400).json({error: 'Tipo (suprimento/sangria), valor positivo e motivo são obrigatórios.'});
      return;
    }
    const info = db
      .prepare('INSERT INTO pos_cash_movements (session_id, type, amount, reason, user_name) VALUES (?, ?, ?, ?, ?)')
      .run(session.id, type, amt, String(reason).trim(), req.user!.name);
    logAudit(db, req.user!, type, 'pos_session', session.id, `${type} de R$ ${amt.toFixed(2)}: ${reason}`, 'business');
    res.status(201).json({id: Number(info.lastInsertRowid)});
  });

  router.post('/pos/session/close', auth, requirePermission('pos', 'edit'), (req: AuthenticatedRequest, res) => {
    const session = db
      .prepare("SELECT * FROM pos_sessions WHERE profile_type = 'business' AND status = 'open' ORDER BY id DESC LIMIT 1")
      .get() as {id: number; opening_balance: number} | undefined;
    if (!session) {
      res.status(400).json({error: 'Nenhum turno aberto para fechar.'});
      return;
    }
    const counted = Number(req.body?.closing_counted ?? 0);
    const notes = String(req.body?.notes || '');
    const expected = computeExpectedCash(session.id, session.opening_balance);
    const diff = Number((counted - expected).toFixed(2));

    db.prepare(
      `UPDATE pos_sessions
       SET closing_counted = ?, expected_cash = ?, difference = ?, status = 'closed', notes = COALESCE(?, notes), closed_at = datetime('now')
       WHERE id = ?`,
    ).run(counted, expected, diff, notes || null, session.id);

    logAudit(
      db,
      req.user!,
      'close_pos',
      'pos_session',
      session.id,
      `Turno #${session.id} fechado (Esperado: R$ ${expected.toFixed(2)}, Contado: R$ ${counted.toFixed(2)}, Dif: R$ ${diff.toFixed(2)})`,
      'business',
    );
    res.json({ok: true, expected_cash: expected, closing_counted: counted, difference: diff});
  });

  // ---------------- POS SALES ----------------
  router.get('/pos/sales', auth, requirePermission('pos', 'view'), (req, res) => {
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(100, Math.max(5, Number(req.query.limit || 20)));
    const offset = (page - 1) * limit;

    const total = (
      db.prepare("SELECT COUNT(*) as c FROM pos_sales WHERE profile_type = 'business'").get() as {c: number}
    ).c;
    const rows = db
      .prepare(
        `SELECT s.*, ct.name as contact_name
         FROM pos_sales s
         LEFT JOIN contacts ct ON ct.id = s.contact_id
         WHERE s.profile_type = 'business'
         ORDER BY s.id DESC
         LIMIT ? OFFSET ?`,
      )
      .all(limit, offset) as Array<Record<string, unknown> & {id: number}>;

    const itemStmt = db.prepare('SELECT * FROM pos_sale_items WHERE sale_id = ?');
    const payStmt = db.prepare('SELECT * FROM pos_sale_payments WHERE sale_id = ?');
    const retStmt = db.prepare('SELECT * FROM pos_returns WHERE sale_id = ?');

    const enriched = rows.map((r) => ({
      ...r,
      items: itemStmt.all(r.id),
      payments: payStmt.all(r.id),
      returns: retStmt.all(r.id),
    }));
    res.json({rows: enriched, total, page, totalPages: Math.max(1, Math.ceil(total / limit))});
  });

  router.post('/pos/sales', auth, requirePermission('pos', 'edit'), async (req: AuthenticatedRequest, res) => {
    const session = db
      .prepare("SELECT * FROM pos_sessions WHERE profile_type = 'business' AND status = 'open' ORDER BY id DESC LIMIT 1")
      .get() as {id: number; account_id: number} | undefined;
    if (!session) {
      res.status(400).json({error: 'Abra um turno no PDV antes de registrar vendas.'});
      return;
    }

    const {contact_id, seller_name, commission_rate, discount = 0, items, payments, notes} = req.body || {};
    if (!Array.isArray(items) || items.length === 0 || !Array.isArray(payments) || payments.length === 0) {
      res.status(400).json({error: 'Adicione ao menos 1 item e 1 forma de pagamento.'});
      return;
    }

    const today = new Date().toISOString().slice(0, 10);
    assertAccountingUnlocked(db, 'business', today);

    let subtotal = 0;
    const cleanItems = items.map(
      (it: {
        product_id?: number | null;
        description: string;
        quantity: number;
        unit_price: number;
        price_tier?: string;
      }) => {
        const qty = Math.max(0.001, Number(it.quantity));
        const price = Math.max(0, Number(it.unit_price));
        const totalLine = Number((qty * price).toFixed(2));
        subtotal += totalLine;
        return {
          product_id: it.product_id ? Number(it.product_id) : null,
          description: String(it.description || 'Item Avulso'),
          quantity: qty,
          unit_price: price,
          price_tier: it.price_tier === 'wholesale' ? 'wholesale' : 'retail',
          total: totalLine,
        };
      },
    );

    const disc = Math.max(0, Number(discount || 0));
    const maxOperatorDiscount = Number((subtotal * 0.1).toFixed(2));
    if (req.user!.role === 'operator' && disc > maxOperatorDiscount + 0.01) {
      res.status(403).json({
        error: `Operadores têm alçada máxima de 10% de desconto (máx. R$ ${maxOperatorDiscount.toFixed(2)}).`,
      });
      return;
    }

    const total = Math.max(0, Number((subtotal - disc).toFixed(2)));
    const paymentSum = payments.reduce((s: number, p: {amount: number}) => s + Number(p.amount || 0), 0);
    if (Math.abs(paymentSum - total) > 0.05) {
      res.status(400).json({error: 'A soma dos pagamentos deve corresponder ao total da venda.'});
      return;
    }

    // Validate Vale-Crédito balance if used
    const storeCreditUsed = payments
      .filter((p: {method: string}) => p.method === 'Vale-Crédito')
      .reduce((s: number, p: {amount: number}) => s + Number(p.amount), 0);

    if (storeCreditUsed > 0) {
      if (!contact_id) {
        res.status(400).json({error: 'Selecione o cliente para usar Vale-Crédito.'});
        return;
      }
      const contact = db
        .prepare('SELECT store_credit_balance FROM contacts WHERE id = ?')
        .get(Number(contact_id)) as {store_credit_balance: number} | undefined;
      if (!contact || contact.store_credit_balance + 0.01 < storeCreditUsed) {
        res.status(400).json({error: 'Saldo de Vale-Crédito insuficiente para este cliente.'});
        return;
      }
    }

    const saleNumber = `PDV-${Date.now().toString().slice(-6)}`;
    const defaultCat = db
      .prepare("SELECT id FROM categories WHERE profile_type = 'business' AND type = 'income' ORDER BY code ASC LIMIT 1")
      .get() as {id: number} | undefined;

    const saleId = db.transaction(() => {
      const sInfo = db
        .prepare(
          `INSERT INTO pos_sales (
            profile_type, session_id, sale_number, contact_id, seller_name, commission_rate,
            subtotal, discount, total, status, notes
          ) VALUES ('business', ?, ?, ?, ?, ?, ?, ?, ?, 'completed', ?)`,
        )
        .run(
          session.id,
          saleNumber,
          contact_id ? Number(contact_id) : null,
          String(seller_name || req.user!.name),
          Number(commission_rate || 0),
          Number(subtotal.toFixed(2)),
          disc,
          total,
          String(notes || ''),
        );
      const sid = Number(sInfo.lastInsertRowid);

      for (const it of cleanItems) {
        db.prepare(
          'INSERT INTO pos_sale_items (sale_id, product_id, description, quantity, unit_price, price_tier, total) VALUES (?, ?, ?, ?, ?, ?, ?)',
        ).run(sid, it.product_id, it.description, it.quantity, it.unit_price, it.price_tier, it.total);

        if (it.product_id) {
          const prod = db
            .prepare('SELECT type, current_stock, cost_price FROM products WHERE id = ?')
            .get(it.product_id) as {type: string; current_stock: number; cost_price: number} | undefined;
          if (prod && prod.type !== 'service') {
            const newBal = Number((prod.current_stock - it.quantity).toFixed(4));
            db.prepare('UPDATE products SET current_stock = ? WHERE id = ?').run(newBal, it.product_id);
            db.prepare(
              `INSERT INTO stock_movements (profile_type, product_id, type, quantity, unit_cost, balance_after, reason, reference_type, reference_id, user_id)
               VALUES ('business', ?, 'out', ?, ?, ?, ?, 'pos_sale', ?, ?)`,
            ).run(it.product_id, it.quantity, prod.cost_price, newBal, `Venda PDV ${saleNumber}`, sid, req.user!.id);
          }
        }
      }

      if (storeCreditUsed > 0 && contact_id) {
        db.prepare('UPDATE contacts SET store_credit_balance = store_credit_balance - ? WHERE id = ?').run(
          storeCreditUsed,
          Number(contact_id),
        );
      }

      for (const p of payments) {
        const amt = Number(p.amount);
        const inst = Math.min(24, Math.max(1, Number(p.installments || 1)));
        const received = p.received_amount !== undefined ? Number(p.received_amount) : amt;
        const change = p.method === 'Dinheiro' ? Math.max(0, Number((received - amt).toFixed(2))) : 0;
        const accId = p.account_id ? Number(p.account_id) : session.account_id;

        db.prepare(
          'INSERT INTO pos_sale_payments (sale_id, method, amount, installments, received_amount, change_amount, account_id) VALUES (?, ?, ?, ?, ?, ?, ?)',
        ).run(sid, p.method, amt, inst, received, change, accId);

        // Vale-Crédito does NOT duplicate revenue!
        if (p.method === 'Vale-Crédito') continue;

        if (p.method === 'Crédito' && inst > 1) {
          const perInst = Number((amt / inst).toFixed(2));
          const rem = Number((amt - perInst * inst).toFixed(2));
          for (let i = 0; i < inst; i++) {
            const instAmt = i === inst - 1 ? Number((perInst + rem).toFixed(2)) : perInst;
            const due = addMonths(today, i + 1);
            db.prepare(
              `INSERT INTO transactions (
                profile_type, type, description, amount, competence_date, due_date, status,
                account_id, category_id, contact_id, document_number, payment_method, pos_sale_id,
                installment_number, installment_total
              ) VALUES ('business', 'income', ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?)`,
            ).run(
              `PDV ${saleNumber} (${i + 1}/${inst})`,
              instAmt,
              today,
              due,
              accId,
              defaultCat?.id ?? null,
              contact_id ? Number(contact_id) : null,
              saleNumber,
              p.method,
              sid,
              i + 1,
              inst,
            );
          }
        } else {
          db.prepare(
            `INSERT INTO transactions (
              profile_type, type, description, amount, paid_amount, competence_date, due_date, paid_date,
              status, account_id, category_id, contact_id, document_number, payment_method, pos_sale_id
            ) VALUES ('business', 'income', ?, ?, ?, ?, ?, ?, 'paid', ?, ?, ?, ?, ?, ?)`,
          ).run(
            `PDV ${saleNumber} · ${p.method}`,
            amt,
            amt,
            today,
            today,
            today,
            accId,
            defaultCat?.id ?? null,
            contact_id ? Number(contact_id) : null,
            saleNumber,
            p.method,
            sid,
          );
        }
      }

      return sid;
    })();

    let pixInfo: {payload: string; qrDataUrl: string} | null = null;
    const hasPix = payments.some((p: {method: string}) => p.method === 'PIX');
    if (hasPix) {
      const comp = db
        .prepare("SELECT trade_name, legal_name, pix_key FROM company_settings WHERE profile_type = 'business'")
        .get() as {trade_name: string; legal_name: string; pix_key: string} | undefined;
      const pixAmt = payments
        .filter((p: {method: string}) => p.method === 'PIX')
        .reduce((s: number, p: {amount: number}) => s + Number(p.amount), 0);
      pixInfo = await generatePixQrDataUrl({
        pixKey: comp?.pix_key || 'pix@caixafacil.local',
        merchantName: comp?.trade_name || comp?.legal_name || 'CaixaFacil',
        amount: pixAmt,
        txid: saleNumber,
      });
    }

    logAudit(db, req.user!, 'pos_sale', 'pos_sale', saleId, `Venda ${saleNumber} (R$ ${total.toFixed(2)})`, 'business');
    res.status(201).json({id: saleId, sale_number: saleNumber, total, pix: pixInfo});
  });

  // Cancel full sale
  router.post('/pos/sales/:id/cancel', auth, requirePermission('pos', 'edit'), (req: AuthenticatedRequest, res) => {
    const id = Number(req.params.id);
    const sale = db.prepare('SELECT * FROM pos_sales WHERE id = ?').get(id) as
      | {id: number; sale_number: string; contact_id: number | null; status: string}
      | undefined;
    if (!sale || sale.status === 'cancelled') {
      res.status(400).json({error: 'Venda não encontrada ou já cancelada.'});
      return;
    }

    db.transaction(() => {
      const items = db.prepare('SELECT * FROM pos_sale_items WHERE sale_id = ?').all(id) as Array<{
        product_id: number | null;
        quantity: number;
      }>;
      for (const it of items) {
        if (!it.product_id) continue;
        const prod = db
          .prepare('SELECT type, current_stock, cost_price FROM products WHERE id = ?')
          .get(it.product_id) as {type: string; current_stock: number; cost_price: number} | undefined;
        if (prod && prod.type !== 'service') {
          const newBal = Number((prod.current_stock + it.quantity).toFixed(4));
          db.prepare('UPDATE products SET current_stock = ? WHERE id = ?').run(newBal, it.product_id);
          db.prepare(
            `INSERT INTO stock_movements (profile_type, product_id, type, quantity, unit_cost, balance_after, reason, reference_type, reference_id, user_id)
             VALUES ('business', ?, 'in', ?, ?, ?, ?, 'pos_cancel', ?, ?)`,
          ).run(it.product_id, it.quantity, prod.cost_price, newBal, `Estorno ${sale.sale_number}`, id, req.user!.id);
        }
      }

      // Restore Vale-Crédito if used
      const creditPay = (
        db
          .prepare("SELECT COALESCE(SUM(amount), 0) as s FROM pos_sale_payments WHERE sale_id = ? AND method = 'Vale-Crédito'")
          .get(id) as {s: number}
      ).s;
      if (creditPay > 0 && sale.contact_id) {
        db.prepare('UPDATE contacts SET store_credit_balance = store_credit_balance + ? WHERE id = ?').run(
          creditPay,
          sale.contact_id,
        );
      }

      db.prepare("UPDATE transactions SET status = 'cancelled', paid_amount = 0 WHERE pos_sale_id = ?").run(id);
      db.prepare("UPDATE pos_sales SET status = 'cancelled' WHERE id = ?").run(id);
    })();

    logAudit(db, req.user!, 'cancel_pos_sale', 'pos_sale', id, `Venda ${sale.sale_number} cancelada`, 'business');
    res.json({ok: true});
  });

  // Partial Exchange / Return (store_credit | cash | reversal)
  router.post('/pos/sales/:id/return', auth, requirePermission('pos', 'edit'), (req: AuthenticatedRequest, res) => {
    const saleId = Number(req.params.id);
    const {items, refund_method, reason} = req.body || {};
    if (!['store_credit', 'cash', 'reversal'].includes(refund_method) || !Array.isArray(items) || items.length === 0) {
      res.status(400).json({error: 'Itens e método de reembolso (store_credit/cash/reversal) são obrigatórios.'});
      return;
    }

    const sale = db.prepare('SELECT * FROM pos_sales WHERE id = ?').get(saleId) as
      | {id: number; sale_number: string; contact_id: number | null; session_id: number; status: string}
      | undefined;
    if (!sale || sale.status === 'cancelled') {
      res.status(400).json({error: 'Venda inválida para devolução.'});
      return;
    }
    if (refund_method === 'store_credit' && !sale.contact_id) {
      res.status(400).json({error: 'Esta venda não possui cliente vinculado para gerar Vale-Crédito.'});
      return;
    }

    const openSession = db
      .prepare("SELECT id, account_id FROM pos_sessions WHERE profile_type = 'business' AND status = 'open' ORDER BY id DESC LIMIT 1")
      .get() as {id: number; account_id: number} | undefined;

    const totalRefund = db.transaction(() => {
      let sum = 0;
      for (const it of items) {
        const qty = Math.max(0.001, Number(it.quantity));
        const price = Math.max(0, Number(it.unit_price));
        sum += Number((qty * price).toFixed(2));
        if (it.product_id) {
          const prod = db
            .prepare('SELECT type, current_stock, cost_price FROM products WHERE id = ?')
            .get(Number(it.product_id)) as {type: string; current_stock: number; cost_price: number} | undefined;
          if (prod && prod.type !== 'service') {
            const newBal = Number((prod.current_stock + qty).toFixed(4));
            db.prepare('UPDATE products SET current_stock = ? WHERE id = ?').run(newBal, Number(it.product_id));
            db.prepare(
              `INSERT INTO stock_movements (profile_type, product_id, type, quantity, unit_cost, balance_after, reason, reference_type, reference_id, user_id)
               VALUES ('business', ?, 'in', ?, ?, ?, ?, 'pos_return', ?, ?)`,
            ).run(
              Number(it.product_id),
              qty,
              prod.cost_price,
              newBal,
              `Devolução ${sale.sale_number}`,
              saleId,
              req.user!.id,
            );
          }
        }
      }
      sum = Number(sum.toFixed(2));

      if (refund_method === 'store_credit' && sale.contact_id) {
        db.prepare('UPDATE contacts SET store_credit_balance = store_credit_balance + ? WHERE id = ?').run(
          sum,
          sale.contact_id,
        );
      } else {
        const today = new Date().toISOString().slice(0, 10);
        assertAccountingUnlocked(db, 'business', today);
        db.prepare(
          `INSERT INTO transactions (
            profile_type, type, description, amount, paid_amount, competence_date, due_date, paid_date,
            status, account_id, contact_id, document_number, payment_method, pos_sale_id
          ) VALUES ('business', 'expense', ?, ?, ?, ?, ?, ?, 'paid', ?, ?, ?, ?, ?)`,
        ).run(
          `Estorno/Devolução ${sale.sale_number}`,
          sum,
          sum,
          today,
          today,
          today,
          openSession?.account_id ?? null,
          sale.contact_id,
          sale.sale_number,
          refund_method === 'cash' ? 'Dinheiro' : 'Estorno',
          saleId,
        );
      }

      db.prepare(
        `INSERT INTO pos_returns (profile_type, sale_id, session_id, refund_method, total_refund, reason, items_json)
         VALUES ('business', ?, ?, ?, ?, ?, ?)`,
      ).run(saleId, openSession?.id ?? sale.session_id, refund_method, sum, String(reason || ''), JSON.stringify(items));

      db.prepare("UPDATE pos_sales SET status = 'partial_return' WHERE id = ?").run(saleId);
      return sum;
    })();

    logAudit(
      db,
      req.user!,
      'pos_return',
      'pos_sale',
      saleId,
      `Devolução na ${sale.sale_number} (${refund_method}, R$ ${totalRefund.toFixed(2)})`,
      'business',
    );
    res.status(201).json({ok: true, total_refund: totalRefund});
  });

  return router;
}
