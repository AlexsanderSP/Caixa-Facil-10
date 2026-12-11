import assert from 'node:assert/strict';
import fs from 'node:fs';
import type {AddressInfo} from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test, {after, before} from 'node:test';
import AdmZip from 'adm-zip';
import Database from 'better-sqlite3';
import * as XLSX from 'xlsx';
import {createApp, type ServerAppContext} from '../server/app.ts';

let ctx: ServerAppContext;
let baseUrl = '';
let tmpDir = '';
let adminToken = '';

async function req<T = unknown>(
  urlPath: string,
  options: RequestInit & {token?: string; profile?: 'business' | 'personal'; raw?: boolean} = {},
): Promise<{status: number; headers: Headers; data: T}> {
  const headers = new Headers(options.headers || {});
  const tok = options.token ?? adminToken;
  if (tok) headers.set('Authorization', `Bearer ${tok}`);
  headers.set('X-Profile-Type', options.profile || 'business');
  if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const resp = await fetch(`${baseUrl}${urlPath}`, {
    ...options,
    headers,
  });
  if (options.raw) {
    const ab = await resp.arrayBuffer();
    return {status: resp.status, headers: resp.headers, data: Buffer.from(ab) as unknown as T};
  }
  let data: unknown = null;
  try {
    data = await resp.json();
  } catch {
    data = null;
  }
  return {status: resp.status, headers: resp.headers, data: data as T};
}

before(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'caixafacil-e2e-'));
  const dbPath = path.join(tmpDir, 'test.db');
  ctx = createApp(dbPath);
  await new Promise<void>((resolve) => {
    const srv = ctx.app.listen(0, '127.0.0.1', () => {
      const addr = srv.address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${addr.port}`;
      (ctx as unknown as {srv: typeof srv}).srv = srv;
      resolve();
    });
  });
});

after(async () => {
  ctx.stopScheduler();
  const srv = (ctx as unknown as {srv?: {close: (cb: () => void) => void}}).srv;
  if (srv) {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
  ctx.db.close();
  fs.rmSync(tmpDir, {recursive: true, force: true});
});

test('1. First-run setup, bootstrap, and anti-brute force HTTP 429 + Retry-After', async () => {
  const st1 = await req<{needsInitialSetup: boolean}>('/api/auth/status', {token: ''});
  assert.equal(st1.status, 200);
  assert.equal(st1.data.needsInitialSetup, true);

  const setup = await req<{token: string; user: {role: string}}>('/api/auth/setup-initial', {
    method: 'POST',
    token: '',
    body: JSON.stringify({
      username: 'admin',
      name: 'Administrador Teste',
      email: 'admin@caixafacil.local',
      password: 'Password123!',
    }),
  });
  assert.equal(setup.status, 201);
  assert.ok(setup.data.token);
  assert.equal(setup.data.user.role, 'admin');
  adminToken = setup.data.token;

  const boot = await req<{profileType: string; accounts: unknown[]; categories: unknown[]}>('/api/bootstrap');
  assert.equal(boot.status, 200);
  assert.equal(boot.data.profileType, 'business');
  assert.ok(boot.data.accounts.length >= 2);
  assert.ok(boot.data.categories.length >= 4);

  // Brute force test on a non-admin username
  for (let i = 0; i < 4; i++) {
    const bad = await req('/api/auth/login', {
      method: 'POST',
      token: '',
      body: JSON.stringify({username: 'atacante', password: 'wrong'}),
    });
    assert.equal(bad.status, 401);
  }
  const locked = await req('/api/auth/login', {
    method: 'POST',
    token: '',
    body: JSON.stringify({username: 'atacante', password: 'wrong'}),
  });
  assert.equal(locked.status, 429);
  assert.ok(Number(locked.headers.get('retry-after')) > 0);
});

test('2. Profile isolation, 100% split allocation, and partial settlement with residual', async () => {
  const bootBiz = await req<{
    accounts: Array<{id: number}>;
    categories: Array<{id: number; type: string}>;
    costCenters: Array<{id: number}>;
  }>('/api/bootstrap', {profile: 'business'});
  const accId = bootBiz.data.accounts[0].id;
  const expCat = bootBiz.data.categories.find((c) => c.type === 'expense')!.id;
  const cc1 = bootBiz.data.costCenters[0].id;

  const cc2Res = await req<{id: number}>('/api/cost-centers', {
    method: 'POST',
    profile: 'business',
    body: JSON.stringify({code: 'CC02', name: 'Filial Sul'}),
  });
  assert.equal(cc2Res.status, 201);

  // Invalid split != 100% must fail
  const badSplit = await req('/api/transactions', {
    method: 'POST',
    profile: 'business',
    body: JSON.stringify({
      type: 'expense',
      description: 'Energia Rateada',
      amount: 1000,
      due_date: '2026-10-15',
      account_id: accId,
      category_id: expCat,
      splits: [
        {category_id: expCat, cost_center_id: cc1, percentage: 50},
        {category_id: expCat, cost_center_id: cc2Res.data.id, percentage: 40},
      ],
    }),
  });
  assert.equal(badSplit.status, 400);

  // Valid 60/40 split
  const txRes = await req<{id: number}>('/api/transactions', {
    method: 'POST',
    profile: 'business',
    body: JSON.stringify({
      type: 'expense',
      description: 'Energia Rateada',
      amount: 1000,
      due_date: '2027-01-15',
      competence_date: '2027-01-15',
      account_id: accId,
      category_id: expCat,
      splits: [
        {category_id: expCat, cost_center_id: cc1, percentage: 60},
        {category_id: expCat, cost_center_id: cc2Res.data.id, percentage: 40},
      ],
    }),
  });
  assert.equal(txRes.status, 201);

  // Verify personal profile does not see business transaction
  const personalTxs = await req<Array<{id: number}>>('/api/transactions', {profile: 'personal'});
  assert.equal(personalTxs.status, 200);
  assert.equal(personalTxs.data.some((t) => t.id === txRes.data.id), false);

  // Partial settle (R$ 400 of R$ 1000 -> residual R$ 600)
  const settle = await req<{ok: boolean; residualId: number}>(`/api/transactions/${txRes.data.id}/settle`, {
    method: 'POST',
    profile: 'business',
    body: JSON.stringify({
      paid_date: '2027-01-15',
      paid_amount: 400,
      is_partial: true,
      residual_due_date: '2027-01-30',
    }),
  });
  assert.equal(settle.status, 200);
  assert.ok(settle.data.residualId > 0);

  const bizTxs = await req<Array<{id: number; amount: number; status: string}>>('/api/transactions', {
    profile: 'business',
  });
  const orig = bizTxs.data.find((t) => t.id === txRes.data.id)!;
  const resid = bizTxs.data.find((t) => t.id === settle.data.residualId)!;
  assert.equal(orig.amount, 400);
  assert.equal(orig.status, 'paid');
  assert.equal(resid.amount, 600);
  assert.equal(resid.status, 'pending');
});

test('3. Offline NF-e XML import (financial + stock) and Commercial ORC -> PV convert + invoice', async () => {
  const sampleNfe = `<?xml version="1.0" encoding="UTF-8"?>
  <nfeProc><NFe><infNFe>
    <ide><nNF>99123</nNF><dhEmi>2026-10-10T10:00:00-03:00</dhEmi></ide>
    <emit><CNPJ>12345678000199</CNPJ><xNome>Fornecedor Alpha LTDA</xNome></emit>
    <dest><CNPJ>99888777000166</CNPJ><xNome>Minha Empresa</xNome></dest>
    <det nItem="1">
      <prod><cProd>SKU-INS-01</cProd><xProd>Farinha Especial</xProd><NCM>11010010</NCM><uCom>KG</uCom><qCom>10</qCom><vUnCom>8.50</vUnCom><vProd>85.00</vProd></prod>
    </det>
    <total><ICMSTot><vNF>85.00</vNF></ICMSTot></total>
    <cobr><dup><nDup>001</nDup><dVenc>2026-10-25</dVenc><vDup>85.00</vDup></dup></cobr>
  </infNFe></NFe></nfeProc>`;

  const parsed = await req<{invoiceNumber: string; direction: string; totalAmount: number; items: unknown[]}>(
    '/api/transactions/parse-xml',
    {
      method: 'POST',
      body: JSON.stringify({xml: sampleNfe}),
    },
  );
  assert.equal(parsed.status, 200);
  assert.equal(parsed.data.invoiceNumber, '99123');
  assert.equal(parsed.data.direction, 'purchase');
  assert.equal(parsed.data.totalAmount, 85);

  const imported = await req<{txIds: number[]; stockEntered: number}>('/api/transactions/import-xml', {
    method: 'POST',
    body: JSON.stringify({parsed: parsed.data, create_stock_entry: true, raw_xml: sampleNfe}),
  });
  assert.equal(imported.status, 201);
  assert.equal(imported.data.txIds.length, 1);
  assert.equal(imported.data.stockEntered, 1);

  const products = await req<Array<{id: number; sku: string; current_stock: number; cost_price: number}>>('/api/products');
  const flour = products.data.find((p) => p.sku === 'SKU-INS-01')!;
  assert.equal(flour.current_stock, 10);
  assert.equal(flour.cost_price, 8.5);

  // ORC -> PV -> Idempotent Invoice
  const orc = await req<{id: number}>('/api/orders', {
    method: 'POST',
    body: JSON.stringify({
      order_type: 'ORC',
      issue_date: '2026-10-12',
      items: [{product_id: flour.id, description: 'Farinha Especial', quantity: 2, unit_price: 20}],
    }),
  });
  assert.equal(orc.status, 201);

  const conv = await req<{order_type: string}>(`/api/orders/${orc.data.id}/convert`, {
    method: 'POST',
    body: JSON.stringify({target_type: 'PV'}),
  });
  assert.equal(conv.status, 200);
  assert.equal(conv.data.order_type, 'PV');

  const inv1 = await req<{txIds: number[]}>(`/api/orders/${orc.data.id}/invoice`, {
    method: 'POST',
    body: JSON.stringify({installments: 2, first_due_date: '2026-10-20'}),
  });
  assert.equal(inv1.status, 200);
  assert.equal(inv1.data.txIds.length, 2);

  // Second call is idempotent
  const inv2 = await req<{alreadyInvoiced: boolean; txIds: number[]}>(`/api/orders/${orc.data.id}/invoice`, {
    method: 'POST',
    body: JSON.stringify({installments: 2, first_due_date: '2026-10-20'}),
  });
  assert.equal(inv2.status, 200);
  assert.equal(inv2.data.alreadyInvoiced, true);
  assert.equal(inv2.data.txIds.length, 2);
});

test('4. POS shift, operator 10% discount cap, return to Vale-Crédito without revenue duplication', async () => {
  // Create operator user
  const opCreate = await req<{id: number}>('/api/users', {
    method: 'POST',
    body: JSON.stringify({
      username: 'operador1',
      name: 'Operador Caixa',
      password: 'Operator123!',
      role: 'operator',
    }),
  });
  assert.equal(opCreate.status, 201);

  const opLogin = await req<{token: string}>('/api/auth/login', {
    method: 'POST',
    token: '',
    body: JSON.stringify({username: 'operador1', password: 'Operator123!'}),
  });
  assert.equal(opLogin.status, 200);
  const opToken = opLogin.data.token;

  const boot = await req<{accounts: Array<{id: number}>}>('/api/bootstrap');
  const cashAcc = boot.data.accounts[0].id;

  const clientRes = await req<{id: number}>('/api/contacts', {
    method: 'POST',
    body: JSON.stringify({type: 'client', name: 'Cliente Balcão'}),
  });
  const clientId = clientRes.data.id;

  const prodRes = await req<{id: number}>('/api/products', {
    method: 'POST',
    body: JSON.stringify({
      sku: 'PDV-01',
      name: 'Camiseta Básica',
      cost_price: 20,
      retail_price: 50,
      wholesale_price: 40,
      current_stock: 10,
    }),
  });
  const prodId = prodRes.data.id;

  const openRes = await req('/api/pos/session/open', {
    method: 'POST',
    token: opToken,
    body: JSON.stringify({account_id: cashAcc, opening_balance: 100}),
  });
  assert.equal(openRes.status, 201);

  // Operator tries 20% discount (> 10% cap) -> HTTP 403
  const capped = await req('/api/pos/sales', {
    method: 'POST',
    token: opToken,
    body: JSON.stringify({
      contact_id: clientId,
      discount: 20,
      items: [{product_id: prodId, description: 'Camiseta Básica', quantity: 2, unit_price: 50}],
      payments: [{method: 'Dinheiro', amount: 80}],
    }),
  });
  assert.equal(capped.status, 403);

  // Valid sale of 2 units = R$ 100
  const sale1 = await req<{id: number}>('/api/pos/sales', {
    method: 'POST',
    token: opToken,
    body: JSON.stringify({
      contact_id: clientId,
      discount: 0,
      items: [{product_id: prodId, description: 'Camiseta Básica', quantity: 2, unit_price: 50}],
      payments: [{method: 'Dinheiro', amount: 100, received_amount: 100}],
    }),
  });
  assert.equal(sale1.status, 201);

  // Return 1 unit (R$ 50) to Vale-Crédito
  const ret = await req('/api/pos/sales/' + sale1.data.id + '/return', {
    method: 'POST',
    body: JSON.stringify({
      refund_method: 'store_credit',
      reason: 'Troca de tamanho',
      items: [{product_id: prodId, quantity: 1, unit_price: 50}],
    }),
  });
  assert.equal(ret.status, 201);

  // Spend R$ 50 using Vale-Crédito -> must NOT create a new income transaction!
  const beforeTxs = await req<Array<{id: number}>>('/api/transactions');
  const sale2 = await req<{id: number}>('/api/pos/sales', {
    method: 'POST',
    body: JSON.stringify({
      contact_id: clientId,
      discount: 0,
      items: [{product_id: prodId, description: 'Camiseta Básica', quantity: 1, unit_price: 50}],
      payments: [{method: 'Vale-Crédito', amount: 50}],
    }),
  });
  assert.equal(sale2.status, 201);

  const afterTxs = await req<Array<{id: number}>>('/api/transactions');
  assert.equal(afterTxs.data.length, beforeTxs.data.length);

  const closeRes = await req<{expected_cash: number; difference: number}>('/api/pos/session/close', {
    method: 'POST',
    body: JSON.stringify({closing_counted: 200}),
  });
  assert.equal(closeRes.status, 200);
  assert.equal(closeRes.data.expected_cash, 200);
  assert.equal(closeRes.data.difference, 0);
});

test('5. BOM & Production Order (OP) recalculating weighted average cost', async () => {
  const ing = await req<{id: number}>('/api/products', {
    method: 'POST',
    body: JSON.stringify({
      sku: 'INS-PAO',
      name: 'Massa Pronta',
      cost_price: 10,
      retail_price: 15,
      current_stock: 20,
    }),
  });
  const fin = await req<{id: number}>('/api/products', {
    method: 'POST',
    body: JSON.stringify({
      sku: 'FIN-PAO',
      name: 'Pão Artesanal',
      cost_price: 0,
      retail_price: 30,
      current_stock: 0,
    }),
  });

  const bom = await req('/api/boms', {
    method: 'POST',
    body: JSON.stringify({
      finished_product_id: fin.data.id,
      ingredient_product_id: ing.data.id,
      quantity: 2,
    }),
  });
  assert.equal(bom.status, 201);

  const op = await req<{id: number}>('/api/production-orders', {
    method: 'POST',
    body: JSON.stringify({
      finished_product_id: fin.data.id,
      quantity: 5,
      extra_cost: 25,
    }),
  });
  assert.equal(op.status, 201);

  const complete = await req<{unitBatchCost: number; weightedAvgCost: number; newFinStock: number}>(
    `/api/production-orders/${op.data.id}/transition`,
    {
      method: 'POST',
      body: JSON.stringify({next_status: 'completed'}),
    },
  );
  assert.equal(complete.status, 200);
  // 5 units * 2 Massa * R$10 = 100 + 25 extra = 125 / 5 = R$ 25 unit cost
  assert.equal(complete.data.unitBatchCost, 25);
  assert.equal(complete.data.weightedAvgCost, 25);
  assert.equal(complete.data.newFinStock, 5);
});

test('6. Accounting Lock HTTP 423 + Double-Entry CSV & 5-sheet XLSX export', async () => {
  const lock = await req('/api/accounting-locks', {
    method: 'POST',
    body: JSON.stringify({month: '2026-01'}),
  });
  assert.equal(lock.status, 201);

  const blocked = await req('/api/transactions', {
    method: 'POST',
    body: JSON.stringify({
      type: 'expense',
      description: 'Tentativa em mês fechado',
      amount: 99,
      competence_date: '2026-01-15',
      due_date: '2026-01-15',
    }),
  });
  assert.equal(blocked.status, 423);

  const csvResp = await req<Buffer>('/api/reports/export-accounting?format=csv&from=2026-01-01&to=2026-12-31', {
    raw: true,
  });
  assert.equal(csvResp.status, 200);
  const csvText = csvResp.data.toString('utf8');
  assert.ok(csvText.includes('Conta_Debito;Conta_Credito;Valor'));

  const xlsxResp = await req<Buffer>('/api/reports/export-accounting?format=xlsx&from=2026-01-01&to=2026-12-31', {
    raw: true,
  });
  assert.equal(xlsxResp.status, 200);
  const wb = XLSX.read(xlsxResp.data, {type: 'buffer'});
  assert.deepEqual(wb.SheetNames, ['Diario', 'Razao_Contas', 'DRE', 'Balancete', 'Extrato']);
});

test('7. ZIP backup (sessions stripped) and AES-256-GCM .enc.cfbackup inspect/restore', async () => {
  // Export unencrypted ZIP and check sessions table is empty
  const zipResp = await req<Buffer>('/api/backup/export', {
    method: 'POST',
    body: JSON.stringify({}),
    raw: true,
  });
  assert.equal(zipResp.status, 200);

  const zip = new AdmZip(zipResp.data);
  const dbEntry = zip.getEntry('caixafacil.db');
  assert.ok(dbEntry);

  const inspectedDbPath = path.join(tmpDir, 'inspected.db');
  fs.writeFileSync(inspectedDbPath, dbEntry.getData());
  const checkDb = new Database(inspectedDbPath, {readonly: true});
  const sessCount = (checkDb.prepare('SELECT COUNT(*) as c FROM sessions').get() as {c: number}).c;
  checkDb.close();
  assert.equal(sessCount, 0);

  // Export encrypted .enc.cfbackup
  const encPass = 'ChaveSuperSecreta99!';
  const encResp = await req<Buffer>('/api/backup/export', {
    method: 'POST',
    body: JSON.stringify({password: encPass}),
    raw: true,
  });
  assert.equal(encResp.status, 200);
  assert.equal(encResp.data.subarray(0, 6).toString('ascii'), 'CFENC1');

  // Inspect without password -> 422 requiresPassword
  const fdMissing = new FormData();
  fdMissing.append('file', new Blob([new Uint8Array(encResp.data)]), 'test.enc.cfbackup');
  const inspectNoPass = await req<{requiresPassword?: boolean}>('/api/backup/inspect', {
    method: 'POST',
    body: fdMissing,
  });
  assert.equal(inspectNoPass.status, 422);
  assert.equal(inspectNoPass.data.requiresPassword, true);

  // Inspect with correct password -> preview counts
  const fdOk = new FormData();
  fdOk.append('file', new Blob([new Uint8Array(encResp.data)]), 'test.enc.cfbackup');
  fdOk.append('password', encPass);
  const inspectOk = await req<{format: string; users: number; products: number}>('/api/backup/inspect', {
    method: 'POST',
    body: fdOk,
  });
  assert.equal(inspectOk.status, 200);
  assert.equal(inspectOk.data.format, 'encrypted');
  assert.ok(inspectOk.data.users >= 2);
  assert.ok(inspectOk.data.products >= 3);

  // Restore encrypted backup
  const fdRestore = new FormData();
  fdRestore.append('file', new Blob([new Uint8Array(encResp.data)]), 'test.enc.cfbackup');
  fdRestore.append('password', encPass);
  const restoreRes = await req<{ok: boolean}>('/api/backup/restore', {
    method: 'POST',
    body: fdRestore,
  });
  assert.equal(restoreRes.status, 200);
  assert.equal(restoreRes.data.ok, true);
});
