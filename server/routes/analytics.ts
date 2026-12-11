import type Database from 'better-sqlite3';
import express, {type Router} from 'express';
import * as XLSX from 'xlsx';
import {
  authenticateMiddleware,
  getProfileFromReq,
  requirePermission,
  type AuthenticatedRequest,
} from '../auth.ts';
import {logAudit} from '../db.ts';
import {runHybridAi} from '../services/aiProvider.ts';
import {computeAccountBalance} from './finance.ts';

function addDays(dateStr: string, days: number): string {
  const dt = new Date(`${dateStr}T12:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

export function createAnalyticsRouter(db: Database.Database): Router {
  const router = express.Router();
  const auth = authenticateMiddleware(db);

  // ---------------- OVERVIEW ----------------
  router.get('/analytics/overview', auth, requirePermission('overview', 'view'), (req, res) => {
    const profileType = getProfileFromReq(req);
    const today = new Date().toISOString().slice(0, 10);
    const currentMonth = today.slice(0, 7);
    const in3Days = addDays(today, 3);
    const in30Days = addDays(today, 30);

    const accounts = db
      .prepare('SELECT id, name, type FROM accounts WHERE profile_type = ? AND is_active = 1')
      .all(profileType) as Array<{id: number; name: string; type: string}>;

    const realBalance = accounts.reduce((s, a) => s + computeAccountBalance(db, a.id), 0);

    const pendingIncome = (
      db
        .prepare(
          "SELECT COALESCE(SUM(amount - paid_amount), 0) as s FROM transactions WHERE profile_type = ? AND type = 'income' AND status IN ('pending','overdue','partial')",
        )
        .get(profileType) as {s: number}
    ).s;
    const pendingExpense = (
      db
        .prepare(
          "SELECT COALESCE(SUM(amount - paid_amount), 0) as s FROM transactions WHERE profile_type = ? AND type = 'expense' AND status IN ('pending','overdue','partial')",
        )
        .get(profileType) as {s: number}
    ).s;

    const projectedBalance = Number((realBalance + pendingIncome - pendingExpense).toFixed(2));

    const monthInflows = (
      db
        .prepare(
          "SELECT COALESCE(SUM(CASE WHEN paid_amount > 0 THEN paid_amount ELSE amount END), 0) as s FROM transactions WHERE profile_type = ? AND type = 'income' AND status = 'paid' AND substr(paid_date, 1, 7) = ?",
        )
        .get(profileType, currentMonth) as {s: number}
    ).s;
    const monthOutflows = (
      db
        .prepare(
          "SELECT COALESCE(SUM(CASE WHEN paid_amount > 0 THEN paid_amount ELSE amount END), 0) as s FROM transactions WHERE profile_type = ? AND type = 'expense' AND status = 'paid' AND substr(paid_date, 1, 7) = ?",
        )
        .get(profileType, currentMonth) as {s: number}
    ).s;

    // Proactive alerts
    const overdueBills = db
      .prepare(
        "SELECT id, type, description, amount, paid_amount, due_date FROM transactions WHERE profile_type = ? AND status IN ('pending','overdue','partial') AND due_date < ? ORDER BY due_date ASC LIMIT 10",
      )
      .all(profileType, today);
    const upcomingBills = db
      .prepare(
        "SELECT id, type, description, amount, paid_amount, due_date FROM transactions WHERE profile_type = ? AND status IN ('pending','partial') AND due_date >= ? AND due_date <= ? ORDER BY due_date ASC LIMIT 10",
      )
      .all(profileType, today, in3Days);

    const lowStock =
      profileType === 'business'
        ? db
            .prepare(
              "SELECT id, name, sku, current_stock, min_stock FROM products WHERE profile_type = 'business' AND type = 'product' AND is_active = 1 AND min_stock > 0 AND current_stock <= min_stock LIMIT 10",
            )
            .all()
        : [];

    const expiringBatches =
      profileType === 'business'
        ? db
            .prepare(
              "SELECT id, name, batch_code, expiry_date, current_stock FROM products WHERE profile_type = 'business' AND expiry_date IS NOT NULL AND expiry_date != '' AND expiry_date <= ? ORDER BY expiry_date ASC LIMIT 10",
            )
            .all(in30Days)
        : [];

    const openPosSession =
      profileType === 'business'
        ? db
            .prepare("SELECT id, user_name, opened_at FROM pos_sessions WHERE profile_type = 'business' AND status = 'open' LIMIT 1")
            .get() || null
        : null;

    // 6-month series
    const monthlySeries: Array<{month: string; income: number; expense: number}> = [];
    for (let i = 5; i >= 0; i--) {
      const dt = new Date();
      dt.setMonth(dt.getMonth() - i);
      const ym = dt.toISOString().slice(0, 7);
      const inc = (
        db
          .prepare(
            "SELECT COALESCE(SUM(amount), 0) as s FROM transactions WHERE profile_type = ? AND type = 'income' AND status != 'cancelled' AND substr(competence_date, 1, 7) = ?",
          )
          .get(profileType, ym) as {s: number}
      ).s;
      const exp = (
        db
          .prepare(
            "SELECT COALESCE(SUM(amount), 0) as s FROM transactions WHERE profile_type = ? AND type = 'expense' AND status != 'cancelled' AND substr(competence_date, 1, 7) = ?",
          )
          .get(profileType, ym) as {s: number}
      ).s;
      monthlySeries.push({month: ym, income: Number(inc.toFixed(2)), expense: Number(exp.toFixed(2))});
    }

    const topExpenses = db
      .prepare(
        `SELECT COALESCE(c.name, 'Sem categoria') as category_name, COALESCE(SUM(t.amount), 0) as total
         FROM transactions t
         LEFT JOIN categories c ON c.id = t.category_id
         WHERE t.profile_type = ? AND t.type = 'expense' AND t.status != 'cancelled' AND substr(t.competence_date, 1, 7) = ?
         GROUP BY category_name
         ORDER BY total DESC LIMIT 6`,
      )
      .all(profileType, currentMonth);

    res.json({
      realBalance: Number(realBalance.toFixed(2)),
      projectedBalance,
      monthInflows: Number(monthInflows.toFixed(2)),
      monthOutflows: Number(monthOutflows.toFixed(2)),
      pendingIncome: Number(pendingIncome.toFixed(2)),
      pendingExpense: Number(pendingExpense.toFixed(2)),
      alerts: {
        overdueBills,
        upcomingBills,
        lowStock,
        expiringBatches,
        openPosSession,
      },
      monthlySeries,
      topExpenses,
    });
  });

  // ---------------- CASH FLOW PROJECTION & WHAT-IF SIMULATOR ----------------
  router.get('/analytics/cashflow', auth, requirePermission('analytics', 'view'), (req, res) => {
    const profileType = getProfileFromReq(req);
    const days = Math.min(90, Math.max(7, Number(req.query.days || 30)));
    const includeRecurrences = req.query.includeRecurrences === 'true';
    const delayReceivablesDays = Math.max(0, Number(req.query.delayReceivablesDays || 0));
    const extraIncome = Number(req.query.extraIncome || 0);
    const extraExpense = Number(req.query.extraExpense || 0);

    const today = new Date().toISOString().slice(0, 10);
    const accounts = db
      .prepare('SELECT id FROM accounts WHERE profile_type = ? AND is_active = 1')
      .all(profileType) as Array<{id: number}>;
    let running = accounts.reduce((s, a) => s + computeAccountBalance(db, a.id), 0) + extraIncome - extraExpense;

    const endDate = addDays(today, days);
    const pendingTxs = db
      .prepare(
        "SELECT type, amount, paid_amount, due_date FROM transactions WHERE profile_type = ? AND status IN ('pending','overdue','partial') AND due_date <= ?",
      )
      .all(profileType, endDate) as Array<{type: string; amount: number; paid_amount: number; due_date: string}>;

    const dailyMap = new Map<string, {inflow: number; outflow: number}>();
    for (const tx of pendingTxs) {
      const rem = Math.max(0, tx.amount - tx.paid_amount);
      let effectiveDate = tx.due_date < today ? today : tx.due_date;
      if (tx.type === 'income' && delayReceivablesDays > 0) {
        effectiveDate = addDays(effectiveDate, delayReceivablesDays);
      }
      if (effectiveDate > endDate) continue;
      const cur = dailyMap.get(effectiveDate) || {inflow: 0, outflow: 0};
      if (tx.type === 'income') cur.inflow += rem;
      else cur.outflow += rem;
      dailyMap.set(effectiveDate, cur);
    }

    if (includeRecurrences) {
      const rules = db
        .prepare('SELECT type, amount, frequency, next_due_date FROM recurrences WHERE profile_type = ? AND is_active = 1')
        .all(profileType) as Array<{type: string; amount: number; frequency: string; next_due_date: string}>;
      for (const r of rules) {
        let cursor = r.next_due_date;
        let safety = 0;
        while (cursor <= endDate && safety < 20) {
          safety++;
          let eff = cursor < today ? today : cursor;
          if (r.type === 'income' && delayReceivablesDays > 0) eff = addDays(eff, delayReceivablesDays);
          if (eff <= endDate) {
            const cur = dailyMap.get(eff) || {inflow: 0, outflow: 0};
            if (r.type === 'income') cur.inflow += r.amount;
            else cur.outflow += r.amount;
            dailyMap.set(eff, cur);
          }
          const step = r.frequency === 'weekly' ? 7 : r.frequency === 'quarterly' ? 90 : r.frequency === 'yearly' ? 365 : 30;
          cursor = addDays(cursor, step);
        }
      }
    }

    const timeline: Array<{date: string; inflow: number; outflow: number; balance: number}> = [];
    for (let i = 0; i <= days; i++) {
      const d = addDays(today, i);
      const dayItem = dailyMap.get(d) || {inflow: 0, outflow: 0};
      running = Number((running + dayItem.inflow - dayItem.outflow).toFixed(2));
      timeline.push({
        date: d,
        inflow: Number(dayItem.inflow.toFixed(2)),
        outflow: Number(dayItem.outflow.toFixed(2)),
        balance: running,
      });
    }

    res.json({timeline, endingBalance: running});
  });

  // Month-over-Month vs 3M average
  router.get('/analytics/mom', auth, requirePermission('analytics', 'view'), (req, res) => {
    const profileType = getProfileFromReq(req);
    const month = String(req.query.month || new Date().toISOString().slice(0, 7));

    const dt = new Date(`${month}-01T12:00:00Z`);
    const prevMonths: string[] = [];
    for (let i = 1; i <= 3; i++) {
      const d = new Date(dt);
      d.setUTCMonth(d.getUTCMonth() - i);
      prevMonths.push(d.toISOString().slice(0, 7));
    }

    const cats = db
      .prepare("SELECT id, name, type FROM categories WHERE profile_type = ? AND is_active = 1 ORDER BY code ASC")
      .all(profileType) as Array<{id: number; name: string; type: string}>;

    const rows = cats.map((c) => {
      const curr = (
        db
          .prepare(
            "SELECT COALESCE(SUM(amount), 0) as s FROM transactions WHERE profile_type = ? AND category_id = ? AND status != 'cancelled' AND substr(competence_date, 1, 7) = ?",
          )
          .get(profileType, c.id, month) as {s: number}
      ).s;
      const prev1 = (
        db
          .prepare(
            "SELECT COALESCE(SUM(amount), 0) as s FROM transactions WHERE profile_type = ? AND category_id = ? AND status != 'cancelled' AND substr(competence_date, 1, 7) = ?",
          )
          .get(profileType, c.id, prevMonths[0]) as {s: number}
      ).s;
      const sum3 = (
        db
          .prepare(
            `SELECT COALESCE(SUM(amount), 0) as s FROM transactions WHERE profile_type = ? AND category_id = ? AND status != 'cancelled' AND substr(competence_date, 1, 7) IN (?, ?, ?)`,
          )
          .get(profileType, c.id, ...prevMonths) as {s: number}
      ).s;
      const avg3 = Number((sum3 / 3).toFixed(2));
      const momPct = prev1 > 0 ? Number((((curr - prev1) / prev1) * 100).toFixed(1)) : null;
      return {
        category_id: c.id,
        category_name: c.name,
        type: c.type,
        current: Number(curr.toFixed(2)),
        previous: Number(prev1.toFixed(2)),
        avg3,
        momPct,
      };
    });

    res.json({month, prevMonths, rows: rows.filter((r) => r.current > 0 || r.previous > 0 || r.avg3 > 0)});
  });

  // ---------------- BUDGETS ----------------
  router.get('/budgets', auth, requirePermission('analytics', 'view'), (req, res) => {
    const profileType = getProfileFromReq(req);
    const month = String(req.query.month || new Date().toISOString().slice(0, 7));
    const rows = db
      .prepare(
        `SELECT b.*, c.name as category_name, cc.name as cost_center_name,
                (SELECT COALESCE(SUM(t.amount), 0)
                 FROM transactions t
                 WHERE t.profile_type = b.profile_type
                   AND t.type = 'expense'
                   AND t.status != 'cancelled'
                   AND substr(t.competence_date, 1, 7) = b.month
                   AND (b.category_id IS NULL OR t.category_id = b.category_id)
                   AND (b.cost_center_id IS NULL OR t.cost_center_id = b.cost_center_id)) as actual_amount
         FROM budgets b
         LEFT JOIN categories c ON c.id = b.category_id
         LEFT JOIN cost_centers cc ON cc.id = b.cost_center_id
         WHERE b.profile_type = ? AND b.month = ?`,
      )
      .all(profileType, month);
    res.json(rows);
  });

  router.post('/budgets', auth, requirePermission('analytics', 'edit'), (req: AuthenticatedRequest, res) => {
    const profileType = getProfileFromReq(req);
    const {month, category_id, cost_center_id, amount} = req.body || {};
    const amt = Number(amount);
    if (!month || !(amt > 0)) {
      res.status(400).json({error: 'Mês e valor positivo do orçamento são obrigatórios.'});
      return;
    }
    const info = db
      .prepare(
        'INSERT INTO budgets (profile_type, month, category_id, cost_center_id, amount) VALUES (?, ?, ?, ?, ?)',
      )
      .run(
        profileType,
        String(month).slice(0, 7),
        category_id ? Number(category_id) : null,
        cost_center_id ? Number(cost_center_id) : null,
        amt,
      );
    logAudit(db, req.user!, 'create', 'budget', Number(info.lastInsertRowid), `Orçamento ${month} criado`, profileType);
    res.status(201).json({id: Number(info.lastInsertRowid)});
  });

  router.post('/budgets/copy', auth, requirePermission('analytics', 'edit'), (req: AuthenticatedRequest, res) => {
    const profileType = getProfileFromReq(req);
    const {from_month, to_month} = req.body || {};
    if (!from_month || !to_month) {
      res.status(400).json({error: 'Informe mês de origem e destino.'});
      return;
    }
    const source = db
      .prepare('SELECT category_id, cost_center_id, amount FROM budgets WHERE profile_type = ? AND month = ?')
      .all(profileType, String(from_month)) as Array<{
      category_id: number | null;
      cost_center_id: number | null;
      amount: number;
    }>;
    db.transaction(() => {
      db.prepare('DELETE FROM budgets WHERE profile_type = ? AND month = ?').run(profileType, String(to_month));
      for (const b of source) {
        db.prepare(
          'INSERT INTO budgets (profile_type, month, category_id, cost_center_id, amount) VALUES (?, ?, ?, ?, ?)',
        ).run(profileType, String(to_month), b.category_id, b.cost_center_id, b.amount);
      }
    })();
    logAudit(db, req.user!, 'copy', 'budget', null, `Orçamento copiado de ${from_month} para ${to_month}`, profileType);
    res.json({copied: source.length});
  });

  router.delete('/budgets/:id', auth, requirePermission('analytics', 'edit'), (req, res) => {
    const profileType = getProfileFromReq(req);
    db.prepare('DELETE FROM budgets WHERE id = ? AND profile_type = ?').run(Number(req.params.id), profileType);
    res.json({ok: true});
  });

  // AI Financial Advisor
  router.post('/analytics/ask-ai', auth, requirePermission('analytics', 'view'), async (req, res) => {
    const profileType = getProfileFromReq(req);
    const {question} = req.body || {};
    try {
      const month = new Date().toISOString().slice(0, 7);
      const summary = db
        .prepare(
          `SELECT type, status, COUNT(*) as count, COALESCE(SUM(amount), 0) as total
           FROM transactions WHERE profile_type = ? AND status != 'cancelled'
           GROUP BY type, status`,
        )
        .all(profileType);
      const byCategory = db
        .prepare(
          `SELECT COALESCE(c.name, 'Outros') as category, t.type, COALESCE(SUM(t.amount), 0) as total
           FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
           WHERE t.profile_type = ? AND t.status != 'cancelled' AND substr(t.competence_date, 1, 7) = ?
           GROUP BY category, t.type`,
        )
        .all(profileType, month);
      const answer = await runHybridAi({
        mode: 'advisor',
        question: String(question || 'Resuma a saúde financeira e os principais pontos de atenção.'),
        contextJson: JSON.stringify({profileType, month, summary, byCategory}),
      });
      res.json(answer);
    } catch (err) {
      res.status(502).json({error: err instanceof Error ? err.message : 'Erro ao consultar IA.'});
    }
  });

  // ---------------- REPORTS, DRE, COMMISSIONS, IR, DOUBLE-ENTRY ACCOUNTING ----------------
  function buildDre(profileFilter: 'business' | 'personal' | 'consolidated', from: string, to: string, regime: 'competencia' | 'caixa', costCenterId: number | null) {
    const dateCol = regime === 'caixa' ? 't.paid_date' : 't.competence_date';
    const clauses = ["t.status != 'cancelled'", `${dateCol} IS NOT NULL`, `${dateCol} >= ?`, `${dateCol} <= ?`];
    const params: unknown[] = [from, to];

    if (profileFilter !== 'consolidated') {
      clauses.push('t.profile_type = ?');
      params.push(profileFilter);
    }
    if (regime === 'caixa') {
      clauses.push("t.status = 'paid'");
    }
    if (costCenterId) {
      clauses.push('t.cost_center_id = ?');
      params.push(costCenterId);
    }

    const txs = db
      .prepare(
        `SELECT t.*, c.name as category_name, c.code as category_code, c.dre_group, c.accounting_code as cat_acc_code,
                a.name as account_name, a.accounting_code as acc_code,
                ct.name as contact_name, ct.document as contact_document
         FROM transactions t
         LEFT JOIN categories c ON c.id = t.category_id
         LEFT JOIN accounts a ON a.id = t.account_id
         LEFT JOIN contacts ct ON ct.id = t.contact_id
         WHERE ${clauses.join(' AND ')}
         ORDER BY ${dateCol} ASC, t.id ASC`,
      )
      .all(...params) as Array<{
      id: number;
      profile_type: string;
      type: string;
      description: string;
      amount: number;
      paid_amount: number;
      competence_date: string;
      paid_date: string | null;
      due_date: string;
      status: string;
      document_number: string;
      category_name: string | null;
      category_code: string | null;
      dre_group: string | null;
      cat_acc_code: string | null;
      account_name: string | null;
      acc_code: string | null;
      contact_name: string | null;
      contact_document: string | null;
    }>;

    const groups: Record<string, number> = {
      receita_bruta: 0,
      deducoes: 0,
      custos_variaveis: 0,
      despesas_operacionais: 0,
      receitas_financeiras: 0,
      despesas_financeiras: 0,
      impostos_lucro: 0,
    };

    for (const t of txs) {
      const val = regime === 'caixa' && t.paid_amount > 0 ? t.paid_amount : t.amount;
      const grp = t.dre_group || (t.type === 'income' ? 'receita_bruta' : 'despesas_operacionais');
      groups[grp] = Number(((groups[grp] || 0) + val).toFixed(2));
    }

    const receitaLiquida = Number((groups.receita_bruta - groups.deducoes).toFixed(2));
    const lucroBruto = Number((receitaLiquida - groups.custos_variaveis).toFixed(2));
    const resultadoOperacional = Number((lucroBruto - groups.despesas_operacionais).toFixed(2));
    const resultadoFinanceiro = Number((groups.receitas_financeiras - groups.despesas_financeiras).toFixed(2));
    const lucroLiquido = Number((resultadoOperacional + resultadoFinanceiro - groups.impostos_lucro).toFixed(2));

    return {
      groups,
      summary: {
        receitaBruta: groups.receita_bruta,
        deducoes: groups.deducoes,
        receitaLiquida,
        custosVariaveis: groups.custos_variaveis,
        lucroBruto,
        despesasOperacionais: groups.despesas_operacionais,
        resultadoOperacional,
        resultadoFinanceiro,
        impostosLucro: groups.impostos_lucro,
        lucroLiquido,
      },
      transactions: txs,
    };
  }

  router.get('/reports/dre', auth, requirePermission('reports', 'view'), (req, res) => {
    const profileType = getProfileFromReq(req);
    const scope = req.query.scope === 'consolidated' ? 'consolidated' : profileType;
    const regime = req.query.regime === 'caixa' ? 'caixa' : 'competencia';
    const year = new Date().getFullYear();
    const from = String(req.query.from || `${year}-01-01`);
    const to = String(req.query.to || `${year}-12-31`);
    const costCenterId = req.query.cost_center_id ? Number(req.query.cost_center_id) : null;

    const dre = buildDre(scope, from, to, regime, costCenterId);

    // Commissions (PDV + Commercial Orders)
    const posComms = db
      .prepare(
        `SELECT seller_name, COUNT(*) as count, COALESCE(SUM(total), 0) as sales_total,
                COALESCE(SUM(total * commission_rate / 100.0), 0) as commission_total
         FROM pos_sales
         WHERE status != 'cancelled' AND date(created_at) >= date(?) AND date(created_at) <= date(?)
         GROUP BY seller_name`,
      )
      .all(from, to) as Array<{seller_name: string; count: number; sales_total: number; commission_total: number}>;

    const ordComms = db
      .prepare(
        `SELECT seller_name, COUNT(*) as count, COALESCE(SUM(total), 0) as sales_total,
                COALESCE(SUM(total * commission_rate / 100.0), 0) as commission_total
         FROM commercial_orders
         WHERE status = 'invoiced' AND order_type IN ('PV','OS') AND issue_date >= ? AND issue_date <= ?
         GROUP BY seller_name`,
      )
      .all(from, to) as Array<{seller_name: string; count: number; sales_total: number; commission_total: number}>;

    const commMap = new Map<string, {seller: string; posSales: number; commercialSales: number; totalCommission: number}>();
    for (const p of posComms) {
      const k = p.seller_name || 'Sem vendedor';
      const cur = commMap.get(k) || {seller: k, posSales: 0, commercialSales: 0, totalCommission: 0};
      cur.posSales += p.sales_total;
      cur.totalCommission += p.commission_total;
      commMap.set(k, cur);
    }
    for (const o of ordComms) {
      const k = o.seller_name || 'Sem vendedor';
      const cur = commMap.get(k) || {seller: k, posSales: 0, commercialSales: 0, totalCommission: 0};
      cur.commercialSales += o.sales_total;
      cur.totalCommission += o.commission_total;
      commMap.set(k, cur);
    }

    res.json({
      ...dre,
      commissions: Array.from(commMap.values()),
      irSummary: {
        totalRendimentosTributaveis: dre.summary.receitaBruta,
        totalDespesasDedutiveis: Number((dre.summary.custosVariaveis + dre.summary.despesasOperacionais).toFixed(2)),
        resultadoLiquidoBase: dre.summary.lucroLiquido,
      },
    });
  });

  // Double-entry Accounting Export (CSV Lote Contábil & 5-sheet XLSX)
  router.get('/reports/export-accounting', auth, requirePermission('reports', 'view'), (req, res) => {
    const profileType = getProfileFromReq(req);
    const scope = req.query.scope === 'consolidated' ? 'consolidated' : profileType;
    const format = String(req.query.format || 'csv');
    const year = new Date().getFullYear();
    const from = String(req.query.from || `${year}-01-01`);
    const to = String(req.query.to || `${year}-12-31`);

    const dre = buildDre(scope, from, to, 'competencia', null);

    const transfersClause = scope === 'consolidated' ? '' : 'AND tr.profile_type = ?';
    const transfersParams = scope === 'consolidated' ? [from, to] : [from, to, scope];
    const transfers = db
      .prepare(
        `SELECT tr.*, a1.name as from_name, a1.accounting_code as from_code, a2.name as to_name, a2.accounting_code as to_code
         FROM transfers tr
         JOIN accounts a1 ON a1.id = tr.from_account_id
         JOIN accounts a2 ON a2.id = tr.to_account_id
         WHERE tr.date >= ? AND tr.date <= ? ${transfersClause}
         ORDER BY tr.date ASC`,
      )
      .all(...transfersParams) as Array<{
      id: number;
      date: string;
      amount: number;
      description: string;
      from_name: string;
      from_code: string;
      to_name: string;
      to_code: string;
    }>;

    // Build Double-Entry Journal (Partida Dobrada)
    const journal: Array<Record<string, unknown>> = [];
    for (const t of dre.transactions) {
      const bankAccCode = t.acc_code || (t.account_name ? `1.1.1 (${t.account_name})` : '1.1.1.01');
      const catAccCode = t.cat_acc_code || t.category_code || (t.type === 'income' ? '3.1.1.01' : '4.1.1.01');
      const debitAccount = t.type === 'income' ? bankAccCode : catAccCode;
      const creditAccount = t.type === 'income' ? catAccCode : bankAccCode;
      journal.push({
        Data: t.competence_date,
        Conta_Debito: debitAccount,
        Conta_Credito: creditAccount,
        Valor: Number(t.amount.toFixed(2)),
        Documento_NF: t.document_number || `TX-${t.id}`,
        Contraparte: t.contact_name || '',
        CPF_CNPJ: t.contact_document || '',
        Historico: t.description,
        Status: t.status,
      });
    }
    for (const tr of transfers) {
      journal.push({
        Data: tr.date,
        Conta_Debito: tr.to_code || `1.1.1 (${tr.to_name})`,
        Conta_Credito: tr.from_code || `1.1.1 (${tr.from_name})`,
        Valor: Number(tr.amount.toFixed(2)),
        Documento_NF: `TRF-${tr.id}`,
        Contraparte: 'Transferência Interna',
        CPF_CNPJ: '',
        Historico: tr.description,
        Status: 'paid',
      });
    }

    if (format === 'csv') {
      const ws = XLSX.utils.json_to_sheet(journal);
      const csv = XLSX.utils.sheet_to_csv(ws, {FS: ';'});
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="lote_contabil_${from}_${to}.csv"`);
      res.send(csv);
      return;
    }

    // 5-sheet Excel Contábil
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(journal), 'Diario');

    // Razão por Conta
    const ledgerMap = new Map<string, {Conta: string; Debitos: number; Creditos: number}>();
    for (const j of journal) {
      const dKey = String(j.Conta_Debito);
      const cKey = String(j.Conta_Credito);
      const val = Number(j.Valor);
      const dObj = ledgerMap.get(dKey) || {Conta: dKey, Debitos: 0, Creditos: 0};
      dObj.Debitos = Number((dObj.Debitos + val).toFixed(2));
      ledgerMap.set(dKey, dObj);
      const cObj = ledgerMap.get(cKey) || {Conta: cKey, Debitos: 0, Creditos: 0};
      cObj.Creditos = Number((cObj.Creditos + val).toFixed(2));
      ledgerMap.set(cKey, cObj);
    }
    const ledgerRows = Array.from(ledgerMap.values()).map((r) => ({
      ...r,
      Saldo_Liquido: Number((r.Debitos - r.Creditos).toFixed(2)),
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(ledgerRows), 'Razao_Contas');

    const dreRows = Object.entries(dre.summary).map(([Linha, Valor]) => ({Linha, Valor}));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(dreRows), 'DRE');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(ledgerRows), 'Balancete');
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(
        dre.transactions.map((t) => ({
          Data: t.competence_date,
          Vencimento: t.due_date,
          Tipo: t.type,
          Descricao: t.description,
          Categoria: t.category_name || '',
          Conta: t.account_name || '',
          Valor: t.amount,
          Status: t.status,
        })),
      ),
      'Extrato',
    );

    const buf = XLSX.write(wb, {type: 'buffer', bookType: 'xlsx'});
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="contabil_caixafacil_${from}_${to}.xlsx"`);
    res.send(buf);
  });

  // ---------------- ACCOUNTING PERIOD LOCKS (HTTP 423) ----------------
  router.get('/accounting-locks', auth, requirePermission('reports', 'view'), (req, res) => {
    const profileType = getProfileFromReq(req);
    const rows = db
      .prepare('SELECT * FROM accounting_locks WHERE profile_type = ? ORDER BY month DESC')
      .all(profileType);
    res.json(rows);
  });

  router.post('/accounting-locks', auth, requirePermission('reports', 'edit'), (req: AuthenticatedRequest, res) => {
    const profileType = getProfileFromReq(req);
    const month = String(req.body?.month || '').slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(month)) {
      res.status(400).json({error: 'Informe o mês no formato YYYY-MM.'});
      return;
    }
    db.prepare(
      'INSERT INTO accounting_locks (profile_type, month, locked_by) VALUES (?, ?, ?) ON CONFLICT(profile_type, month) DO NOTHING',
    ).run(profileType, month, req.user!.name);
    logAudit(db, req.user!, 'lock_period', 'accounting_lock', month, `Competência ${month} travada`, profileType);
    res.status(201).json({ok: true, month});
  });

  router.delete('/accounting-locks/:month', auth, requirePermission('reports', 'edit'), (req: AuthenticatedRequest, res) => {
    const profileType = getProfileFromReq(req);
    const month = String(req.params.month).slice(0, 7);
    db.prepare('DELETE FROM accounting_locks WHERE profile_type = ? AND month = ?').run(profileType, month);
    logAudit(db, req.user!, 'unlock_period', 'accounting_lock', month, `Competência ${month} destravada`, profileType);
    res.json({ok: true});
  });

  return router;
}
