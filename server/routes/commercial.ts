import crypto from 'node:crypto';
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

export function createCommercialRouter(db: Database.Database): Router {
  const router = express.Router();
  const auth = authenticateMiddleware(db);

  // ---------------- PRODUCTS & STOCK (KARDEX) ----------------
  router.get('/products', auth, requirePermission('commercial', 'view'), (_req, res) => {
    const rows = db
      .prepare(
        `SELECT p.*, ct.name as supplier_name
         FROM products p
         LEFT JOIN contacts ct ON ct.id = p.default_supplier_id
         WHERE p.profile_type = 'business'
         ORDER BY p.name ASC`,
      )
      .all();
    res.json(rows);
  });

  router.post('/products', auth, requirePermission('commercial', 'edit'), (req: AuthenticatedRequest, res) => {
    const {
      type,
      sku,
      name,
      ncm,
      unit,
      cost_price,
      retail_price,
      wholesale_price,
      current_stock,
      min_stock,
      batch_code,
      expiry_date,
      default_supplier_id,
      is_active,
    } = req.body || {};
    if (!name) {
      res.status(400).json({error: 'Nome do produto/serviço é obrigatório.'});
      return;
    }
    const initStock = Number(current_stock || 0);
    const cost = Number(cost_price || 0);
    const prodId = db.transaction(() => {
      const info = db
        .prepare(
          `INSERT INTO products (
            profile_type, type, sku, name, ncm, unit, cost_price, retail_price, wholesale_price,
            current_stock, min_stock, batch_code, expiry_date, default_supplier_id, is_active
          ) VALUES ('business', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          type === 'service' ? 'service' : 'product',
          String(sku || ''),
          String(name).trim(),
          String(ncm || ''),
          String(unit || 'UN'),
          cost,
          Number(retail_price || 0),
          Number(wholesale_price || retail_price || 0),
          initStock,
          Number(min_stock || 0),
          String(batch_code || ''),
          expiry_date || null,
          default_supplier_id ? Number(default_supplier_id) : null,
          is_active === 0 ? 0 : 1,
        );
      const id = Number(info.lastInsertRowid);
      if (initStock !== 0 && type !== 'service') {
        db.prepare(
          `INSERT INTO stock_movements (profile_type, product_id, type, quantity, unit_cost, balance_after, reason, reference_type, user_id)
           VALUES ('business', ?, 'in', ?, ?, ?, 'Saldo inicial', 'initial', ?)`,
        ).run(id, initStock, cost, initStock, req.user!.id);
      }
      return id;
    })();
    logAudit(db, req.user!, 'create', 'product', prodId, `Produto "${name}" cadastrado`, 'business');
    res.status(201).json({id: prodId});
  });

  router.put('/products/:id', auth, requirePermission('commercial', 'edit'), (req: AuthenticatedRequest, res) => {
    const id = Number(req.params.id);
    const {
      type,
      sku,
      name,
      ncm,
      unit,
      cost_price,
      retail_price,
      wholesale_price,
      min_stock,
      batch_code,
      expiry_date,
      default_supplier_id,
      is_active,
    } = req.body || {};
    db.prepare(
      `UPDATE products
       SET type = COALESCE(?, type),
           sku = COALESCE(?, sku),
           name = COALESCE(?, name),
           ncm = COALESCE(?, ncm),
           unit = COALESCE(?, unit),
           cost_price = COALESCE(?, cost_price),
           retail_price = COALESCE(?, retail_price),
           wholesale_price = COALESCE(?, wholesale_price),
           min_stock = COALESCE(?, min_stock),
           batch_code = COALESCE(?, batch_code),
           expiry_date = ?,
           default_supplier_id = ?,
           is_active = COALESCE(?, is_active)
       WHERE id = ? AND profile_type = 'business'`,
    ).run(
      type ?? null,
      sku ?? null,
      name ?? null,
      ncm ?? null,
      unit ?? null,
      cost_price !== undefined ? Number(cost_price) : null,
      retail_price !== undefined ? Number(retail_price) : null,
      wholesale_price !== undefined ? Number(wholesale_price) : null,
      min_stock !== undefined ? Number(min_stock) : null,
      batch_code ?? null,
      expiry_date || null,
      default_supplier_id ? Number(default_supplier_id) : null,
      is_active !== undefined ? (is_active ? 1 : 0) : null,
      id,
    );
    logAudit(db, req.user!, 'update', 'product', id, `Produto #${id} atualizado`, 'business');
    res.json({ok: true});
  });

  router.delete('/products/:id', auth, requirePermission('commercial', 'edit'), (req: AuthenticatedRequest, res) => {
    const id = Number(req.params.id);
    db.prepare("DELETE FROM products WHERE id = ? AND profile_type = 'business'").run(id);
    logAudit(db, req.user!, 'delete', 'product', id, `Produto #${id} excluído`, 'business');
    res.json({ok: true});
  });

  // Manual Stock Movement
  router.post('/products/:id/movement', auth, requirePermission('commercial', 'edit'), (req: AuthenticatedRequest, res) => {
    const productId = Number(req.params.id);
    const {type, quantity, unit_cost, reason} = req.body || {};
    const qty = Number(quantity);
    if (!['in', 'out', 'adjustment'].includes(type) || !(qty > 0)) {
      res.status(400).json({error: 'Tipo (in/out/adjustment) e quantidade positiva são obrigatórios.'});
      return;
    }

    const result = db.transaction(() => {
      const prod = db
        .prepare('SELECT id, name, current_stock, cost_price FROM products WHERE id = ?')
        .get(productId) as {id: number; name: string; current_stock: number; cost_price: number} | undefined;
      if (!prod) throw new Error('Produto não encontrado.');

      let newBalance = prod.current_stock;
      if (type === 'in') newBalance = Number((prod.current_stock + qty).toFixed(4));
      else if (type === 'out') newBalance = Number((prod.current_stock - qty).toFixed(4));
      else newBalance = Number(qty.toFixed(4));

      const cost = unit_cost !== undefined ? Number(unit_cost) : prod.cost_price;
      let newCost = prod.cost_price;
      if (type === 'in' && newBalance > 0 && cost > 0) {
        const oldVal = Math.max(0, prod.current_stock) * prod.cost_price;
        newCost = Number(((oldVal + qty * cost) / (Math.max(0, prod.current_stock) + qty)).toFixed(4));
      }

      db.prepare('UPDATE products SET current_stock = ?, cost_price = ? WHERE id = ?').run(
        newBalance,
        newCost,
        productId,
      );
      db.prepare(
        `INSERT INTO stock_movements (profile_type, product_id, type, quantity, unit_cost, balance_after, reason, reference_type, user_id)
         VALUES ('business', ?, ?, ?, ?, ?, ?, 'manual', ?)`,
      ).run(productId, type, qty, cost, newBalance, String(reason || 'Movimentação manual'), req.user!.id);
      return {balance: newBalance, cost: newCost, name: prod.name};
    })();

    logAudit(
      db,
      req.user!,
      'stock_movement',
      'product',
      productId,
      `Kardex (${type}) ${qty} un em "${result.name}"`,
      'business',
    );
    res.json(result);
  });

  // Paginated Kardex
  router.get('/products/:id/kardex', auth, requirePermission('commercial', 'view'), (req, res) => {
    const productId = Number(req.params.id);
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(100, Math.max(5, Number(req.query.limit || 20)));
    const offset = (page - 1) * limit;

    const total = (
      db.prepare('SELECT COUNT(*) as c FROM stock_movements WHERE product_id = ?').get(productId) as {c: number}
    ).c;
    const rows = db
      .prepare(
        `SELECT m.*, u.name as user_name
         FROM stock_movements m
         LEFT JOIN users u ON u.id = m.user_id
         WHERE m.product_id = ?
         ORDER BY m.id DESC
         LIMIT ? OFFSET ?`,
      )
      .all(productId, limit, offset);
    res.json({rows, total, page, totalPages: Math.max(1, Math.ceil(total / limit))});
  });

  // Batch physical inventory
  router.post('/products/inventory', auth, requirePermission('commercial', 'edit'), (req: AuthenticatedRequest, res) => {
    const {items, reason} = req.body || {};
    if (!Array.isArray(items) || items.length === 0) {
      res.status(400).json({error: 'Nenhum item informado para inventário.'});
      return;
    }

    const adjusted = db.transaction(() => {
      let count = 0;
      for (const it of items) {
        const pid = Number(it.product_id);
        const counted = Number(it.counted_stock);
        const prod = db
          .prepare('SELECT id, current_stock, cost_price FROM products WHERE id = ?')
          .get(pid) as {id: number; current_stock: number; cost_price: number} | undefined;
        if (!prod || Math.abs(prod.current_stock - counted) < 0.0001) continue;
        const diff = Number((counted - prod.current_stock).toFixed(4));
        db.prepare('UPDATE products SET current_stock = ? WHERE id = ?').run(counted, pid);
        db.prepare(
          `INSERT INTO stock_movements (profile_type, product_id, type, quantity, unit_cost, balance_after, reason, reference_type, user_id)
           VALUES ('business', ?, 'adjustment', ?, ?, ?, ?, 'inventory', ?)`,
        ).run(pid, Math.abs(diff), prod.cost_price, counted, String(reason || 'Inventário físico em lote'), req.user!.id);
        count++;
      }
      return count;
    })();

    logAudit(db, req.user!, 'inventory', 'product', null, `Inventário físico ajustou ${adjusted} produtos`, 'business');
    res.json({adjusted});
  });

  // 1-click Replenishment Purchase Order (PC) for low stock items
  router.post('/products/replenish-po', auth, requirePermission('commercial', 'edit'), (req: AuthenticatedRequest, res) => {
    const lowItems = db
      .prepare(
        "SELECT * FROM products WHERE profile_type = 'business' AND type = 'product' AND is_active = 1 AND current_stock <= min_stock AND min_stock > 0",
      )
      .all() as Array<{
      id: number;
      name: string;
      current_stock: number;
      min_stock: number;
      cost_price: number;
      default_supplier_id: number | null;
    }>;

    if (lowItems.length === 0) {
      res.status(400).json({error: 'Nenhum produto abaixo do estoque mínimo.'});
      return;
    }

    // Group by default supplier
    const bySupplier = new Map<number | null, typeof lowItems>();
    for (const item of lowItems) {
      const key = item.default_supplier_id ?? null;
      const arr = bySupplier.get(key) || [];
      arr.push(item);
      bySupplier.set(key, arr);
    }

    const orderIds = db.transaction(() => {
      const created: number[] = [];
      for (const [supplierId, items] of bySupplier.entries()) {
        const orderNum = `PC-${Date.now().toString().slice(-6)}-${created.length + 1}`;
        const today = new Date().toISOString().slice(0, 10);
        let total = 0;
        const orderItems = items.map((it) => {
          const qty = Math.max(1, Math.ceil(it.min_stock * 2 - it.current_stock));
          const lineTotal = Number((qty * it.cost_price).toFixed(2));
          total += lineTotal;
          return {product_id: it.id, description: it.name, quantity: qty, unit_price: it.cost_price, total: lineTotal};
        });
        const info = db
          .prepare(
            `INSERT INTO commercial_orders (
              profile_type, order_type, order_number, contact_id, price_tier, status, issue_date, discount, total, notes
            ) VALUES ('business', 'PC', ?, ?, 'retail', 'draft', ?, 0, ?, 'Gerado automaticamente para reposição de estoque mínimo')`,
          )
          .run(orderNum, supplierId, today, Number(total.toFixed(2)));
        const oid = Number(info.lastInsertRowid);
        for (const oi of orderItems) {
          db.prepare(
            'INSERT INTO commercial_order_items (order_id, product_id, description, quantity, unit_price, total) VALUES (?, ?, ?, ?, ?, ?)',
          ).run(oid, oi.product_id, oi.description, oi.quantity, oi.unit_price, oi.total);
        }
        created.push(oid);
      }
      return created;
    })();

    logAudit(db, req.user!, 'replenish_po', 'commercial_order', orderIds[0], `${orderIds.length} Pedido(s) de Compra de reposição gerados`, 'business');
    res.status(201).json({orderIds});
  });

  // ---------------- COMMERCIAL ORDERS (ORC, PV, PC, OS) ----------------
  router.get('/orders', auth, requirePermission('commercial', 'view'), (req, res) => {
    const orderType = req.query.order_type ? String(req.query.order_type) : null;
    const clauses = ["o.profile_type = 'business'"];
    const params: unknown[] = [];
    if (orderType && orderType !== 'all') {
      clauses.push('o.order_type = ?');
      params.push(orderType);
    }

    const rows = db
      .prepare(
        `SELECT o.*, ct.name as contact_name, ct.document as contact_document, ct.phone as contact_phone, ct.address as contact_address
         FROM commercial_orders o
         LEFT JOIN contacts ct ON ct.id = o.contact_id
         WHERE ${clauses.join(' AND ')}
         ORDER BY o.id DESC
         LIMIT 300`,
      )
      .all(...params) as Array<Record<string, unknown> & {id: number}>;

    const itemStmt = db.prepare(
      `SELECT i.*, p.sku, p.unit, p.type as product_type
       FROM commercial_order_items i
       LEFT JOIN products p ON p.id = i.product_id
       WHERE i.order_id = ?`,
    );
    res.json(rows.map((o) => ({...o, items: itemStmt.all(o.id)})));
  });

  router.post('/orders', auth, requirePermission('commercial', 'edit'), (req: AuthenticatedRequest, res) => {
    const {
      order_type,
      contact_id,
      seller_name,
      commission_rate,
      price_tier,
      issue_date,
      valid_until,
      discount,
      notes,
      items,
    } = req.body || {};
    if (!['ORC', 'PV', 'PC', 'OS'].includes(order_type) || !Array.isArray(items) || items.length === 0) {
      res.status(400).json({error: 'Tipo de pedido (ORC/PV/PC/OS) e ao menos 1 item são obrigatórios.'});
      return;
    }

    const disc = Math.max(0, Number(discount || 0));
    let subtotal = 0;
    const cleanItems = items.map((it: {product_id?: number; description?: string; quantity?: number; unit_price?: number}) => {
      const qty = Math.max(0.001, Number(it.quantity || 1));
      const price = Math.max(0, Number(it.unit_price || 0));
      const lineTotal = Number((qty * price).toFixed(2));
      subtotal += lineTotal;
      return {
        product_id: it.product_id ? Number(it.product_id) : null,
        description: String(it.description || 'Item'),
        quantity: qty,
        unit_price: price,
        total: lineTotal,
      };
    });
    const total = Math.max(0, Number((subtotal - disc).toFixed(2)));
    const orderNum = `${order_type}-${Date.now().toString().slice(-6)}`;

    const oid = db.transaction(() => {
      const info = db
        .prepare(
          `INSERT INTO commercial_orders (
            profile_type, order_type, order_number, contact_id, seller_name, commission_rate,
            price_tier, status, issue_date, valid_until, discount, total, notes
          ) VALUES ('business', ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?)`,
        )
        .run(
          order_type,
          orderNum,
          contact_id ? Number(contact_id) : null,
          String(seller_name || req.user!.name),
          Number(commission_rate || 0),
          price_tier === 'wholesale' ? 'wholesale' : 'retail',
          String(issue_date || new Date().toISOString().slice(0, 10)),
          valid_until || null,
          disc,
          total,
          String(notes || ''),
        );
      const id = Number(info.lastInsertRowid);
      for (const ci of cleanItems) {
        db.prepare(
          'INSERT INTO commercial_order_items (order_id, product_id, description, quantity, unit_price, total) VALUES (?, ?, ?, ?, ?, ?)',
        ).run(id, ci.product_id, ci.description, ci.quantity, ci.unit_price, ci.total);
      }
      return id;
    })();

    logAudit(db, req.user!, 'create', 'commercial_order', oid, `${orderNum} criado (R$ ${total.toFixed(2)})`, 'business');
    res.status(201).json({id: oid, order_number: orderNum});
  });

  // Convert ORC -> PV or OS in 1 click
  router.post('/orders/:id/convert', auth, requirePermission('commercial', 'edit'), (req: AuthenticatedRequest, res) => {
    const id = Number(req.params.id);
    const targetType = req.body?.target_type === 'OS' ? 'OS' : 'PV';
    const order = db.prepare('SELECT * FROM commercial_orders WHERE id = ?').get(id) as
      | {id: number; order_type: string; order_number: string}
      | undefined;
    if (!order || order.order_type !== 'ORC') {
      res.status(400).json({error: 'Somente Orçamentos (ORC) podem ser convertidos.'});
      return;
    }
    const newNumber = `${targetType}-${Date.now().toString().slice(-6)}`;
    db.prepare("UPDATE commercial_orders SET order_type = ?, order_number = ?, status = 'approved' WHERE id = ?").run(
      targetType,
      newNumber,
      id,
    );
    logAudit(db, req.user!, 'convert', 'commercial_order', id, `${order.order_number} convertido em ${newNumber}`, 'business');
    res.json({ok: true, order_number: newNumber, order_type: targetType});
  });

  // Idempotent invoicing (stock move + up to 24 financial installments)
  router.post('/orders/:id/invoice', auth, requirePermission('commercial', 'edit'), (req: AuthenticatedRequest, res) => {
    const id = Number(req.params.id);
    const {account_id, category_id, installments = 1, first_due_date, payment_method} = req.body || {};
    const instCount = Math.min(24, Math.max(1, Number(installments || 1)));
    const firstDue = String(first_due_date || new Date().toISOString().slice(0, 10));

    const order = db.prepare('SELECT * FROM commercial_orders WHERE id = ?').get(id) as
      | {
          id: number;
          order_type: string;
          order_number: string;
          contact_id: number | null;
          status: string;
          total: number;
          issue_date: string;
        }
      | undefined;
    if (!order) {
      res.status(404).json({error: 'Pedido não encontrado.'});
      return;
    }
    if (order.order_type === 'ORC') {
      res.status(400).json({error: 'Converta o Orçamento para PV ou OS antes de faturar.'});
      return;
    }
    if (order.status === 'invoiced') {
      // Idempotent return
      const existingTxs = db.prepare('SELECT id FROM transactions WHERE commercial_order_id = ?').all(id);
      res.json({ok: true, alreadyInvoiced: true, txIds: existingTxs.map((t: unknown) => (t as {id: number}).id)});
      return;
    }
    if (order.status === 'cancelled') {
      res.status(400).json({error: 'Pedido cancelado não pode ser faturado.'});
      return;
    }

    for (let i = 0; i < instCount; i++) {
      assertAccountingUnlocked(db, 'business', addMonths(firstDue, i));
    }

    const items = db
      .prepare(
        `SELECT i.*, p.type as product_type, p.current_stock, p.cost_price
         FROM commercial_order_items i
         LEFT JOIN products p ON p.id = i.product_id
         WHERE i.order_id = ?`,
      )
      .all(id) as Array<{
      product_id: number | null;
      description: string;
      quantity: number;
      unit_price: number;
      product_type: string | null;
      current_stock: number | null;
      cost_price: number | null;
    }>;

    const txIds = db.transaction(() => {
      const isPurchase = order.order_type === 'PC';
      for (const it of items) {
        if (!it.product_id || it.product_type === 'service') continue;
        const curr = Number(it.current_stock ?? 0);
        const newBal = isPurchase
          ? Number((curr + it.quantity).toFixed(4))
          : Number((curr - it.quantity).toFixed(4));
        let newCost = Number(it.cost_price ?? 0);
        if (isPurchase && newBal > 0 && it.unit_price > 0) {
          newCost = Number(
            ((Math.max(0, curr) * newCost + it.quantity * it.unit_price) / (Math.max(0, curr) + it.quantity)).toFixed(4),
          );
        }
        db.prepare('UPDATE products SET current_stock = ?, cost_price = ? WHERE id = ?').run(
          newBal,
          newCost,
          it.product_id,
        );
        db.prepare(
          `INSERT INTO stock_movements (profile_type, product_id, type, quantity, unit_cost, balance_after, reason, reference_type, reference_id, user_id)
           VALUES ('business', ?, ?, ?, ?, ?, ?, 'commercial_order', ?, ?)`,
        ).run(
          it.product_id,
          isPurchase ? 'in' : 'out',
          it.quantity,
          isPurchase ? it.unit_price : newCost,
          newBal,
          `Faturamento ${order.order_number}`,
          order.id,
          req.user!.id,
        );
      }

      const txType = isPurchase ? 'expense' : 'income';
      const perInst = Number((order.total / instCount).toFixed(2));
      const rem = Number((order.total - perInst * instCount).toFixed(2));
      const groupId = instCount > 1 ? crypto.randomUUID() : null;
      const createdTxs: number[] = [];

      for (let i = 0; i < instCount; i++) {
        const amt = i === instCount - 1 ? Number((perInst + rem).toFixed(2)) : perInst;
        const due = addMonths(firstDue, i);
        const desc = `${order.order_number}${instCount > 1 ? ` (${i + 1}/${instCount})` : ''}`;
        const tInfo = db
          .prepare(
            `INSERT INTO transactions (
              profile_type, type, description, amount, competence_date, due_date, status,
              account_id, category_id, contact_id, document_number, payment_method,
              installment_group_id, installment_number, installment_total, commercial_order_id
            ) VALUES ('business', ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            txType,
            desc,
            amt,
            firstDue,
            due,
            account_id ? Number(account_id) : null,
            category_id ? Number(category_id) : null,
            order.contact_id,
            order.order_number,
            String(payment_method || ''),
            groupId,
            i + 1,
            instCount,
            order.id,
          );
        createdTxs.push(Number(tInfo.lastInsertRowid));
      }

      db.prepare("UPDATE commercial_orders SET status = 'invoiced', invoiced_at = datetime('now') WHERE id = ?").run(id);
      return createdTxs;
    })();

    logAudit(db, req.user!, 'invoice', 'commercial_order', id, `${order.order_number} faturado (${instCount}x)`, 'business');
    res.json({ok: true, txIds});
  });

  router.post('/orders/:id/cancel', auth, requirePermission('commercial', 'edit'), (req: AuthenticatedRequest, res) => {
    const id = Number(req.params.id);
    const reverseStock = Boolean(req.body?.reverse_stock ?? true);
    const order = db.prepare('SELECT * FROM commercial_orders WHERE id = ?').get(id) as
      | {id: number; order_type: string; order_number: string; status: string}
      | undefined;
    if (!order) {
      res.status(404).json({error: 'Pedido não encontrado.'});
      return;
    }

    db.transaction(() => {
      if (order.status === 'invoiced' && reverseStock) {
        const items = db
          .prepare(
            `SELECT i.product_id, i.quantity, p.type as product_type, p.current_stock, p.cost_price
             FROM commercial_order_items i
             LEFT JOIN products p ON p.id = i.product_id
             WHERE i.order_id = ?`,
          )
          .all(id) as Array<{
          product_id: number | null;
          quantity: number;
          product_type: string | null;
          current_stock: number | null;
          cost_price: number | null;
        }>;
        const wasPurchase = order.order_type === 'PC';
        for (const it of items) {
          if (!it.product_id || it.product_type === 'service') continue;
          const curr = Number(it.current_stock ?? 0);
          const newBal = wasPurchase
            ? Number((curr - it.quantity).toFixed(4))
            : Number((curr + it.quantity).toFixed(4));
          db.prepare('UPDATE products SET current_stock = ? WHERE id = ?').run(newBal, it.product_id);
          db.prepare(
            `INSERT INTO stock_movements (profile_type, product_id, type, quantity, unit_cost, balance_after, reason, reference_type, reference_id, user_id)
             VALUES ('business', ?, ?, ?, ?, ?, ?, 'order_cancel', ?, ?)`,
          ).run(
            it.product_id,
            wasPurchase ? 'out' : 'in',
            it.quantity,
            Number(it.cost_price ?? 0),
            newBal,
            `Estorno cancelamento ${order.order_number}`,
            id,
            req.user!.id,
          );
        }
      }
      db.prepare("UPDATE transactions SET status = 'cancelled' WHERE commercial_order_id = ? AND status != 'paid'").run(
        id,
      );
      db.prepare("UPDATE commercial_orders SET status = 'cancelled' WHERE id = ?").run(id);
    })();

    logAudit(db, req.user!, 'cancel', 'commercial_order', id, `${order.order_number} cancelado (estorno estoque: ${reverseStock})`, 'business');
    res.json({ok: true});
  });

  router.get('/orders/:id/pix', auth, requirePermission('commercial', 'view'), async (req, res) => {
    const id = Number(req.params.id);
    const order = db.prepare('SELECT id, order_number, total FROM commercial_orders WHERE id = ?').get(id) as
      | {id: number; order_number: string; total: number}
      | undefined;
    if (!order) {
      res.status(404).json({error: 'Pedido não encontrado.'});
      return;
    }
    const comp = db
      .prepare("SELECT trade_name, legal_name, pix_key FROM company_settings WHERE profile_type = 'business'")
      .get() as {trade_name: string; legal_name: string; pix_key: string} | undefined;
    const pix = await generatePixQrDataUrl({
      pixKey: comp?.pix_key || 'pix@caixafacil.local',
      merchantName: comp?.trade_name || comp?.legal_name || 'CaixaFacil',
      amount: order.total,
      txid: order.order_number,
    });
    res.json(pix);
  });

  // ---------------- PRODUCTION (BOM + OP) ----------------
  router.get('/boms', auth, requirePermission('commercial', 'view'), (_req, res) => {
    const rows = db
      .prepare(
        `SELECT b.*, fp.name as finished_name, fp.sku as finished_sku,
                ip.name as ingredient_name, ip.sku as ingredient_sku, ip.unit as ingredient_unit, ip.cost_price as ingredient_cost
         FROM product_boms b
         JOIN products fp ON fp.id = b.finished_product_id
         JOIN products ip ON ip.id = b.ingredient_product_id
         WHERE b.profile_type = 'business'
         ORDER BY fp.name ASC, ip.name ASC`,
      )
      .all();
    res.json(rows);
  });

  router.post('/boms', auth, requirePermission('commercial', 'edit'), (req: AuthenticatedRequest, res) => {
    const {finished_product_id, ingredient_product_id, quantity} = req.body || {};
    const qty = Number(quantity);
    if (!finished_product_id || !ingredient_product_id || Number(finished_product_id) === Number(ingredient_product_id) || !(qty > 0)) {
      res.status(400).json({error: 'Produto acabado, insumo distinto e quantidade positiva são obrigatórios.'});
      return;
    }
    const info = db
      .prepare(
        "INSERT INTO product_boms (profile_type, finished_product_id, ingredient_product_id, quantity) VALUES ('business', ?, ?, ?)",
      )
      .run(Number(finished_product_id), Number(ingredient_product_id), qty);
    logAudit(db, req.user!, 'create', 'bom', Number(info.lastInsertRowid), `Insumo adicionado à ficha técnica`, 'business');
    res.status(201).json({id: Number(info.lastInsertRowid)});
  });

  router.delete('/boms/:id', auth, requirePermission('commercial', 'edit'), (req, res) => {
    db.prepare('DELETE FROM product_boms WHERE id = ?').run(Number(req.params.id));
    res.json({ok: true});
  });

  router.get('/production-orders', auth, requirePermission('commercial', 'view'), (_req, res) => {
    const rows = db
      .prepare(
        `SELECT po.*, p.name as finished_name, p.sku as finished_sku, p.unit as finished_unit
         FROM production_orders po
         JOIN products p ON p.id = po.finished_product_id
         WHERE po.profile_type = 'business'
         ORDER BY po.id DESC`,
      )
      .all();
    res.json(rows);
  });

  router.post('/production-orders', auth, requirePermission('commercial', 'edit'), (req: AuthenticatedRequest, res) => {
    const {finished_product_id, quantity, extra_cost, notes} = req.body || {};
    const qty = Number(quantity);
    if (!finished_product_id || !(qty > 0)) {
      res.status(400).json({error: 'Produto acabado e quantidade positiva são obrigatórios.'});
      return;
    }
    const orderNum = `OP-${Date.now().toString().slice(-6)}`;
    const info = db
      .prepare(
        `INSERT INTO production_orders (profile_type, order_number, finished_product_id, quantity, extra_cost, status, notes)
         VALUES ('business', ?, ?, ?, ?, 'planned', ?)`,
      )
      .run(orderNum, Number(finished_product_id), qty, Number(extra_cost || 0), String(notes || ''));
    logAudit(db, req.user!, 'create', 'production_order', Number(info.lastInsertRowid), `${orderNum} planejada`, 'business');
    res.status(201).json({id: Number(info.lastInsertRowid), order_number: orderNum});
  });

  router.post('/production-orders/:id/transition', auth, requirePermission('commercial', 'edit'), (req: AuthenticatedRequest, res) => {
    const id = Number(req.params.id);
    const {next_status} = req.body || {};
    const po = db.prepare('SELECT * FROM production_orders WHERE id = ?').get(id) as
      | {
          id: number;
          order_number: string;
          finished_product_id: number;
          quantity: number;
          extra_cost: number;
          status: string;
        }
      | undefined;
    if (!po) {
      res.status(404).json({error: 'Ordem de Produção não encontrada.'});
      return;
    }

    if (next_status === 'in_production') {
      if (po.status !== 'planned') {
        res.status(400).json({error: 'OP precisa estar em estado planejada.'});
        return;
      }
      db.prepare("UPDATE production_orders SET status = 'in_production', started_at = datetime('now') WHERE id = ?").run(
        id,
      );
      logAudit(db, req.user!, 'start', 'production_order', id, `${po.order_number} iniciada`, 'business');
      res.json({ok: true});
      return;
    }

    if (next_status === 'completed') {
      if (po.status !== 'in_production' && po.status !== 'planned') {
        res.status(400).json({error: 'OP já finalizada ou cancelada.'});
        return;
      }

      const bomItems = db
        .prepare(
          `SELECT b.ingredient_product_id, b.quantity, p.current_stock, p.cost_price, p.name
           FROM product_boms b
           JOIN products p ON p.id = b.ingredient_product_id
           WHERE b.finished_product_id = ?`,
        )
        .all(po.finished_product_id) as Array<{
        ingredient_product_id: number;
        quantity: number;
        current_stock: number;
        cost_price: number;
        name: string;
      }>;

      const result = db.transaction(() => {
        let totalRawCost = 0;
        for (const ing of bomItems) {
          const consumeQty = Number((ing.quantity * po.quantity).toFixed(4));
          const newBal = Number((ing.current_stock - consumeQty).toFixed(4));
          totalRawCost += consumeQty * ing.cost_price;
          db.prepare('UPDATE products SET current_stock = ? WHERE id = ?').run(newBal, ing.ingredient_product_id);
          db.prepare(
            `INSERT INTO stock_movements (profile_type, product_id, type, quantity, unit_cost, balance_after, reason, reference_type, reference_id, user_id)
             VALUES ('business', ?, 'out', ?, ?, ?, ?, 'production_consume', ?, ?)`,
          ).run(
            ing.ingredient_product_id,
            consumeQty,
            ing.cost_price,
            newBal,
            `Consumo ${po.order_number}`,
            po.id,
            req.user!.id,
          );
        }

        const totalBatchCost = totalRawCost + po.extra_cost;
        const unitBatchCost = po.quantity > 0 ? Number((totalBatchCost / po.quantity).toFixed(4)) : 0;

        const finProd = db
          .prepare('SELECT current_stock, cost_price FROM products WHERE id = ?')
          .get(po.finished_product_id) as {current_stock: number; cost_price: number};
        const prevStock = Math.max(0, finProd.current_stock);
        const newFinStock = Number((finProd.current_stock + po.quantity).toFixed(4));
        const weightedAvgCost =
          prevStock + po.quantity > 0
            ? Number(((prevStock * finProd.cost_price + totalBatchCost) / (prevStock + po.quantity)).toFixed(4))
            : unitBatchCost;

        db.prepare('UPDATE products SET current_stock = ?, cost_price = ? WHERE id = ?').run(
          newFinStock,
          weightedAvgCost,
          po.finished_product_id,
        );
        db.prepare(
          `INSERT INTO stock_movements (profile_type, product_id, type, quantity, unit_cost, balance_after, reason, reference_type, reference_id, user_id)
           VALUES ('business', ?, 'in', ?, ?, ?, ?, 'production_finish', ?, ?)`,
        ).run(
          po.finished_product_id,
          po.quantity,
          unitBatchCost,
          newFinStock,
          `Produção concluída ${po.order_number}`,
          po.id,
          req.user!.id,
        );

        db.prepare("UPDATE production_orders SET status = 'completed', completed_at = datetime('now') WHERE id = ?").run(
          id,
        );
        return {unitBatchCost, weightedAvgCost, newFinStock};
      })();

      logAudit(
        db,
        req.user!,
        'complete',
        'production_order',
        id,
        `${po.order_number} concluída (custo médio: R$ ${result.weightedAvgCost.toFixed(2)})`,
        'business',
      );
      res.json({ok: true, ...result});
      return;
    }

    if (next_status === 'cancelled') {
      db.transaction(() => {
        if (po.status === 'completed') {
          // Reverse finished good and raw materials
          const movements = db
            .prepare("SELECT * FROM stock_movements WHERE reference_id = ? AND reference_type IN ('production_consume','production_finish')")
            .all(po.id) as Array<{
            product_id: number;
            type: string;
            quantity: number;
            unit_cost: number;
          }>;
          for (const mv of movements) {
            const p = db.prepare('SELECT current_stock FROM products WHERE id = ?').get(mv.product_id) as {
              current_stock: number;
            };
            const revType = mv.type === 'in' ? 'out' : 'in';
            const newBal =
              revType === 'in'
                ? Number((p.current_stock + mv.quantity).toFixed(4))
                : Number((p.current_stock - mv.quantity).toFixed(4));
            db.prepare('UPDATE products SET current_stock = ? WHERE id = ?').run(newBal, mv.product_id);
            db.prepare(
              `INSERT INTO stock_movements (profile_type, product_id, type, quantity, unit_cost, balance_after, reason, reference_type, reference_id, user_id)
               VALUES ('business', ?, ?, ?, ?, ?, ?, 'production_cancel', ?, ?)`,
            ).run(
              mv.product_id,
              revType,
              mv.quantity,
              mv.unit_cost,
              newBal,
              `Estorno cancelamento ${po.order_number}`,
              po.id,
              req.user!.id,
            );
          }
        }
        db.prepare("UPDATE production_orders SET status = 'cancelled' WHERE id = ?").run(id);
      })();
      logAudit(db, req.user!, 'cancel', 'production_order', id, `${po.order_number} cancelada`, 'business');
      res.json({ok: true});
      return;
    }

    res.status(400).json({error: 'Transição de status inválida.'});
  });

  return router;
}
