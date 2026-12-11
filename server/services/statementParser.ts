import crypto from 'node:crypto';

export interface ParsedStatementLine {
  date: string;
  amount: number;
  type: 'income' | 'expense';
  description: string;
  fitid: string;
  dedup_hash: string;
}

export function buildStatementDedupHash(
  accountId: number,
  date: string,
  amount: number,
  type: 'income' | 'expense',
  fitid: string,
  description: string,
): string {
  const key = `${accountId}|${date}|${amount.toFixed(2)}|${type}|${fitid || description.toLowerCase().trim()}`;
  return crypto.createHash('sha256').update(key).digest('hex');
}

function parseOfxDate(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length >= 8) {
    return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`;
  }
  return new Date().toISOString().slice(0, 10);
}

export function parseOfxStatement(text: string, accountId: number): ParsedStatementLine[] {
  const lines: ParsedStatementLine[] = [];
  const blocks = text.match(/<STMTTRN>[\s\S]*?(?:<\/STMTTRN>|(?=<STMTTRN>|<\/BANKTRANLIST>))/gi) || [];
  for (const blk of blocks) {
    const getField = (name: string) => {
      const m = blk.match(new RegExp(`<${name}>([^<\\r\\n]+)`, 'i'));
      return m ? m[1].trim() : '';
    };
    const dt = parseOfxDate(getField('DTPOSTED'));
    const rawAmt = Number(getField('TRNAMT').replace(',', '.')) || 0;
    const type: 'income' | 'expense' = rawAmt >= 0 ? 'income' : 'expense';
    const amount = Math.abs(rawAmt);
    const fitid = getField('FITID');
    const memo = getField('MEMO') || getField('NAME') || 'Movimento OFX';
    if (amount <= 0) continue;
    lines.push({
      date: dt,
      amount,
      type,
      description: memo,
      fitid,
      dedup_hash: buildStatementDedupHash(accountId, dt, amount, type, fitid, memo),
    });
  }
  return lines;
}

function normalizeDateFlexible(raw: string): string {
  const s = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const br = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (br) return `${br[3]}-${br[2]}-${br[1]}`;
  return new Date().toISOString().slice(0, 10);
}

function parseAmountFlexible(raw: string): number {
  let s = raw.trim().replace(/[R$\s]/g, '');
  if (s.includes(',') && s.includes('.')) {
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) {
      s = s.replace(/\./g, '').replace(',', '.');
    } else {
      s = s.replace(/,/g, '');
    }
  } else if (s.includes(',')) {
    s = s.replace(',', '.');
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

export function parseCsvStatement(text: string, accountId: number): ParsedStatementLine[] {
  const rawLines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (rawLines.length < 2) return [];
  const sep = rawLines[0].includes(';') ? ';' : ',';
  const headers = rawLines[0].split(sep).map((h) => h.replace(/^"|"$/g, '').toLowerCase().trim());

  const dateIdx = headers.findIndex((h) => /data|date|dt/.test(h));
  const descIdx = headers.findIndex((h) => /desc|hist|memo|titulo|lancamento/.test(h));
  const amtIdx = headers.findIndex((h) => /valor|amount|quantia|vlr/.test(h));
  const typeIdx = headers.findIndex((h) => /tipo|type|d\/c/.test(h));

  const results: ParsedStatementLine[] = [];
  for (let i = 1; i < rawLines.length; i++) {
    const cols = rawLines[i].split(sep).map((c) => c.replace(/^"|"$/g, '').trim());
    const date = normalizeDateFlexible(cols[dateIdx >= 0 ? dateIdx : 0] || '');
    const description = cols[descIdx >= 0 ? descIdx : 1] || `Linha ${i}`;
    const rawAmt = parseAmountFlexible(cols[amtIdx >= 0 ? amtIdx : 2] || '0');
    if (rawAmt === 0) continue;

    let type: 'income' | 'expense' = rawAmt >= 0 ? 'income' : 'expense';
    if (typeIdx >= 0 && cols[typeIdx]) {
      const tVal = cols[typeIdx].toLowerCase();
      if (/^(d|deb|debito|expense|saida|pagamento)/.test(tVal)) type = 'expense';
      else if (/^(c|cred|credito|income|entrada|receita)/.test(tVal)) type = 'income';
    }
    const amount = Math.abs(rawAmt);
    results.push({
      date,
      amount,
      type,
      description,
      fitid: '',
      dedup_hash: buildStatementDedupHash(accountId, date, amount, type, '', description),
    });
  }
  return results;
}

export function parseJsonStatement(text: string, accountId: number): ParsedStatementLine[] {
  const parsed = JSON.parse(text);
  const arr = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.transactions) ? parsed.transactions : [];
  const results: ParsedStatementLine[] = [];
  for (const row of arr) {
    const date = normalizeDateFlexible(String(row.date || row.data || ''));
    const rawAmt = Number(row.amount ?? row.valor ?? 0);
    if (!Number.isFinite(rawAmt) || rawAmt === 0) continue;
    const type: 'income' | 'expense' =
      row.type === 'expense' || row.type === 'income'
        ? row.type
        : rawAmt >= 0
          ? 'income'
          : 'expense';
    const amount = Math.abs(rawAmt);
    const description = String(row.description || row.descricao || 'Movimento JSON');
    const fitid = String(row.fitid || row.id || '');
    results.push({
      date,
      amount,
      type,
      description,
      fitid,
      dedup_hash: buildStatementDedupHash(accountId, date, amount, type, fitid, description),
    });
  }
  return results;
}

export function computeMatchScore(
  line: {date: string; amount: number; type: string; description: string},
  tx: {due_date: string; paid_date: string | null; amount: number; type: string; description: string},
): number {
  if (line.type !== tx.type) return 0;
  const amtDiff = Math.abs(line.amount - tx.amount);
  if (amtDiff > Math.max(0.05, line.amount * 0.02)) return 0;

  let score = amtDiff < 0.01 ? 0.6 : 0.4;

  const txDate = tx.paid_date || tx.due_date;
  const dayDiff = Math.abs((Date.parse(line.date) - Date.parse(txDate)) / (1000 * 60 * 60 * 24));
  if (dayDiff === 0) score += 0.25;
  else if (dayDiff <= 3) score += 0.2;
  else if (dayDiff <= 7) score += 0.1;

  const lineWords = new Set(
    line.description
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 3),
  );
  const txWords = tx.description
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3);
  if (lineWords.size > 0 && txWords.length > 0) {
    let hits = 0;
    for (const w of txWords) {
      if (lineWords.has(w)) hits++;
    }
    score += Math.min(0.15, (hits / Math.max(lineWords.size, txWords.length)) * 0.15);
  }
  return Number(Math.min(1, score).toFixed(2));
}
