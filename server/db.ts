import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

export interface AppPaths {
  dbPath: string;
  dataDir: string;
  attachmentsDir: string;
  logosDir: string;
  backupsDir: string;
}

export function resolveAppPaths(customDbPath?: string): AppPaths {
  const dbPath = path.resolve(
    customDbPath || process.env.DB_PATH || path.join(process.cwd(), 'data', 'caixafacil.db'),
  );
  const dataDir = path.dirname(dbPath);
  const attachmentsDir = path.join(dataDir, 'attachments');
  const logosDir = path.join(dataDir, 'logos');
  const backupsDir = path.resolve(process.env.BACKUP_DIR || path.join(dataDir, 'backups'));

  fs.mkdirSync(dataDir, {recursive: true});
  fs.mkdirSync(attachmentsDir, {recursive: true});
  fs.mkdirSync(logosDir, {recursive: true});
  fs.mkdirSync(backupsDir, {recursive: true});

  return {dbPath, dataDir, attachmentsDir, logosDir, backupsDir};
}

export function initDatabase(dbPath: string): Database.Database {
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      email TEXT DEFAULT '',
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'operator',
      permissions_json TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS login_attempts (
      key TEXT PRIMARY KEY,
      attempts INTEGER NOT NULL DEFAULT 0,
      locked_until TEXT DEFAULT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER,
      user_name TEXT NOT NULL,
      action TEXT NOT NULL,
      entity TEXT NOT NULL,
      entity_id TEXT DEFAULT '',
      summary TEXT NOT NULL,
      profile_type TEXT DEFAULT 'business',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS company_settings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      profile_type TEXT NOT NULL UNIQUE,
      legal_name TEXT DEFAULT '',
      trade_name TEXT DEFAULT '',
      document TEXT DEFAULT '',
      ie TEXT DEFAULT '',
      address TEXT DEFAULT '',
      phone TEXT DEFAULT '',
      email TEXT DEFAULT '',
      pix_key TEXT DEFAULT '',
      footer_text TEXT DEFAULT 'Documento emitido pelo CaixaFácil',
      logo_path TEXT DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS accounts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      profile_type TEXT NOT NULL,
      name TEXT NOT NULL,
      type TEXT NOT NULL,
      institution TEXT DEFAULT '',
      initial_balance REAL NOT NULL DEFAULT 0,
      pix_key TEXT DEFAULT '',
      accounting_code TEXT DEFAULT '',
      credit_limit REAL NOT NULL DEFAULT 0,
      closing_day INTEGER DEFAULT NULL,
      due_day INTEGER DEFAULT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS transfers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      profile_type TEXT NOT NULL,
      from_account_id INTEGER NOT NULL,
      to_account_id INTEGER NOT NULL,
      amount REAL NOT NULL,
      date TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (from_account_id) REFERENCES accounts(id),
      FOREIGN KEY (to_account_id) REFERENCES accounts(id)
    );

    CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      profile_type TEXT NOT NULL,
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      type TEXT NOT NULL,
      dre_group TEXT NOT NULL DEFAULT 'despesas_operacionais',
      keywords TEXT DEFAULT '',
      accounting_code TEXT DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS cost_centers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      profile_type TEXT NOT NULL,
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS contacts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      profile_type TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'client',
      name TEXT NOT NULL,
      document TEXT DEFAULT '',
      phone TEXT DEFAULT '',
      email TEXT DEFAULT '',
      pix_key TEXT DEFAULT '',
      default_category_id INTEGER DEFAULT NULL,
      credit_limit REAL NOT NULL DEFAULT 0,
      store_credit_balance REAL NOT NULL DEFAULT 0,
      address TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS recurrences (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      profile_type TEXT NOT NULL,
      type TEXT NOT NULL,
      description TEXT NOT NULL,
      amount REAL NOT NULL,
      frequency TEXT NOT NULL DEFAULT 'monthly',
      day_of_month INTEGER DEFAULT 10,
      start_date TEXT NOT NULL,
      end_date TEXT DEFAULT NULL,
      next_due_date TEXT NOT NULL,
      account_id INTEGER DEFAULT NULL,
      category_id INTEGER DEFAULT NULL,
      cost_center_id INTEGER DEFAULT NULL,
      contact_id INTEGER DEFAULT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      profile_type TEXT NOT NULL,
      type TEXT NOT NULL,
      description TEXT NOT NULL,
      amount REAL NOT NULL,
      paid_amount REAL NOT NULL DEFAULT 0,
      interest REAL NOT NULL DEFAULT 0,
      fine REAL NOT NULL DEFAULT 0,
      discount REAL NOT NULL DEFAULT 0,
      competence_date TEXT NOT NULL,
      due_date TEXT NOT NULL,
      paid_date TEXT DEFAULT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      account_id INTEGER DEFAULT NULL,
      category_id INTEGER DEFAULT NULL,
      cost_center_id INTEGER DEFAULT NULL,
      contact_id INTEGER DEFAULT NULL,
      document_number TEXT DEFAULT '',
      payment_method TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      installment_group_id TEXT DEFAULT NULL,
      installment_number INTEGER DEFAULT 1,
      installment_total INTEGER DEFAULT 1,
      recurrence_id INTEGER DEFAULT NULL,
      parent_transaction_id INTEGER DEFAULT NULL,
      commercial_order_id INTEGER DEFAULT NULL,
      pos_sale_id INTEGER DEFAULT NULL,
      reconciled INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS transaction_splits (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      transaction_id INTEGER NOT NULL,
      category_id INTEGER DEFAULT NULL,
      cost_center_id INTEGER DEFAULT NULL,
      percentage REAL NOT NULL,
      amount REAL NOT NULL,
      FOREIGN KEY (transaction_id) REFERENCES transactions(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS attachments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      profile_type TEXT NOT NULL,
      transaction_id INTEGER NOT NULL,
      original_name TEXT NOT NULL,
      stored_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (transaction_id) REFERENCES transactions(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS bank_import_batches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      profile_type TEXT NOT NULL,
      account_id INTEGER NOT NULL,
      filename TEXT NOT NULL,
      format TEXT NOT NULL,
      total_lines INTEGER NOT NULL DEFAULT 0,
      imported_lines INTEGER NOT NULL DEFAULT 0,
      skipped_lines INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS bank_statement_lines (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      batch_id INTEGER NOT NULL,
      profile_type TEXT NOT NULL,
      account_id INTEGER NOT NULL,
      date TEXT NOT NULL,
      amount REAL NOT NULL,
      type TEXT NOT NULL,
      description TEXT NOT NULL,
      fitid TEXT DEFAULT '',
      dedup_hash TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'unmatched',
      matched_transaction_id INTEGER DEFAULT NULL,
      suggested_transaction_id INTEGER DEFAULT NULL,
      suggestion_score REAL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (batch_id) REFERENCES bank_import_batches(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS reconciliation_rules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      profile_type TEXT NOT NULL,
      name TEXT NOT NULL,
      pattern TEXT NOT NULL,
      is_regex INTEGER NOT NULL DEFAULT 0,
      priority INTEGER NOT NULL DEFAULT 10,
      optional_amount REAL DEFAULT NULL,
      account_type TEXT DEFAULT NULL,
      action TEXT NOT NULL DEFAULT 'classify',
      tx_type TEXT DEFAULT 'expense',
      category_id INTEGER DEFAULT NULL,
      cost_center_id INTEGER DEFAULT NULL,
      contact_id INTEGER DEFAULT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      profile_type TEXT NOT NULL DEFAULT 'business',
      type TEXT NOT NULL DEFAULT 'product',
      sku TEXT NOT NULL DEFAULT '',
      name TEXT NOT NULL,
      ncm TEXT DEFAULT '',
      unit TEXT NOT NULL DEFAULT 'UN',
      cost_price REAL NOT NULL DEFAULT 0,
      retail_price REAL NOT NULL DEFAULT 0,
      wholesale_price REAL NOT NULL DEFAULT 0,
      current_stock REAL NOT NULL DEFAULT 0,
      min_stock REAL NOT NULL DEFAULT 0,
      batch_code TEXT DEFAULT '',
      expiry_date TEXT DEFAULT NULL,
      default_supplier_id INTEGER DEFAULT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS stock_movements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      profile_type TEXT NOT NULL DEFAULT 'business',
      product_id INTEGER NOT NULL,
      type TEXT NOT NULL,
      quantity REAL NOT NULL,
      unit_cost REAL NOT NULL DEFAULT 0,
      balance_after REAL NOT NULL DEFAULT 0,
      reason TEXT NOT NULL DEFAULT '',
      reference_type TEXT DEFAULT '',
      reference_id INTEGER DEFAULT NULL,
      user_id INTEGER DEFAULT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS commercial_orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      profile_type TEXT NOT NULL DEFAULT 'business',
      order_type TEXT NOT NULL,
      order_number TEXT NOT NULL,
      contact_id INTEGER DEFAULT NULL,
      seller_name TEXT DEFAULT '',
      commission_rate REAL NOT NULL DEFAULT 0,
      price_tier TEXT NOT NULL DEFAULT 'retail',
      status TEXT NOT NULL DEFAULT 'draft',
      issue_date TEXT NOT NULL,
      valid_until TEXT DEFAULT NULL,
      discount REAL NOT NULL DEFAULT 0,
      total REAL NOT NULL DEFAULT 0,
      notes TEXT DEFAULT '',
      invoiced_at TEXT DEFAULT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS commercial_order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL,
      product_id INTEGER DEFAULT NULL,
      description TEXT NOT NULL,
      quantity REAL NOT NULL,
      unit_price REAL NOT NULL,
      total REAL NOT NULL,
      FOREIGN KEY (order_id) REFERENCES commercial_orders(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS product_boms (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      profile_type TEXT NOT NULL DEFAULT 'business',
      finished_product_id INTEGER NOT NULL,
      ingredient_product_id INTEGER NOT NULL,
      quantity REAL NOT NULL,
      FOREIGN KEY (finished_product_id) REFERENCES products(id) ON DELETE CASCADE,
      FOREIGN KEY (ingredient_product_id) REFERENCES products(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS production_orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      profile_type TEXT NOT NULL DEFAULT 'business',
      order_number TEXT NOT NULL,
      finished_product_id INTEGER NOT NULL,
      quantity REAL NOT NULL,
      extra_cost REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'planned',
      notes TEXT DEFAULT '',
      started_at TEXT DEFAULT NULL,
      completed_at TEXT DEFAULT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (finished_product_id) REFERENCES products(id)
    );

    CREATE TABLE IF NOT EXISTS pos_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      profile_type TEXT NOT NULL DEFAULT 'business',
      user_id INTEGER NOT NULL,
      user_name TEXT NOT NULL,
      account_id INTEGER NOT NULL,
      opening_balance REAL NOT NULL DEFAULT 0,
      closing_counted REAL DEFAULT NULL,
      expected_cash REAL DEFAULT NULL,
      difference REAL DEFAULT NULL,
      status TEXT NOT NULL DEFAULT 'open',
      notes TEXT DEFAULT '',
      opened_at TEXT NOT NULL DEFAULT (datetime('now')),
      closed_at TEXT DEFAULT NULL
    );

    CREATE TABLE IF NOT EXISTS pos_cash_movements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id INTEGER NOT NULL,
      type TEXT NOT NULL,
      amount REAL NOT NULL,
      reason TEXT NOT NULL DEFAULT '',
      user_name TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (session_id) REFERENCES pos_sessions(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS pos_sales (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      profile_type TEXT NOT NULL DEFAULT 'business',
      session_id INTEGER NOT NULL,
      sale_number TEXT NOT NULL,
      contact_id INTEGER DEFAULT NULL,
      seller_name TEXT DEFAULT '',
      commission_rate REAL NOT NULL DEFAULT 0,
      subtotal REAL NOT NULL DEFAULT 0,
      discount REAL NOT NULL DEFAULT 0,
      total REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'completed',
      notes TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (session_id) REFERENCES pos_sessions(id)
    );

    CREATE TABLE IF NOT EXISTS pos_sale_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sale_id INTEGER NOT NULL,
      product_id INTEGER DEFAULT NULL,
      description TEXT NOT NULL,
      quantity REAL NOT NULL,
      unit_price REAL NOT NULL,
      price_tier TEXT NOT NULL DEFAULT 'retail',
      total REAL NOT NULL,
      FOREIGN KEY (sale_id) REFERENCES pos_sales(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS pos_sale_payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sale_id INTEGER NOT NULL,
      method TEXT NOT NULL,
      amount REAL NOT NULL,
      installments INTEGER NOT NULL DEFAULT 1,
      received_amount REAL DEFAULT NULL,
      change_amount REAL NOT NULL DEFAULT 0,
      account_id INTEGER DEFAULT NULL,
      FOREIGN KEY (sale_id) REFERENCES pos_sales(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS pos_returns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      profile_type TEXT NOT NULL DEFAULT 'business',
      sale_id INTEGER NOT NULL,
      session_id INTEGER DEFAULT NULL,
      refund_method TEXT NOT NULL,
      total_refund REAL NOT NULL,
      reason TEXT DEFAULT '',
      items_json TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (sale_id) REFERENCES pos_sales(id)
    );

    CREATE TABLE IF NOT EXISTS budgets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      profile_type TEXT NOT NULL,
      month TEXT NOT NULL,
      category_id INTEGER DEFAULT NULL,
      cost_center_id INTEGER DEFAULT NULL,
      amount REAL NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS accounting_locks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      profile_type TEXT NOT NULL,
      month TEXT NOT NULL,
      locked_by TEXT NOT NULL,
      locked_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(profile_type, month)
    );

    CREATE TABLE IF NOT EXISTS backup_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      schedule TEXT NOT NULL DEFAULT 'off',
      retention_count INTEGER NOT NULL DEFAULT 7,
      encrypt_auto INTEGER NOT NULL DEFAULT 0,
      last_backup_at TEXT DEFAULT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS app_preferences (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_tx_profile_due ON transactions(profile_type, due_date);
    CREATE INDEX IF NOT EXISTS idx_tx_profile_status ON transactions(profile_type, status);
    CREATE INDEX IF NOT EXISTS idx_stock_product ON stock_movements(product_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_stmt_dedup ON bank_statement_lines(account_id, dedup_hash);
  `);

  seedInitialData(db);
  return db;
}

function seedInitialData(db: Database.Database): void {
  const existingBackup = db.prepare('SELECT id FROM backup_settings WHERE id = 1').get();
  if (!existingBackup) {
    db.prepare('INSERT INTO backup_settings (id, schedule, retention_count, encrypt_auto) VALUES (1, ?, 7, 0)').run(
      'off',
    );
  }

  for (const profile of ['business', 'personal'] as const) {
    const comp = db.prepare('SELECT id FROM company_settings WHERE profile_type = ?').get(profile);
    if (!comp) {
      db.prepare(
        'INSERT INTO company_settings (profile_type, legal_name, trade_name, footer_text) VALUES (?, ?, ?, ?)',
      ).run(
        profile,
        profile === 'business' ? 'Minha Empresa Ltda' : 'Finanças Pessoais',
        profile === 'business' ? 'Minha Empresa' : 'Pessoal',
        'Documento gerado pelo CaixaFácil',
      );
    }

    const catCount = (
      db.prepare('SELECT COUNT(*) as c FROM categories WHERE profile_type = ?').get(profile) as {c: number}
    ).c;
    if (catCount === 0) {
      const insertCat = db.prepare(
        'INSERT INTO categories (profile_type, code, name, type, dre_group, keywords, accounting_code) VALUES (?, ?, ?, ?, ?, ?, ?)',
      );
      if (profile === 'business') {
        const bizCats = [
          ['1.01', 'Venda de Mercadorias', 'income', 'receita_bruta', 'venda,pdv,nf,cliente', '3.1.1.01'],
          ['1.02', 'Prestação de Serviços', 'income', 'receita_bruta', 'servico,os,consultoria', '3.1.1.02'],
          ['1.03', 'Rendimentos Financeiros', 'income', 'receitas_financeiras', 'rendimento,juros,cdb', '3.2.1.01'],
          ['2.01', 'Impostos sobre Vendas (Simples/DAS)', 'expense', 'deducoes', 'das,simples,iss,icms', '4.1.1.01'],
          ['3.01', 'Custo de Mercadorias e Insumos (CMV)', 'expense', 'custos_variaveis', 'fornecedor,compra,estoque,nfe', '4.2.1.01'],
          ['4.01', 'Aluguel e Condomínio', 'expense', 'despesas_operacionais', 'aluguel,condominio,iptu', '4.3.1.01'],
          ['4.02', 'Energia, Água e Internet', 'expense', 'despesas_operacionais', 'energia,luz,agua,internet,telefone', '4.3.1.02'],
          ['4.03', 'Salários, Pró-labore e Encargos', 'expense', 'despesas_operacionais', 'salario,pro-labore,fgts,inss,comissao', '4.3.1.03'],
          ['4.04', 'Marketing e Softwares', 'expense', 'despesas_operacionais', 'ads,google,software,hospedagem', '4.3.1.04'],
          ['5.01', 'Tarifas Bancárias e IOF', 'expense', 'despesas_financeiras', 'tarifa,iof,ted,doc,manutencao', '4.4.1.01'],
        ];
        for (const c of bizCats) insertCat.run(profile, ...c);
      } else {
        const persCats = [
          ['1.01', 'Salário / Pró-labore', 'income', 'receita_bruta', 'salario,pagamento,pro-labore', '3.1.1.01'],
          ['1.02', 'Renda Extra / Freelance', 'income', 'receita_bruta', 'freela,extra,pix', '3.1.1.02'],
          ['2.01', 'Moradia e Contas da Casa', 'expense', 'despesas_operacionais', 'aluguel,condominio,luz,internet', '4.1.1.01'],
          ['2.02', 'Alimentação e Supermercado', 'expense', 'despesas_operacionais', 'mercado,supermercado,restaurante,ifood', '4.1.1.02'],
          ['2.03', 'Transporte e Combustível', 'expense', 'despesas_operacionais', 'uber,combustivel,posto,ipva', '4.1.1.03'],
          ['2.04', 'Saúde e Educação', 'expense', 'despesas_operacionais', 'farmacia,plano,medico,curso', '4.1.1.04'],
          ['2.05', 'Lazer e Assinaturas', 'expense', 'despesas_operacionais', 'cinema,netflix,viagem,spotify', '4.1.1.05'],
        ];
        for (const c of persCats) insertCat.run(profile, ...c);
      }
    }

    const accCount = (
      db.prepare('SELECT COUNT(*) as c FROM accounts WHERE profile_type = ?').get(profile) as {c: number}
    ).c;
    if (accCount === 0) {
      const insertAcc = db.prepare(
        'INSERT INTO accounts (profile_type, name, type, institution, initial_balance, accounting_code) VALUES (?, ?, ?, ?, ?, ?)',
      );
      if (profile === 'business') {
        insertAcc.run(profile, 'Caixa / Gaveta Balcão', 'cash', 'Caixa Físico', 0, '1.1.1.01');
        insertAcc.run(profile, 'Conta Corrente Empresa', 'checking', 'Banco Principal', 0, '1.1.1.02');
      } else {
        insertAcc.run(profile, 'Carteira Pessoal', 'cash', 'Dinheiro', 0, '1.1.1.01');
        insertAcc.run(profile, 'Conta Corrente Pessoal', 'checking', 'Banco Principal', 0, '1.1.1.02');
      }
    }

    const ccCount = (
      db.prepare('SELECT COUNT(*) as c FROM cost_centers WHERE profile_type = ?').get(profile) as {c: number}
    ).c;
    if (ccCount === 0) {
      db.prepare('INSERT INTO cost_centers (profile_type, code, name) VALUES (?, ?, ?)').run(
        profile,
        'CC-01',
        profile === 'business' ? 'Operação Geral' : 'Despesas Gerais',
      );
    }
  }
}

export function logAudit(
  db: Database.Database,
  user: {id?: number | null; name: string} | null,
  action: string,
  entity: string,
  entityId: string | number | null,
  summary: string,
  profileType = 'business',
): void {
  db.prepare(
    'INSERT INTO audit_logs (user_id, user_name, action, entity, entity_id, summary, profile_type) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).run(
    user?.id ?? null,
    user?.name ?? 'Sistema',
    action,
    entity,
    entityId != null ? String(entityId) : '',
    summary,
    profileType,
  );
}
