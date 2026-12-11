import React, {useEffect, useState} from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  CreditCard,
  Download,
  Edit3,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import {apiDownload, apiFetch, formatBRL, formatDateBR} from '../lib/api';
import type {Account, Category, Contact, CostCenter} from '../types';
import {HelpTip} from './HelpDrawer';

// ---------------- ACCOUNTS & CREDIT CARDS ----------------
export const AccountsView: React.FC<{onRefresh: () => void}> = ({onRefresh}) => {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [editId, setEditId] = useState<number | null>(null);
  const [form, setForm] = useState({
    name: '',
    type: 'checking',
    institution: '',
    initial_balance: '0',
    pix_key: '',
    accounting_code: '',
    credit_limit: '0',
    closing_day: '25',
    due_day: '5',
  });
  const [invoiceModal, setInvoiceModal] = useState<{
    card: Account;
    items: Array<{id: number; description: string; due_date: string; amount: number; status: string; category_name?: string}>;
    openTotal: number;
    closedTotal: number;
  } | null>(null);
  const [selectedInvIds, setSelectedInvIds] = useState<number[]>([]);
  const [payAccountId, setPayAccountId] = useState<string>('');
  const [err, setErr] = useState('');

  const load = async () => {
    const res = await apiFetch<Account[]>('/api/accounts');
    setAccounts(res);
  };

  useEffect(() => {
    void load();
  }, []);

  const saveAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    try {
      const payload = {
        ...form,
        initial_balance: Number(form.initial_balance || 0),
        credit_limit: Number(form.credit_limit || 0),
        closing_day: form.type === 'credit_card' ? Number(form.closing_day || 25) : null,
        due_day: form.type === 'credit_card' ? Number(form.due_day || 5) : null,
      };
      if (editId) {
        await apiFetch(`/api/accounts/${editId}`, {method: 'PUT', body: JSON.stringify(payload)});
      } else {
        await apiFetch('/api/accounts', {method: 'POST', body: JSON.stringify(payload)});
      }
      setShowForm(false);
      setEditId(null);
      await load();
      onRefresh();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Erro ao salvar conta.');
    }
  };

  const openInvoice = async (card: Account) => {
    const res = await apiFetch<{
      card: Account;
      items: Array<{id: number; description: string; due_date: string; amount: number; status: string; category_name?: string}>;
      openTotal: number;
      closedTotal: number;
    }>(`/api/accounts/${card.id}/invoice`);
    setInvoiceModal(res);
    setSelectedInvIds(res.items.filter((i) => i.status !== 'paid').map((i) => i.id));
    const bankAcc = accounts.find((a) => a.type !== 'credit_card');
    if (bankAcc) setPayAccountId(String(bankAcc.id));
  };

  const payInvoice = async () => {
    if (!invoiceModal || !payAccountId || selectedInvIds.length === 0) return;
    await apiFetch(`/api/accounts/${invoiceModal.card.id}/pay-invoice`, {
      method: 'POST',
      body: JSON.stringify({
        transactionIds: selectedInvIds,
        payAccountId: Number(payAccountId),
        paidDate: new Date().toISOString().slice(0, 10),
      }),
    });
    setInvoiceModal(null);
    await load();
    onRefresh();
  };

  const remove = async (id: number) => {
    try {
      await apiFetch(`/api/accounts/${id}`, {method: 'DELETE'});
      await load();
      onRefresh();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Não foi possível excluir.');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white">Contas Bancárias e Cartões</h2>
          <p className="text-xs text-slate-500">Saldos reais, chaves PIX, códigos contábeis e faturas de cartão.</p>
        </div>
        <button
          type="button"
          onClick={() => {
            setEditId(null);
            setForm({
              name: '',
              type: 'checking',
              institution: '',
              initial_balance: '0',
              pix_key: '',
              accounting_code: '',
              credit_limit: '0',
              closing_day: '25',
              due_day: '5',
            });
            setShowForm(true);
          }}
          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-medium text-white hover:bg-emerald-700"
        >
          <Plus className="h-4 w-4" /> Nova Conta / Cartão
        </button>
      </div>

      {err && <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{err}</div>}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
        {accounts.map((acc) => (
          <div key={acc.id} className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="font-semibold text-slate-900 dark:text-white">{acc.name}</div>
                <div className="text-xs text-slate-500">
                  {acc.type} {acc.institution ? `· ${acc.institution}` : ''} {acc.accounting_code ? `· Cód. ${acc.accounting_code}` : ''}
                </div>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setEditId(acc.id);
                    setForm({
                      name: acc.name,
                      type: acc.type,
                      institution: acc.institution || '',
                      initial_balance: String(acc.initial_balance),
                      pix_key: acc.pix_key || '',
                      accounting_code: acc.accounting_code || '',
                      credit_limit: String(acc.credit_limit || 0),
                      closing_day: String(acc.closing_day || 25),
                      due_day: String(acc.due_day || 5),
                    });
                    setShowForm(true);
                  }}
                  className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
                >
                  <Edit3 className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => remove(acc.id)}
                  className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {acc.type === 'credit_card' ? (
              <div className="mt-4 space-y-2 border-t border-slate-100 pt-3 dark:border-slate-800">
                <div className="flex justify-between text-xs">
                  <span className="text-slate-500">Fatura em aberto</span>
                  <span className="font-mono font-semibold text-rose-600">{formatBRL(acc.open_invoice || 0)}</span>
                </div>
                <div className="flex justify-between text-xs text-slate-500">
                  <span>Limite: {formatBRL(acc.credit_limit)}</span>
                  <span>Fecha dia {acc.closing_day} · Vence {acc.due_day}</span>
                </div>
                <button
                  type="button"
                  onClick={() => openInvoice(acc)}
                  className="mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  <CreditCard className="h-3.5 w-3.5" /> Ver Fatura / Pagar
                </button>
              </div>
            ) : (
              <div className="mt-4 border-t border-slate-100 pt-3 dark:border-slate-800">
                <div className="text-xs text-slate-500">Saldo Atual</div>
                <div className={`font-mono text-xl font-bold tabular-nums ${(acc.current_balance || 0) >= 0 ? 'text-slate-900 dark:text-white' : 'text-rose-600'}`}>
                  {formatBRL(acc.current_balance)}
                </div>
                {acc.pix_key && <div className="mt-1 truncate text-[11px] text-slate-500">PIX: {acc.pix_key}</div>}
              </div>
            )}
          </div>
        ))}
      </div>

      {showForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form onSubmit={saveAccount} className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">
              {editId ? 'Editar Conta / Cartão' : 'Nova Conta / Cartão'}
            </h3>
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">Nome</label>
                <input required value={form.name} onChange={(e) => setForm({...form, name: e.target.value})} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">Tipo</label>
                <select value={form.type} onChange={(e) => setForm({...form, type: e.target.value})} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white">
                  <option value="checking">Conta Corrente</option>
                  <option value="savings">Poupança / Aplicação</option>
                  <option value="cash">Caixa Físico / Gaveta</option>
                  <option value="credit_card">Cartão de Crédito</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">Instituição</label>
                <input value={form.institution} onChange={(e) => setForm({...form, institution: e.target.value})} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                  Código Contábil <HelpTip title="Código Contábil" text="Código reduzido/analítico para exportação em partida dobrada (ex.: 1.1.1.02)." />
                </label>
                <input value={form.accounting_code} onChange={(e) => setForm({...form, accounting_code: e.target.value})} placeholder="1.1.1.02" className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-mono dark:border-slate-700 dark:bg-slate-800 dark:text-white" />
              </div>

              {form.type === 'credit_card' ? (
                <>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">Limite (R$)</label>
                    <input type="number" step="0.01" value={form.credit_limit} onChange={(e) => setForm({...form, credit_limit: e.target.value})} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-mono dark:border-slate-700 dark:bg-slate-800 dark:text-white" />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">Fechamento</label>
                      <input type="number" min={1} max={31} value={form.closing_day} onChange={(e) => setForm({...form, closing_day: e.target.value})} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-mono dark:border-slate-700 dark:bg-slate-800 dark:text-white" />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">Vencimento</label>
                      <input type="number" min={1} max={31} value={form.due_day} onChange={(e) => setForm({...form, due_day: e.target.value})} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-mono dark:border-slate-700 dark:bg-slate-800 dark:text-white" />
                    </div>
                  </div>
                </>
              ) : (
                <>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">Saldo Inicial (R$)</label>
                    <input type="number" step="0.01" value={form.initial_balance} onChange={(e) => setForm({...form, initial_balance: e.target.value})} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-mono dark:border-slate-700 dark:bg-slate-800 dark:text-white" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">Chave PIX</label>
                    <input value={form.pix_key} onChange={(e) => setForm({...form, pix_key: e.target.value})} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white" />
                  </div>
                </>
              )}
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setShowForm(false)} className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 dark:border-slate-700 dark:text-slate-300">Cancelar</button>
              <button type="submit" className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-700">Salvar</button>
            </div>
          </form>
        </div>
      )}

      {invoiceModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-xl rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">
              Fatura · {invoiceModal.card.name}
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              Total em aberto: <strong className="font-mono">{formatBRL(invoiceModal.openTotal)}</strong> · Fechada:{' '}
              <strong className="font-mono">{formatBRL(invoiceModal.closedTotal)}</strong>
            </p>
            <div className="mt-4 max-h-64 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
              {invoiceModal.items.length === 0 ? (
                <div className="p-4 text-center text-xs text-slate-500">Nenhum lançamento neste cartão.</div>
              ) : (
                invoiceModal.items.map((it) => (
                  <label key={it.id} className="flex items-center justify-between gap-3 px-3 py-2 text-xs">
                    <div className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        disabled={it.status === 'paid'}
                        checked={selectedInvIds.includes(it.id)}
                        onChange={(e) => {
                          if (e.target.checked) setSelectedInvIds([...selectedInvIds, it.id]);
                          else setSelectedInvIds(selectedInvIds.filter((x) => x !== it.id));
                        }}
                      />
                      <div>
                        <div className="font-medium text-slate-800 dark:text-slate-200">{it.description}</div>
                        <div className="text-[11px] text-slate-500">{formatDateBR(it.due_date)} · {it.status}</div>
                      </div>
                    </div>
                    <span className="font-mono font-semibold text-slate-900 dark:text-white">{formatBRL(it.amount)}</span>
                  </label>
                ))
              )}
            </div>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <select value={payAccountId} onChange={(e) => setPayAccountId(e.target.value)} className="rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white">
                <option value="">Pagar com qual conta?</option>
                {accounts.filter((a) => a.type !== 'credit_card').map((a) => (
                  <option key={a.id} value={a.id}>{a.name}</option>
                ))}
              </select>
              <div className="flex gap-2">
                <button type="button" onClick={() => setInvoiceModal(null)} className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium dark:border-slate-700 dark:text-slate-300">Fechar</button>
                <button type="button" onClick={payInvoice} disabled={!payAccountId || selectedInvIds.length === 0} className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50">
                  Quitar Selecionados em 1 Clique
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

// ---------------- TRANSFERS ----------------
export const TransfersView: React.FC<{accounts: Account[]; onRefresh: () => void}> = ({accounts, onRefresh}) => {
  const [list, setList] = useState<Array<{id: number; from_account_name: string; to_account_name: string; amount: number; date: string; description: string}>>([]);
  const [fromId, setFromId] = useState('');
  const [toId, setToId] = useState('');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [description, setDescription] = useState('');
  const [err, setErr] = useState('');

  const load = async () => {
    setList(await apiFetch('/api/transfers'));
  };
  useEffect(() => {
    void load();
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    try {
      await apiFetch('/api/transfers', {
        method: 'POST',
        body: JSON.stringify({from_account_id: Number(fromId), to_account_id: Number(toId), amount: Number(amount), date, description}),
      });
      setAmount('');
      setDescription('');
      await load();
      onRefresh();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Erro ao registrar transferência.');
    }
  };

  const remove = async (id: number) => {
    setErr('');
    try {
      await apiFetch(`/api/transfers/${id}`, {method: 'DELETE'});
      await load();
      onRefresh();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Erro ao excluir.');
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-lg font-semibold text-slate-900 dark:text-white">Transferências entre Contas</h2>
        <p className="text-xs text-slate-500">Movimenta saldos entre contas do mesmo perfil sem inflar receitas ou despesas no DRE.</p>
      </div>

      <form onSubmit={submit} className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 md:grid-cols-6">
        <select required value={fromId} onChange={(e) => setFromId(e.target.value)} className="rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white">
          <option value="">Conta Origem</option>
          {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
        <select required value={toId} onChange={(e) => setToId(e.target.value)} className="rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white">
          <option value="">Conta Destino</option>
          {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
        <input type="number" step="0.01" required placeholder="Valor R$" value={amount} onChange={(e) => setAmount(e.target.value)} className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono dark:border-slate-700 dark:bg-slate-800 dark:text-white" />
        <input type="date" required value={date} onChange={(e) => setDate(e.target.value)} className="rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white" />
        <input placeholder="Descrição" value={description} onChange={(e) => setDescription(e.target.value)} className="rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white" />
        <button type="submit" className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-medium text-white hover:bg-emerald-700">
          <ArrowLeftRight className="h-3.5 w-3.5" /> Transferir
        </button>
      </form>

      {err && <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{err}</div>}

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-300">
            <tr>
              <th className="px-4 py-2.5">Data</th>
              <th className="px-4 py-2.5">Origem</th>
              <th className="px-4 py-2.5">Destino</th>
              <th className="px-4 py-2.5">Descrição</th>
              <th className="px-4 py-2.5 text-right">Valor</th>
              <th className="px-4 py-2.5 text-right">Ações</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {list.length === 0 ? (
              <tr><td colSpan={6} className="px-4 py-6 text-center text-slate-500">Nenhuma transferência registrada.</td></tr>
            ) : (
              list.map((tr) => (
                <tr key={tr.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                  <td className="px-4 py-2.5 font-mono">{formatDateBR(tr.date)}</td>
                  <td className="px-4 py-2.5">{tr.from_account_name}</td>
                  <td className="px-4 py-2.5">{tr.to_account_name}</td>
                  <td className="px-4 py-2.5">{tr.description}</td>
                  <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums">{formatBRL(tr.amount)}</td>
                  <td className="px-4 py-2.5 text-right">
                    <button type="button" onClick={() => remove(tr.id)} className="text-slate-400 hover:text-rose-600">
                      <Trash2 className="inline h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};

// ---------------- CATEGORIES (CHART OF ACCOUNTS) ----------------
export const CategoriesView: React.FC<{onRefresh: () => void}> = ({onRefresh}) => {
  const [cats, setCats] = useState<Category[]>([]);
  const [form, setForm] = useState({code: '', name: '', type: 'expense', dre_group: 'despesas_operacionais', keywords: '', accounting_code: ''});
  const [conflictMode, setConflictMode] = useState<'skip' | 'overwrite'>('skip');
  const [msg, setMsg] = useState('');

  const load = async () => setCats(await apiFetch('/api/categories'));
  useEffect(() => {
    void load();
  }, []);

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/api/categories', {method: 'POST', body: JSON.stringify(form)});
    setForm({code: '', name: '', type: 'expense', dre_group: 'despesas_operacionais', keywords: '', accounting_code: ''});
    await load();
    onRefresh();
  };

  const handleImport = async (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('conflictMode', conflictMode);
    const res = await apiFetch<{inserted: number; updated: number; skipped: number}>('/api/categories/import', {
      method: 'POST',
      body: fd,
    });
    setMsg(`Importação concluída: +${res.inserted} criadas, ${res.updated} atualizadas, ${res.skipped} ignoradas.`);
    await load();
    onRefresh();
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white">Plano de Contas</h2>
          <p className="text-xs text-slate-500">Categorias hierárquicas, vínculo ao DRE e palavras-chave para sugestão automática.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => apiDownload('/api/categories/template', 'modelo_plano_contas.xlsx')} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300">
            <Download className="h-3.5 w-3.5" /> Modelo
          </button>
          <button type="button" onClick={() => apiDownload('/api/categories/export?format=xlsx', 'plano_contas.xlsx')} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300">
            <Download className="h-3.5 w-3.5" /> Exportar XLSX
          </button>
          <select value={conflictMode} onChange={(e) => setConflictMode(e.target.value as 'skip' | 'overwrite')} className="rounded-lg border border-slate-200 px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white">
            <option value="skip">Conflito: Pular</option>
            <option value="overwrite">Conflito: Sobrescrever</option>
          </select>
          <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 dark:bg-emerald-600">
            <Upload className="h-3.5 w-3.5" /> Importar XLSX/CSV
            <input type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={(e) => e.target.files?.[0] && handleImport(e.target.files[0])} />
          </label>
        </div>
      </div>

      {msg && <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">{msg}</div>}

      <form onSubmit={add} className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 md:grid-cols-7">
        <input required placeholder="Código (4.05)" value={form.code} onChange={(e) => setForm({...form, code: e.target.value})} className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono dark:border-slate-700 dark:bg-slate-800 dark:text-white" />
        <input required placeholder="Nome da conta" value={form.name} onChange={(e) => setForm({...form, name: e.target.value})} className="rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white md:col-span-2" />
        <select value={form.type} onChange={(e) => setForm({...form, type: e.target.value})} className="rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white">
          <option value="income">Receita</option>
          <option value="expense">Despesa</option>
        </select>
        <select value={form.dre_group} onChange={(e) => setForm({...form, dre_group: e.target.value})} className="rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white">
          <option value="receita_bruta">Receita Bruta</option>
          <option value="deducoes">Deduções / Impostos</option>
          <option value="custos_variaveis">Custos Variáveis / CMV</option>
          <option value="despesas_operacionais">Despesas Operacionais</option>
          <option value="receitas_financeiras">Receitas Financeiras</option>
          <option value="despesas_financeiras">Despesas Financeiras</option>
          <option value="impostos_lucro">Impostos s/ Lucro</option>
        </select>
        <input placeholder="Palavras-chave" value={form.keywords} onChange={(e) => setForm({...form, keywords: e.target.value})} className="rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white" />
        <button type="submit" className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-medium text-white hover:bg-emerald-700">Adicionar</button>
      </form>

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-300">
            <tr>
              <th className="px-4 py-2.5">Código</th>
              <th className="px-4 py-2.5">Nome</th>
              <th className="px-4 py-2.5">Tipo</th>
              <th className="px-4 py-2.5">Grupo DRE</th>
              <th className="px-4 py-2.5">Palavras-chave</th>
              <th className="px-4 py-2.5 text-right">Ações</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {cats.map((c) => (
              <tr key={c.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                <td className="px-4 py-2.5 font-mono">{c.code}</td>
                <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-white">{c.name}</td>
                <td className="px-4 py-2.5">{c.type === 'income' ? 'Receita' : 'Despesa'}</td>
                <td className="px-4 py-2.5 text-slate-500">{c.dre_group}</td>
                <td className="px-4 py-2.5 text-slate-500">{c.keywords || '—'}</td>
                <td className="px-4 py-2.5 text-right">
                  <button
                    type="button"
                    onClick={async () => {
                      await apiFetch(`/api/categories/${c.id}`, {method: 'DELETE'});
                      await load();
                      onRefresh();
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
  );
};

// ---------------- COST CENTERS ----------------
export const CostCentersView: React.FC<{onRefresh: () => void}> = ({onRefresh}) => {
  const [items, setItems] = useState<CostCenter[]>([]);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');

  const load = async () => setItems(await apiFetch('/api/cost-centers'));
  useEffect(() => {
    void load();
  }, []);

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/api/cost-centers', {method: 'POST', body: JSON.stringify({code, name})});
    setCode('');
    setName('');
    await load();
    onRefresh();
  };

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-lg font-semibold text-slate-900 dark:text-white">Centros de Custo e Projetos</h2>
        <p className="text-xs text-slate-500">Para filtros gerenciais, orçamentos e rateios percentuais.</p>
      </div>

      <form onSubmit={add} className="flex flex-wrap gap-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <input required placeholder="Código (CC-02)" value={code} onChange={(e) => setCode(e.target.value)} className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono dark:border-slate-700 dark:bg-slate-800 dark:text-white" />
        <input required placeholder="Nome do Centro de Custo" value={name} onChange={(e) => setName(e.target.value)} className="min-w-60 flex-1 rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white" />
        <button type="submit" className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-700">Adicionar</button>
      </form>

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-300">
            <tr>
              <th className="px-4 py-2.5">Código</th>
              <th className="px-4 py-2.5">Nome</th>
              <th className="px-4 py-2.5">Status</th>
              <th className="px-4 py-2.5 text-right">Ações</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {items.map((cc) => (
              <tr key={cc.id}>
                <td className="px-4 py-2.5 font-mono">{cc.code}</td>
                <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-white">{cc.name}</td>
                <td className="px-4 py-2.5">
                  <button
                    type="button"
                    onClick={async () => {
                      await apiFetch(`/api/cost-centers/${cc.id}`, {
                        method: 'PUT',
                        body: JSON.stringify({is_active: cc.is_active ? 0 : 1}),
                      });
                      await load();
                      onRefresh();
                    }}
                    className={`text-xs font-medium ${cc.is_active ? 'text-emerald-700' : 'text-slate-400'}`}
                  >
                    {cc.is_active ? 'Ativo' : 'Inativo'}
                  </button>
                </td>
                <td className="px-4 py-2.5 text-right">
                  <button
                    type="button"
                    onClick={async () => {
                      await apiFetch(`/api/cost-centers/${cc.id}`, {method: 'DELETE'});
                      await load();
                      onRefresh();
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
  );
};

// ---------------- CONTACTS (CLIENTS & SUPPLIERS) ----------------
export const ContactsView: React.FC<{categories: Category[]}> = ({categories}) => {
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [editId, setEditId] = useState<number | null>(null);
  const [form, setForm] = useState({
    type: 'client',
    name: '',
    document: '',
    phone: '',
    email: '',
    pix_key: '',
    default_category_id: '',
    credit_limit: '0',
    store_credit_balance: '0',
    address: '',
  });

  const load = async () => setContacts(await apiFetch('/api/contacts'));
  useEffect(() => {
    void load();
  }, []);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload = {
      ...form,
      default_category_id: form.default_category_id ? Number(form.default_category_id) : null,
      credit_limit: Number(form.credit_limit || 0),
      store_credit_balance: Number(form.store_credit_balance || 0),
    };
    if (editId) {
      await apiFetch(`/api/contacts/${editId}`, {method: 'PUT', body: JSON.stringify(payload)});
    } else {
      await apiFetch('/api/contacts', {method: 'POST', body: JSON.stringify(payload)});
    }
    setShowForm(false);
    setEditId(null);
    await load();
  };

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white">Clientes e Fornecedores</h2>
          <p className="text-xs text-slate-500">CPF/CNPJ, WhatsApp, limite de crédito, inadimplência e Vale-Crédito Loja.</p>
        </div>
        <button
          type="button"
          onClick={() => {
            setEditId(null);
            setForm({type: 'client', name: '', document: '', phone: '', email: '', pix_key: '', default_category_id: '', credit_limit: '0', store_credit_balance: '0', address: ''});
            setShowForm(true);
          }}
          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-medium text-white hover:bg-emerald-700"
        >
          <Plus className="h-4 w-4" /> Novo Contato
        </button>
      </div>

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-300">
            <tr>
              <th className="px-4 py-2.5">Nome / Razão</th>
              <th className="px-4 py-2.5">Tipo</th>
              <th className="px-4 py-2.5">CPF / CNPJ</th>
              <th className="px-4 py-2.5">Contato</th>
              <th className="px-4 py-2.5 text-right">Limite Crédito</th>
              <th className="px-4 py-2.5 text-right">Vale-Crédito</th>
              <th className="px-4 py-2.5 text-right">Ações</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {contacts.length === 0 ? (
              <tr><td colSpan={7} className="px-4 py-6 text-center text-slate-500">Nenhum cliente ou fornecedor cadastrado.</td></tr>
            ) : (
              contacts.map((ct) => {
                const limitExceeded = ct.credit_limit > 0 && (ct.open_receivables || 0) > ct.credit_limit;
                return (
                  <tr key={ct.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-slate-900 dark:text-white">{ct.name}</div>
                      {((ct.overdue_count || 0) > 0 || limitExceeded) && (
                        <div className="mt-0.5 flex items-center gap-1 text-[11px] text-rose-600">
                          <AlertTriangle className="h-3 w-3" />
                          {(ct.overdue_count || 0) > 0 ? `${ct.overdue_count} título(s) vencido(s)` : ''}
                          {limitExceeded ? ' · Limite excedido' : ''}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-2.5">{ct.type === 'client' ? 'Cliente' : ct.type === 'supplier' ? 'Fornecedor' : 'Ambos'}</td>
                    <td className="px-4 py-2.5 font-mono">{ct.document || '—'}</td>
                    <td className="px-4 py-2.5">{ct.phone || ct.email || '—'}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">{formatBRL(ct.credit_limit)}</td>
                    <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                      {formatBRL(ct.store_credit_balance)}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => {
                          setEditId(ct.id);
                          setForm({
                            type: ct.type,
                            name: ct.name,
                            document: ct.document || '',
                            phone: ct.phone || '',
                            email: ct.email || '',
                            pix_key: ct.pix_key || '',
                            default_category_id: ct.default_category_id ? String(ct.default_category_id) : '',
                            credit_limit: String(ct.credit_limit || 0),
                            store_credit_balance: String(ct.store_credit_balance || 0),
                            address: ct.address || '',
                          });
                          setShowForm(true);
                        }}
                        className="mr-2 text-slate-400 hover:text-slate-700"
                      >
                        <Edit3 className="inline h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await apiFetch(`/api/contacts/${ct.id}`, {method: 'DELETE'});
                          await load();
                        }}
                        className="text-slate-400 hover:text-rose-600"
                      >
                        <Trash2 className="inline h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {showForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form onSubmit={save} className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">{editId ? 'Editar Contato' : 'Novo Contato'}</h3>
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">Nome / Razão Social</label>
                <input required value={form.name} onChange={(e) => setForm({...form, name: e.target.value})} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">Tipo</label>
                <select value={form.type} onChange={(e) => setForm({...form, type: e.target.value})} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white">
                  <option value="client">Cliente</option>
                  <option value="supplier">Fornecedor</option>
                  <option value="both">Cliente e Fornecedor</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">CPF / CNPJ</label>
                <input value={form.document} onChange={(e) => setForm({...form, document: e.target.value})} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-mono dark:border-slate-700 dark:bg-slate-800 dark:text-white" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">Telefone / WhatsApp</label>
                <input value={form.phone} onChange={(e) => setForm({...form, phone: e.target.value})} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">E-mail</label>
                <input type="email" value={form.email} onChange={(e) => setForm({...form, email: e.target.value})} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">Limite de Crédito (R$)</label>
                <input type="number" step="0.01" value={form.credit_limit} onChange={(e) => setForm({...form, credit_limit: e.target.value})} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-mono dark:border-slate-700 dark:bg-slate-800 dark:text-white" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">Categoria Padrão</label>
                <select value={form.default_category_id} onChange={(e) => setForm({...form, default_category_id: e.target.value})} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white">
                  <option value="">Nenhuma</option>
                  {categories.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">Endereço</label>
                <input value={form.address} onChange={(e) => setForm({...form, address: e.target.value})} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white" />
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setShowForm(false)} className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium dark:border-slate-700 dark:text-slate-300">Cancelar</button>
              <button type="submit" className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-700">Salvar</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
