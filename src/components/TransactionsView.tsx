import React, {useEffect, useState} from 'react';
import {
  AlertTriangle,
  Bot,
  Check,
  Download,
  FileCode2,
  FileSpreadsheet,
  Paperclip,
  Plus,
  Printer,
  QrCode,
  RefreshCw,
  Trash2,
  Upload,
} from 'lucide-react';
import {apiDownload, apiFetch, formatBRL, formatDateBR, getAuthToken} from '../lib/api';
import type {
  Account,
  Category,
  CompanySettings,
  Contact,
  CostCenter,
  ProfileType,
  Transaction,
  TransactionSplit,
} from '../types';

export const TransactionsView: React.FC<{
  profileType: ProfileType;
  accounts: Account[];
  categories: Category[];
  costCenters: CostCenter[];
  company: CompanySettings;
  onRefresh: () => void;
}> = ({profileType, accounts, categories, costCenters, company, onRefresh}) => {
  const [subTab, setSubTab] = useState<'list' | 'recurrences' | 'xml' | 'spreadsheet'>('list');
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [recurrences, setRecurrences] = useState<Array<Record<string, unknown> & {id: number; description: string; type: string; amount: number; frequency: string; next_due_date: string; category_name?: string}>>([]);

  // Filters
  const [filterType, setFilterType] = useState('all');
  const [filterStatus, setFilterStatus] = useState('all');
  const [searchQ, setSearchQ] = useState('');
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [batchCostCenterId, setBatchCostCenterId] = useState('');
  const [err, setErr] = useState('');

  // Form Modal
  const [showTxModal, setShowTxModal] = useState(false);
  const [txForm, setTxForm] = useState({
    type: 'expense' as 'income' | 'expense',
    description: '',
    amount: '',
    competence_date: new Date().toISOString().slice(0, 10),
    due_date: new Date().toISOString().slice(0, 10),
    account_id: '',
    category_id: '',
    cost_center_id: '',
    contact_id: '',
    document_number: '',
    payment_method: '',
    installments: '1',
    status: 'pending',
    notes: '',
  });
  const [useSplits, setUseSplits] = useState(false);
  const [splits, setSplits] = useState<TransactionSplit[]>([
    {category_id: null, cost_center_id: null, percentage: 50},
    {category_id: null, cost_center_id: null, percentage: 50},
  ]);
  const [contactAlert, setContactAlert] = useState<{
    hasOverdue: boolean;
    overdueCount: number;
    overdueTotal: number;
    creditExceeded: boolean;
  } | null>(null);

  // Settle Modal (with interest, fine, discount, partial)
  const [settleTx, setSettleTx] = useState<Transaction | null>(null);
  const [settleForm, setSettleForm] = useState({
    paid_date: new Date().toISOString().slice(0, 10),
    account_id: '',
    interest: '0',
    fine: '0',
    discount: '0',
    paid_amount: '',
    is_partial: false,
    residual_due_date: '',
  });

  // Attachments Modal
  const [attTx, setAttTx] = useState<Transaction | null>(null);
  const [attachments, setAttachments] = useState<Array<{id: number; original_name: string; size_bytes: number; created_at: string}>>([]);

  // PIX Modal & Receipt Modal
  const [pixModal, setPixModal] = useState<{tx: Transaction; payload: string; qrDataUrl: string; pixKey: string; amount: number} | null>(null);
  const [receiptTx, setReceiptTx] = useState<Transaction | null>(null);

  // XML NF-e state
  const [parsedXml, setParsedXml] = useState<{
    kind: string;
    direction: string;
    invoiceNumber: string;
    issueDate: string;
    issuerName: string;
    issuerDocument: string;
    recipientName: string;
    totalAmount: number;
    items: Array<{sku: string; name: string; quantity: number; unitCost: number; total: number}>;
    installments: Array<{number: string; dueDate: string; amount: number}>;
  } | null>(null);
  const [rawXmlText, setRawXmlText] = useState('');
  const [xmlCatId, setXmlCatId] = useState('');
  const [xmlAccId, setXmlAccId] = useState('');
  const [xmlEnterStock, setXmlEnterStock] = useState(true);

  // Spreadsheet state
  const [sheetRows, setSheetRows] = useState<Array<{type: string; description: string; amount: number; due_date: string; status: string; document_number: string; category_id: number | null}>>([]);

  // AI Modal
  const [showAiModal, setShowAiModal] = useState(false);
  const [aiText, setAiText] = useState('');
  const [aiFile, setAiFile] = useState<File | null>(null);
  const [aiResults, setAiResults] = useState<Array<Record<string, unknown>>>([]);
  const [aiLoading, setAiLoading] = useState(false);

  // Recurrence form
  const [recForm, setRecForm] = useState({
    type: 'expense',
    description: '',
    amount: '',
    frequency: 'monthly',
    start_date: new Date().toISOString().slice(0, 10),
    account_id: '',
    category_id: '',
    cost_center_id: '',
    generate_immediately: true,
    horizon_days: '30',
  });

  const loadAll = async () => {
    const qs = new URLSearchParams();
    if (filterType !== 'all') qs.set('type', filterType);
    if (filterStatus !== 'all') qs.set('status', filterStatus);
    if (searchQ.trim()) qs.set('q', searchQ.trim());

    const [txs, cts, recs] = await Promise.all([
      apiFetch<Transaction[]>(`/api/transactions?${qs.toString()}`),
      apiFetch<Contact[]>('/api/contacts'),
      apiFetch<Array<Record<string, unknown> & {id: number; description: string; type: string; amount: number; frequency: string; next_due_date: string; category_name?: string}>>('/api/recurrences'),
    ]);
    setTransactions(txs);
    setContacts(cts);
    setRecurrences(recs);
  };

  useEffect(() => {
    void loadAll();
  }, [profileType, filterType, filterStatus]);

  const checkContactAlerts = async (contactId: string) => {
    if (!contactId) {
      setContactAlert(null);
      return;
    }
    const ct = contacts.find((c) => c.id === Number(contactId));
    if (ct?.default_category_id && !txForm.category_id) {
      setTxForm((f) => ({...f, category_id: String(ct.default_category_id)}));
    }
    const res = await apiFetch<{hasOverdue: boolean; overdueCount: number; overdueTotal: number; creditExceeded: boolean}>(
      `/api/contacts/${contactId}/alerts`,
    );
    setContactAlert(res);
  };

  const saveTx = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    try {
      await apiFetch('/api/transactions', {
        method: 'POST',
        body: JSON.stringify({
          ...txForm,
          amount: Number(txForm.amount),
          installments: Number(txForm.installments || 1),
          account_id: txForm.account_id ? Number(txForm.account_id) : null,
          category_id: txForm.category_id ? Number(txForm.category_id) : null,
          cost_center_id: txForm.cost_center_id ? Number(txForm.cost_center_id) : null,
          contact_id: txForm.contact_id ? Number(txForm.contact_id) : null,
          splits: useSplits ? splits : [],
        }),
      });
      setShowTxModal(false);
      await loadAll();
      onRefresh();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Erro ao salvar lançamento.');
    }
  };

  const quickSettle = async (tx: Transaction) => {
    setErr('');
    try {
      await apiFetch(`/api/transactions/${tx.id}/settle`, {
        method: 'POST',
        body: JSON.stringify({paid_date: new Date().toISOString().slice(0, 10)}),
      });
      await loadAll();
      onRefresh();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Erro ao baixar título.');
    }
  };

  const submitSettleModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settleTx) return;
    setErr('');
    try {
      await apiFetch(`/api/transactions/${settleTx.id}/settle`, {
        method: 'POST',
        body: JSON.stringify({
          ...settleForm,
          account_id: settleForm.account_id ? Number(settleForm.account_id) : null,
          interest: Number(settleForm.interest || 0),
          fine: Number(settleForm.fine || 0),
          discount: Number(settleForm.discount || 0),
          paid_amount: Number(settleForm.paid_amount),
        }),
      });
      setSettleTx(null);
      await loadAll();
      onRefresh();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Erro ao registrar baixa.');
    }
  };

  const runBatch = async (action: 'settle' | 'reopen' | 'apply_cost_center' | 'delete') => {
    if (selectedIds.length === 0) return;
    setErr('');
    try {
      await apiFetch('/api/transactions/batch', {
        method: 'POST',
        body: JSON.stringify({
          ids: selectedIds,
          action,
          cost_center_id: batchCostCenterId ? Number(batchCostCenterId) : null,
        }),
      });
      setSelectedIds([]);
      await loadAll();
      onRefresh();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Erro na ação em lote.');
    }
  };

  const openAttachments = async (tx: Transaction) => {
    setAttTx(tx);
    const list = await apiFetch<Array<{id: number; original_name: string; size_bytes: number; created_at: string}>>(
      `/api/transactions/${tx.id}/attachments`,
    );
    setAttachments(list);
  };

  const uploadAttachment = async (file: File) => {
    if (!attTx) return;
    const fd = new FormData();
    fd.append('file', file);
    await apiFetch(`/api/transactions/${attTx.id}/attachments`, {method: 'POST', body: fd});
    await openAttachments(attTx);
    await loadAll();
  };

  const openPix = async (tx: Transaction) => {
    const res = await apiFetch<{payload: string; qrDataUrl: string; pixKey: string; amount: number}>(
      `/api/transactions/${tx.id}/pix`,
    );
    setPixModal({tx, ...res});
  };

  const handleXmlUpload = async (file: File) => {
    const text = await file.text();
    setRawXmlText(text);
    const res = await apiFetch<typeof parsedXml>('/api/transactions/parse-xml', {
      method: 'POST',
      body: JSON.stringify({xml: text}),
    });
    setParsedXml(res);
  };

  const confirmXmlImport = async () => {
    if (!parsedXml) return;
    await apiFetch('/api/transactions/import-xml', {
      method: 'POST',
      body: JSON.stringify({
        parsed: parsedXml,
        account_id: xmlAccId ? Number(xmlAccId) : null,
        category_id: xmlCatId ? Number(xmlCatId) : null,
        create_stock_entry: xmlEnterStock,
        raw_xml: rawXmlText,
      }),
    });
    setParsedXml(null);
    setRawXmlText('');
    setSubTab('list');
    await loadAll();
    onRefresh();
  };

  const handleSpreadsheetPreview = async (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    const res = await apiFetch<{rows: typeof sheetRows}>('/api/transactions/preview-spreadsheet', {
      method: 'POST',
      body: fd,
    });
    setSheetRows(res.rows);
  };

  const confirmSpreadsheet = async () => {
    await apiFetch('/api/transactions/import-batch', {
      method: 'POST',
      body: JSON.stringify({rows: sheetRows}),
    });
    setSheetRows([]);
    setSubTab('list');
    await loadAll();
    onRefresh();
  };

  const runAiExtract = async () => {
    setAiLoading(true);
    setErr('');
    try {
      const fd = new FormData();
      fd.append('text', aiText);
      if (aiFile) fd.append('file', aiFile);
      const res = await apiFetch<{transactions: Array<Record<string, unknown>>}>('/api/ai/extract-transactions', {
        method: 'POST',
        body: fd,
      });
      setAiResults(res.transactions || []);
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Erro na extração via IA.');
    } finally {
      setAiLoading(false);
    }
  };

  const confirmAiResult = async (item: Record<string, unknown>, attachSource: boolean) => {
    const created = await apiFetch<{id: number}>('/api/transactions', {
      method: 'POST',
      body: JSON.stringify({
        type: item.type === 'income' ? 'income' : 'expense',
        description: String(item.description || 'Lançamento IA'),
        amount: Number(item.amount || 0),
        due_date: String(item.due_date || new Date().toISOString().slice(0, 10)),
        competence_date: String(item.competence_date || item.due_date || new Date().toISOString().slice(0, 10)),
        document_number: String(item.document_number || ''),
        payment_method: String(item.payment_method || ''),
      }),
    });
    if (attachSource && aiFile && created.id) {
      const fd = new FormData();
      fd.append('file', aiFile);
      await apiFetch(`/api/transactions/${created.id}/attachments`, {method: 'POST', body: fd});
    }
    setAiResults((prev) => prev.filter((x) => x !== item));
    await loadAll();
    onRefresh();
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white">Contas a Pagar e Receber</h2>
          <p className="text-xs text-slate-500">Parcelamento até 24x, rateios 100%, baixas parciais, recorrências, NF-e XML e IA.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowAiModal(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <Bot className="h-4 w-4 text-emerald-600" /> Lançar com IA / PDF
          </button>
          <button
            type="button"
            onClick={() => setShowTxModal(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-medium text-white hover:bg-emerald-700"
          >
            <Plus className="h-4 w-4" /> Novo Lançamento
          </button>
        </div>
      </div>

      {/* Sub-tabs */}
      <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
        {[
          {id: 'list', label: 'Lançamentos'},
          {id: 'recurrences', label: 'Contas Fixas (Recorrências)'},
          {id: 'xml', label: 'Importar NF-e / NFS-e XML'},
          {id: 'spreadsheet', label: 'Importar Planilha'},
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSubTab(t.id as typeof subTab)}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              subTab === t.id
                ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {err && <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{err}</div>}

      {/* SUBTAB 1: TRANSACTIONS LIST */}
      {subTab === 'list' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
            <input
              placeholder="Buscar descrição, NF ou contato..."
              value={searchQ}
              onChange={(e) => setSearchQ(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && loadAll()}
              className="min-w-52 flex-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
            <select value={filterType} onChange={(e) => setFilterType(e.target.value)} className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white">
              <option value="all">Todos os tipos</option>
              <option value="income">A Receber (Entradas)</option>
              <option value="expense">A Pagar (Saídas)</option>
            </select>
            <select value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)} className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white">
              <option value="all">Todos os status</option>
              <option value="pending">Pendente</option>
              <option value="overdue">Vencido</option>
              <option value="paid">Pago / Recebido</option>
            </select>
            <button type="button" onClick={loadAll} className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200">
              Filtrar
            </button>
          </div>

          {selectedIds.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-2.5 text-xs dark:border-emerald-900 dark:bg-emerald-950/30">
              <span className="font-medium text-emerald-900 dark:text-emerald-200">{selectedIds.length} selecionado(s)</span>
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" onClick={() => runBatch('settle')} className="rounded bg-emerald-600 px-2.5 py-1 text-white hover:bg-emerald-700">Baixar</button>
                <button type="button" onClick={() => runBatch('reopen')} className="rounded border border-slate-300 bg-white px-2.5 py-1 text-slate-700">Reabrir</button>
                <select value={batchCostCenterId} onChange={(e) => setBatchCostCenterId(e.target.value)} className="rounded border border-slate-300 bg-white px-2 py-1 text-slate-700">
                  <option value="">Centro de Custo...</option>
                  {costCenters.map((cc) => <option key={cc.id} value={cc.id}>{cc.name}</option>)}
                </select>
                <button type="button" onClick={() => runBatch('apply_cost_center')} className="rounded border border-slate-300 bg-white px-2.5 py-1 text-slate-700">Aplicar CC</button>
                <button type="button" onClick={() => runBatch('delete')} className="rounded bg-rose-600 px-2.5 py-1 text-white hover:bg-rose-700">Excluir</button>
              </div>
            </div>
          )}

          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-300">
                <tr>
                  <th className="w-8 px-3 py-2.5">
                    <input
                      type="checkbox"
                      checked={transactions.length > 0 && selectedIds.length === transactions.length}
                      onChange={(e) => setSelectedIds(e.target.checked ? transactions.map((t) => t.id) : [])}
                    />
                  </th>
                  <th className="px-3 py-2.5">Vencimento</th>
                  <th className="px-3 py-2.5">Descrição / NF</th>
                  <th className="px-3 py-2.5">Categoria / CC</th>
                  <th className="px-3 py-2.5">Contato</th>
                  <th className="px-3 py-2.5">Status</th>
                  <th className="px-3 py-2.5 text-right">Valor</th>
                  <th className="px-3 py-2.5 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {transactions.length === 0 ? (
                  <tr><td colSpan={8} className="px-4 py-8 text-center text-slate-500">Nenhum lançamento encontrado.</td></tr>
                ) : (
                  transactions.map((tx) => (
                    <tr key={tx.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="px-3 py-2.5">
                        <input
                          type="checkbox"
                          checked={selectedIds.includes(tx.id)}
                          onChange={(e) =>
                            setSelectedIds(e.target.checked ? [...selectedIds, tx.id] : selectedIds.filter((id) => id !== tx.id))
                          }
                        />
                      </td>
                      <td className="px-3 py-2.5 font-mono whitespace-nowrap">{formatDateBR(tx.due_date)}</td>
                      <td className="px-3 py-2.5">
                        <div className="font-medium text-slate-900 dark:text-white">{tx.description}</div>
                        <div className="text-[11px] text-slate-500">
                          {tx.document_number ? `Doc ${tx.document_number} · ` : ''}
                          {tx.account_name || 'Sem conta'}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-slate-600 dark:text-slate-300">
                        {tx.splits && tx.splits.length > 0
                          ? `Rateio (${tx.splits.length} itens)`
                          : `${tx.category_name || '—'}${tx.cost_center_name ? ` · ${tx.cost_center_name}` : ''}`}
                      </td>
                      <td className="px-3 py-2.5">{tx.contact_name || '—'}</td>
                      <td className="px-3 py-2.5">
                        <span
                          className={`font-medium ${
                            tx.status === 'paid'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : tx.status === 'overdue'
                                ? 'text-rose-600'
                                : tx.status === 'cancelled'
                                  ? 'text-slate-400'
                                  : 'text-amber-700 dark:text-amber-400'
                          }`}
                        >
                          {tx.status === 'paid' ? 'Quitado' : tx.status === 'overdue' ? 'Vencido' : tx.status === 'cancelled' ? 'Cancelado' : 'Pendente'}
                        </span>
                      </td>
                      <td className={`px-3 py-2.5 text-right font-mono font-semibold tabular-nums whitespace-nowrap ${tx.type === 'income' ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600'}`}>
                        {tx.type === 'income' ? '+' : '-'}{formatBRL(tx.amount)}
                      </td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {tx.status !== 'paid' && tx.status !== 'cancelled' && (
                            <>
                              <button
                                type="button"
                                title="Baixa integral rápida"
                                onClick={() => quickSettle(tx)}
                                className="rounded bg-emerald-600 p-1 text-white hover:bg-emerald-700"
                              >
                                <Check className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setSettleTx(tx);
                                  setSettleForm({
                                    paid_date: new Date().toISOString().slice(0, 10),
                                    account_id: tx.account_id ? String(tx.account_id) : (accounts[0]?.id ? String(accounts[0].id) : ''),
                                    interest: '0',
                                    fine: '0',
                                    discount: '0',
                                    paid_amount: String(tx.amount),
                                    is_partial: false,
                                    residual_due_date: '',
                                  });
                                }}
                                className="rounded border border-slate-200 px-1.5 py-0.5 text-[11px] hover:bg-slate-100 dark:border-slate-700"
                              >
                                Baixa/Parcial
                              </button>
                            </>
                          )}
                          {tx.type === 'income' && tx.status !== 'paid' && (
                            <button type="button" title="Cobrança PIX" onClick={() => openPix(tx)} className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-emerald-700">
                              <QrCode className="h-3.5 w-3.5" />
                            </button>
                          )}
                          <button type="button" title="Recibo A4" onClick={() => setReceiptTx(tx)} className="rounded p-1 text-slate-500 hover:bg-slate-100">
                            <Printer className="h-3.5 w-3.5" />
                          </button>
                          <button type="button" title="Anexos" onClick={() => openAttachments(tx)} className="inline-flex items-center gap-0.5 rounded p-1 text-slate-500 hover:bg-slate-100">
                            <Paperclip className="h-3.5 w-3.5" />
                            {(tx.attachment_count || 0) > 0 && <span className="font-mono text-[10px]">{tx.attachment_count}</span>}
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await apiFetch(`/api/transactions/${tx.id}`, {method: 'DELETE'});
                                await loadAll();
                                onRefresh();
                              } catch (error) {
                                setErr(error instanceof Error ? error.message : 'Erro ao excluir.');
                              }
                            }}
                            className="rounded p-1 text-slate-400 hover:text-rose-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUBTAB 2: RECURRENCES */}
      {subTab === 'recurrences' && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="text-xs font-medium text-slate-700 dark:text-slate-300">Gerar próximos vencimentos de todas as contas fixas:</div>
            <div className="flex flex-wrap gap-2">
              {[30, 60, 90].map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={async () => {
                    await apiFetch('/api/recurrences/generate', {method: 'POST', body: JSON.stringify({days: d})});
                    await loadAll();
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium hover:bg-slate-50 dark:border-slate-700"
                >
                  <RefreshCw className="h-3.5 w-3.5" /> Próximos {d} dias
                </button>
              ))}
              <button
                type="button"
                onClick={async () => {
                  await apiFetch('/api/recurrences/generate', {method: 'POST', body: JSON.stringify({one_cycle: true})});
                  await loadAll();
                }}
                className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700"
              >
                +1 Ciclo
              </button>
            </div>
          </div>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await apiFetch('/api/recurrences', {
                method: 'POST',
                body: JSON.stringify({
                  ...recForm,
                  amount: Number(recForm.amount),
                  horizon_days: Number(recForm.horizon_days),
                }),
              });
              setRecForm({...recForm, description: '', amount: ''});
              await loadAll();
            }}
            className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 md:grid-cols-6"
          >
            <select value={recForm.type} onChange={(e) => setRecForm({...recForm, type: e.target.value})} className="rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white">
              <option value="expense">A Pagar</option>
              <option value="income">A Receber</option>
            </select>
            <input required placeholder="Descrição (ex.: Aluguel)" value={recForm.description} onChange={(e) => setRecForm({...recForm, description: e.target.value})} className="rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white" />
            <input required type="number" step="0.01" placeholder="Valor R$" value={recForm.amount} onChange={(e) => setRecForm({...recForm, amount: e.target.value})} className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono dark:border-slate-700 dark:bg-slate-800 dark:text-white" />
            <select value={recForm.frequency} onChange={(e) => setRecForm({...recForm, frequency: e.target.value})} className="rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white">
              <option value="weekly">Semanal</option>
              <option value="monthly">Mensal</option>
              <option value="quarterly">Trimestral</option>
              <option value="yearly">Anual</option>
            </select>
            <input type="date" value={recForm.start_date} onChange={(e) => setRecForm({...recForm, start_date: e.target.value})} className="rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white" />
            <button type="submit" className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-medium text-white hover:bg-emerald-700">Cadastrar Regra</button>
          </form>

          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-300">
                <tr>
                  <th className="px-4 py-2.5">Descrição</th>
                  <th className="px-4 py-2.5">Frequência</th>
                  <th className="px-4 py-2.5">Próximo Vencimento</th>
                  <th className="px-4 py-2.5 text-right">Valor</th>
                  <th className="px-4 py-2.5 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {recurrences.map((r) => (
                  <tr key={r.id}>
                    <td className="px-4 py-2.5 font-medium">{r.description}</td>
                    <td className="px-4 py-2.5">{r.frequency}</td>
                    <td className="px-4 py-2.5 font-mono">{formatDateBR(r.next_due_date)}</td>
                    <td className="px-4 py-2.5 text-right font-mono">{formatBRL(r.amount)}</td>
                    <td className="px-4 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={async () => {
                          await apiFetch(`/api/recurrences/${r.id}`, {method: 'DELETE'});
                          await loadAll();
                        }}
                        className="text-slate-400 hover:text-rose-600"
                      >
                        <Trash2 className="inline h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUBTAB 3: XML NF-e / NFS-e */}
      {subTab === 'xml' && (
        <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Importador Offline de XML NF-e / NFS-e</h3>
              <p className="text-xs text-slate-500">Extrai emitente, parcelas (dup) e produtos (det) gerando títulos e entrada de estoque juntos.</p>
            </div>
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-700">
              <FileCode2 className="h-4 w-4" /> Selecionar XML Fiscal
              <input type="file" accept=".xml" className="hidden" onChange={(e) => e.target.files?.[0] && handleXmlUpload(e.target.files[0])} />
            </label>
          </div>

          {parsedXml && (
            <div className="space-y-4 border-t border-slate-200 pt-4 dark:border-slate-800">
              <div className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-3">
                <div><span className="text-slate-500">Nota:</span> <strong>{parsedXml.kind} #{parsedXml.invoiceNumber}</strong></div>
                <div><span className="text-slate-500">Emitente:</span> <strong>{parsedXml.issuerName} ({parsedXml.issuerDocument})</strong></div>
                <div><span className="text-slate-500">Total:</span> <strong className="font-mono">{formatBRL(parsedXml.totalAmount)}</strong></div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <select value={xmlAccId} onChange={(e) => setXmlAccId(e.target.value)} className="rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white">
                  <option value="">Conta Financeira...</option>
                  {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
                <select value={xmlCatId} onChange={(e) => setXmlCatId(e.target.value)} className="rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white">
                  <option value="">Categoria...</option>
                  {categories.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
                </select>
                {profileType === 'business' && (
                  <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                    <input type="checkbox" checked={xmlEnterStock} onChange={(e) => setXmlEnterStock(e.target.checked)} />
                    Dar entrada automática de {parsedXml.items.length} produto(s) no estoque
                  </label>
                )}
              </div>

              <button type="button" onClick={confirmXmlImport} className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-700">
                Confirmar Importação ({parsedXml.installments.length} parcela(s))
              </button>
            </div>
          )}
        </div>
      )}

      {/* SUBTAB 4: SPREADSHEET IMPORT */}
      {subTab === 'spreadsheet' && (
        <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Importador de Planilha (.xlsx / .csv)</h3>
              <p className="text-xs text-slate-500">Sugere categorias automaticamente pelas palavras-chave do Plano de Contas.</p>
            </div>
            <div className="flex gap-2">
              <button type="button" onClick={() => apiDownload('/api/transactions/spreadsheet-template', 'modelo_lancamentos.xlsx')} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium dark:border-slate-700">
                <Download className="h-4 w-4" /> Baixar Modelo
              </button>
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-medium text-white hover:bg-emerald-700">
                <FileSpreadsheet className="h-4 w-4" /> Enviar Planilha
                <input type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={(e) => e.target.files?.[0] && handleSpreadsheetPreview(e.target.files[0])} />
              </label>
            </div>
          </div>

          {sheetRows.length > 0 && (
            <div className="space-y-3">
              <div className="max-h-64 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-800">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-800">
                    <tr>
                      <th className="px-3 py-2">Data</th>
                      <th className="px-3 py-2">Descrição</th>
                      <th className="px-3 py-2">Categoria Sugerida</th>
                      <th className="px-3 py-2 text-right">Valor</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {sheetRows.map((r, i) => (
                      <tr key={i}>
                        <td className="px-3 py-2 font-mono">{formatDateBR(r.due_date)}</td>
                        <td className="px-3 py-2">{r.description}</td>
                        <td className="px-3 py-2">
                          <select
                            value={r.category_id || ''}
                            onChange={(e) => {
                              const copy = [...sheetRows];
                              copy[i].category_id = e.target.value ? Number(e.target.value) : null;
                              setSheetRows(copy);
                            }}
                            className="rounded border border-slate-200 px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-800"
                          >
                            <option value="">Sem categoria</option>
                            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                          </select>
                        </td>
                        <td className="px-3 py-2 text-right font-mono">{formatBRL(r.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <button type="button" onClick={confirmSpreadsheet} className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-700">
                Confirmar Importação ({sheetRows.length} linhas)
              </button>
            </div>
          )}
        </div>
      )}

      {/* NEW TRANSACTION MODAL */}
      {showTxModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form onSubmit={saveTx} className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">Novo Lançamento Financeiro</h3>
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">Tipo</label>
                <select value={txForm.type} onChange={(e) => setTxForm({...txForm, type: e.target.value as 'income' | 'expense'})} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white">
                  <option value="expense">A Pagar (Despesa)</option>
                  <option value="income">A Receber (Receita)</option>
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">Descrição</label>
                <input required value={txForm.description} onChange={(e) => setTxForm({...txForm, description: e.target.value})} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">Valor Total (R$)</label>
                <input required type="number" step="0.01" value={txForm.amount} onChange={(e) => setTxForm({...txForm, amount: e.target.value})} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono dark:border-slate-700 dark:bg-slate-800 dark:text-white" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">Vencimento</label>
                <input required type="date" value={txForm.due_date} onChange={(e) => setTxForm({...txForm, due_date: e.target.value})} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">Parcelas (1x a 24x)</label>
                <input type="number" min={1} max={24} value={txForm.installments} onChange={(e) => setTxForm({...txForm, installments: e.target.value})} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono dark:border-slate-700 dark:bg-slate-800 dark:text-white" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">Conta</label>
                <select value={txForm.account_id} onChange={(e) => setTxForm({...txForm, account_id: e.target.value})} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white">
                  <option value="">Selecionar...</option>
                  {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">Cliente / Fornecedor</label>
                <select
                  value={txForm.contact_id}
                  onChange={(e) => {
                    setTxForm({...txForm, contact_id: e.target.value});
                    void checkContactAlerts(e.target.value);
                  }}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                >
                  <option value="">Nenhum</option>
                  {contacts.map((ct) => <option key={ct.id} value={ct.id}>{ct.name}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">Documento / NF</label>
                <input value={txForm.document_number} onChange={(e) => setTxForm({...txForm, document_number: e.target.value})} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white" />
              </div>
            </div>

            {contactAlert && (contactAlert.hasOverdue || contactAlert.creditExceeded) && (
              <div className="mt-3 flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>
                  Alerta do cliente: {contactAlert.hasOverdue ? `${contactAlert.overdueCount} título(s) vencido(s) (${formatBRL(contactAlert.overdueTotal)})` : ''}
                  {contactAlert.creditExceeded ? ' · Limite de crédito excedido!' : ''}
                </span>
              </div>
            )}

            <div className="mt-4 border-t border-slate-100 pt-3 dark:border-slate-800">
              <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                <input type="checkbox" checked={useSplits} onChange={(e) => setUseSplits(e.target.checked)} />
                Ratear por Centro de Custo / Categoria (soma 100%)
              </label>

              {!useSplits ? (
                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <select value={txForm.category_id} onChange={(e) => setTxForm({...txForm, category_id: e.target.value})} className="rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white">
                    <option value="">Categoria...</option>
                    {categories.filter((c) => c.type === txForm.type).map((c) => (
                      <option key={c.id} value={c.id}>{c.code} · {c.name}</option>
                    ))}
                  </select>
                  <select value={txForm.cost_center_id} onChange={(e) => setTxForm({...txForm, cost_center_id: e.target.value})} className="rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white">
                    <option value="">Centro de Custo...</option>
                    {costCenters.map((cc) => <option key={cc.id} value={cc.id}>{cc.code} · {cc.name}</option>)}
                  </select>
                </div>
              ) : (
                <div className="mt-3 space-y-2">
                  {splits.map((sp, idx) => (
                    <div key={idx} className="flex items-center gap-2">
                      <select
                        value={sp.category_id || ''}
                        onChange={(e) => {
                          const next = [...splits];
                          next[idx].category_id = e.target.value ? Number(e.target.value) : null;
                          setSplits(next);
                        }}
                        className="flex-1 rounded-lg border border-slate-200 px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
                      >
                        <option value="">Categoria...</option>
                        {categories.filter((c) => c.type === txForm.type).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                      </select>
                      <select
                        value={sp.cost_center_id || ''}
                        onChange={(e) => {
                          const next = [...splits];
                          next[idx].cost_center_id = e.target.value ? Number(e.target.value) : null;
                          setSplits(next);
                        }}
                        className="flex-1 rounded-lg border border-slate-200 px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
                      >
                        <option value="">Centro de Custo...</option>
                        {costCenters.map((cc) => <option key={cc.id} value={cc.id}>{cc.name}</option>)}
                      </select>
                      <input
                        type="number"
                        step="0.01"
                        value={sp.percentage}
                        onChange={(e) => {
                          const next = [...splits];
                          next[idx].percentage = Number(e.target.value);
                          setSplits(next);
                        }}
                        className="w-20 rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-mono dark:border-slate-700 dark:bg-slate-800"
                      />
                      <span className="text-xs">%</span>
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() => setSplits([...splits, {category_id: null, cost_center_id: null, percentage: 0}])}
                    className="text-xs font-medium text-emerald-600 hover:underline"
                  >
                    + Adicionar linha de rateio
                  </button>
                </div>
              )}
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setShowTxModal(false)} className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium dark:border-slate-700">Cancelar</button>
              <button type="submit" className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-700">Salvar Lançamento</button>
            </div>
          </form>
        </div>
      )}

      {/* SETTLE WITH CHARGES / PARTIAL MODAL */}
      {settleTx && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form onSubmit={submitSettleModal} className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">Baixa com Encargos / Parcial</h3>
            <p className="mt-1 text-xs text-slate-500">{settleTx.description} · Original {formatBRL(settleTx.amount)}</p>
            <div className="mt-4 grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium">Data Pagamento</label>
                <input type="date" value={settleForm.paid_date} onChange={(e) => setSettleForm({...settleForm, paid_date: e.target.value})} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800" />
              </div>
              <div>
                <label className="block text-xs font-medium">Conta</label>
                <select value={settleForm.account_id} onChange={(e) => setSettleForm({...settleForm, account_id: e.target.value})} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800">
                  {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium">Juros (+)</label>
                <input type="number" step="0.01" value={settleForm.interest} onChange={(e) => setSettleForm({...settleForm, interest: e.target.value})} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-mono dark:border-slate-700 dark:bg-slate-800" />
              </div>
              <div>
                <label className="block text-xs font-medium">Multa (+)</label>
                <input type="number" step="0.01" value={settleForm.fine} onChange={(e) => setSettleForm({...settleForm, fine: e.target.value})} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-mono dark:border-slate-700 dark:bg-slate-800" />
              </div>
              <div>
                <label className="block text-xs font-medium">Desconto (-)</label>
                <input type="number" step="0.01" value={settleForm.discount} onChange={(e) => setSettleForm({...settleForm, discount: e.target.value})} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-mono dark:border-slate-700 dark:bg-slate-800" />
              </div>
              <div>
                <label className="block text-xs font-medium">Valor Pago Efetivo</label>
                <input required type="number" step="0.01" value={settleForm.paid_amount} onChange={(e) => setSettleForm({...settleForm, paid_amount: e.target.value})} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-mono dark:border-slate-700 dark:bg-slate-800" />
              </div>
            </div>
            <label className="mt-3 flex items-center gap-2 text-xs">
              <input type="checkbox" checked={settleForm.is_partial} onChange={(e) => setSettleForm({...settleForm, is_partial: e.target.checked})} />
              Pagamento parcial (gerar título residual com saldo restante)
            </label>
            {settleForm.is_partial && (
              <div className="mt-2">
                <label className="block text-xs font-medium">Vencimento do saldo residual</label>
                <input type="date" value={settleForm.residual_due_date} onChange={(e) => setSettleForm({...settleForm, residual_due_date: e.target.value})} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800" />
              </div>
            )}
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setSettleTx(null)} className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs">Cancelar</button>
              <button type="submit" className="rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-emerald-700">Confirmar Baixa</button>
            </div>
          </form>
        </div>
      )}

      {/* ATTACHMENTS MODAL */}
      {attTx && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">Cofre de Anexos · #{attTx.id}</h3>
            <p className="text-xs text-slate-500">{attTx.description}</p>
            <label className="mt-4 inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700">
              <Upload className="h-3.5 w-3.5" /> Enviar Comprovante (PDF, Imagem, XML)
              <input type="file" accept=".pdf,.png,.jpg,.jpeg,.webp,.xml" className="hidden" onChange={(e) => e.target.files?.[0] && uploadAttachment(e.target.files[0])} />
            </label>
            <div className="mt-4 divide-y divide-slate-100 rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
              {attachments.length === 0 ? (
                <div className="p-4 text-center text-xs text-slate-500">Nenhum anexo salvo neste lançamento.</div>
              ) : (
                attachments.map((a) => (
                  <div key={a.id} className="flex items-center justify-between px-3 py-2 text-xs">
                    <span className="truncate font-medium">{a.original_name}</span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => apiDownload(`/api/attachments/${a.id}/download?token=${encodeURIComponent(getAuthToken() || '')}`, a.original_name)}
                        className="text-emerald-700 hover:underline"
                      >
                        Baixar
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await apiFetch(`/api/attachments/${a.id}`, {method: 'DELETE'});
                          await openAttachments(attTx);
                          await loadAll();
                        }}
                        className="text-rose-600"
                      >
                        Excluir
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
            <div className="mt-4 flex justify-end">
              <button type="button" onClick={() => setAttTx(null)} className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs">Fechar</button>
            </div>
          </div>
        </div>
      )}

      {/* PIX MODAL */}
      {pixModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-6 text-center dark:border-slate-800 dark:bg-slate-900">
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">Cobrança PIX</h3>
            <p className="mt-1 text-xs text-slate-500">{pixModal.tx.description} · {formatBRL(pixModal.amount)}</p>
            <img src={pixModal.qrDataUrl} alt="QR Code PIX" className="mx-auto mt-4 h-48 w-48 rounded-lg border border-slate-200 p-2" />
            <div className="mt-3 text-left">
              <label className="block text-[11px] font-medium text-slate-500">PIX Copia e Cola</label>
              <textarea readOnly rows={3} value={pixModal.payload} className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 p-2 font-mono text-[10px] dark:border-slate-700 dark:bg-slate-800" />
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => navigator.clipboard?.writeText(pixModal.payload)}
                className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white"
              >
                Copiar Código
              </button>
              <button type="button" onClick={() => setPixModal(null)} className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs">Fechar</button>
            </div>
          </div>
        </div>
      )}

      {/* PRINTABLE A4 LETTERHEAD RECEIPT MODAL */}
      {receiptTx && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-2xl rounded-xl border border-slate-200 bg-white p-8 text-slate-900">
            <div className="flex items-start justify-between border-b border-slate-200 pb-4">
              <div>
                <h2 className="text-xl font-bold">{company.trade_name || company.legal_name || 'CaixaFácil'}</h2>
                <div className="text-xs text-slate-600">
                  {company.document ? `CNPJ/CPF: ${company.document} · ` : ''}{company.address || ''}
                </div>
                <div className="text-xs text-slate-600">{company.phone} · {company.email}</div>
              </div>
              <div className="text-right">
                <div className="text-sm font-bold uppercase">Recibo Financeiro</div>
                <div className="font-mono text-xs text-slate-500">Nº #{receiptTx.id}</div>
              </div>
            </div>
            <div className="my-6 space-y-3 text-sm leading-relaxed">
              <p>
                {receiptTx.type === 'income' ? 'Recebemos de' : 'Pagamos a'}{' '}
                <strong>{receiptTx.contact_name || 'Portador'}</strong>
                {receiptTx.contact_document ? ` (${receiptTx.contact_document})` : ''} a importância de{' '}
                <strong className="font-mono">{formatBRL(receiptTx.paid_amount || receiptTx.amount)}</strong>, referente a{' '}
                <strong>{receiptTx.description}</strong>.
              </p>
              <div className="grid grid-cols-2 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
                <div>Vencimento: <span className="font-mono">{formatDateBR(receiptTx.due_date)}</span></div>
                <div>Data Quitação: <span className="font-mono">{formatDateBR(receiptTx.paid_date)}</span></div>
                <div>Documento/NF: <span className="font-mono">{receiptTx.document_number || '—'}</span></div>
                <div>Forma Pagto: {receiptTx.payment_method || '—'}</div>
              </div>
            </div>
            <div className="mt-10 border-t border-slate-200 pt-4 text-center text-xs text-slate-500">
              {company.footer_text || 'Documento emitido pelo CaixaFácil'}
            </div>
            <div className="mt-6 flex justify-end gap-2 no-print">
              <button type="button" onClick={() => window.print()} className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white">
                <Printer className="h-4 w-4" /> Imprimir Recibo A4
              </button>
              <button type="button" onClick={() => setReceiptTx(null)} className="rounded-lg border border-slate-200 px-4 py-2 text-xs">Fechar</button>
            </div>
          </div>
        </div>
      )}

      {/* AI EXTRACTION MODAL */}
      {showAiModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">Lançar com IA Híbrida / PDF / Imagem</h3>
            <p className="mt-1 text-xs text-slate-500">Cole um texto de boleto/nota ou anexe PDF/foto para extração automática.</p>
            <textarea
              rows={3}
              value={aiText}
              onChange={(e) => setAiText(e.target.value)}
              placeholder="Ex.: Paguei R$ 189,90 de internet Vivo dia 10/12"
              className="mt-3 w-full rounded-lg border border-slate-200 p-3 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
            <div className="mt-3 flex items-center justify-between gap-2">
              <input type="file" accept=".pdf,.png,.jpg,.jpeg,.webp" onChange={(e) => setAiFile(e.target.files?.[0] || null)} className="text-xs" />
              <button type="button" disabled={aiLoading} onClick={runAiExtract} className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-60">
                {aiLoading ? 'Extraindo...' : 'Extrair Lançamentos'}
              </button>
            </div>

            {aiResults.length > 0 && (
              <div className="mt-4 space-y-2 border-t border-slate-200 pt-3 dark:border-slate-800">
                {aiResults.map((it, idx) => (
                  <div key={idx} className="flex items-center justify-between rounded-lg border border-slate-200 p-3 text-xs dark:border-slate-800">
                    <div>
                      <div className="font-semibold">{String(it.description)}</div>
                      <div className="font-mono text-slate-500">{String(it.due_date || '')} · {formatBRL(Number(it.amount || 0))}</div>
                    </div>
                    <button type="button" onClick={() => confirmAiResult(it, Boolean(aiFile))} className="rounded bg-emerald-600 px-3 py-1 text-white">
                      Criar {aiFile ? '+ Anexar' : ''}
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="mt-4 flex justify-end">
              <button type="button" onClick={() => setShowAiModal(false)} className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs">Fechar</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
