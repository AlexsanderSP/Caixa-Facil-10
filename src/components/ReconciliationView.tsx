import React, {useEffect, useState} from 'react';
import {Check, CheckCheck, Plus, RotateCcw, Trash2, Upload, XCircle} from 'lucide-react';
import {apiFetch, formatBRL, formatDateBR} from '../lib/api';
import type {Account, Category, CostCenter} from '../types';

interface StatementLine {
  id: number;
  batch_id: number;
  account_id: number;
  account_name?: string;
  date: string;
  amount: number;
  type: 'income' | 'expense';
  description: string;
  status: 'suggested' | 'unmatched' | 'matched' | 'ignored';
  suggested_transaction_id: number | null;
  suggested_description?: string;
  suggestion_score: number;
  matched_description?: string;
}

export const ReconciliationView: React.FC<{
  accounts: Account[];
  categories: Category[];
  costCenters: CostCenter[];
  onRefresh: () => void;
}> = ({accounts, categories, costCenters, onRefresh}) => {
  const [tab, setTab] = useState<'suggested' | 'unmatched' | 'matched' | 'ignored' | 'batches' | 'rules'>('suggested');
  const [lines, setLines] = useState<StatementLine[]>([]);
  const [batches, setBatches] = useState<Array<{id: number; filename: string; format: string; account_name: string; imported_lines: number; skipped_lines: number; created_at: string}>>([]);
  const [rules, setRules] = useState<Array<{id: number; name: string; pattern: string; is_regex: number; priority: number; action: string; category_name?: string}>>([]);
  const [accountId, setAccountId] = useState(accounts[0]?.id ? String(accounts[0].id) : '');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  // Rule form
  const [ruleForm, setRuleForm] = useState({
    name: '',
    pattern: '',
    is_regex: false,
    priority: '10',
    optional_amount: '',
    action: 'auto_create_reconcile',
    tx_type: 'expense',
    category_id: '',
  });

  const load = async () => {
    if (tab === 'batches') {
      setBatches(await apiFetch('/api/reconciliation/batches'));
    } else if (tab === 'rules') {
      setRules(await apiFetch('/api/reconciliation/rules'));
    } else {
      setLines(await apiFetch(`/api/reconciliation/lines?status=${tab}`));
    }
  };

  useEffect(() => {
    void load();
  }, [tab]);

  const handleUpload = async (file: File) => {
    setErr('');
    setMsg('');
    if (!accountId) {
      setErr('Selecione uma conta bancária antes de importar o extrato.');
      return;
    }
    const fd = new FormData();
    fd.append('file', file);
    fd.append('account_id', accountId);
    try {
      const res = await apiFetch<{imported: number; skipped: number; autoReconciled: number}>(
        '/api/reconciliation/import',
        {method: 'POST', body: fd},
      );
      setMsg(
        `Extrato importado: ${res.imported} novas linhas, ${res.skipped} duplicadas ignoradas, ${res.autoReconciled} auto-conciliadas.`,
      );
      await load();
      onRefresh();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Erro ao importar extrato.');
    }
  };

  const confirmBatchHigh = async () => {
    const res = await apiFetch<{confirmed: number}>('/api/reconciliation/confirm-batch', {
      method: 'POST',
      body: JSON.stringify({minScore: 0.75}),
    });
    setMsg(`${res.confirmed} sugestão(ões) de alta confiança conciliadas.`);
    await load();
    onRefresh();
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white">Conciliação Bancária</h2>
          <p className="text-xs text-slate-500">Importe OFX, CSV, JSON ou PDF/Imagem com deduplicação por hash e regras automáticas.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select value={accountId} onChange={(e) => setAccountId(e.target.value)} className="rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white">
            <option value="">Conta do extrato...</option>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-medium text-white hover:bg-emerald-700">
            <Upload className="h-4 w-4" /> Importar Extrato
            <input type="file" accept=".ofx,.csv,.json,.pdf,.png,.jpg,.jpeg" className="hidden" onChange={(e) => e.target.files?.[0] && handleUpload(e.target.files[0])} />
          </label>
        </div>
      </div>

      {msg && <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">{msg}</div>}
      {err && <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{err}</div>}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
          {[
            {id: 'suggested', label: 'Com sugestão'},
            {id: 'unmatched', label: 'Não conciliados'},
            {id: 'matched', label: 'Conciliados'},
            {id: 'ignored', label: 'Ignorados'},
            {id: 'batches', label: 'Lotes importados'},
            {id: 'rules', label: 'Regras Automáticas'},
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id as typeof tab)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                tab === t.id ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white' : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {tab === 'suggested' && lines.length > 0 && (
          <button
            type="button"
            onClick={confirmBatchHigh}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700"
          >
            <CheckCheck className="h-4 w-4" /> Confirmar Alta Confiança
          </button>
        )}
      </div>

      {tab === 'batches' ? (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-800/50">
              <tr>
                <th className="px-4 py-2.5">Arquivo</th>
                <th className="px-4 py-2.5">Conta</th>
                <th className="px-4 py-2.5">Formato</th>
                <th className="px-4 py-2.5">Importadas / Duplicadas</th>
                <th className="px-4 py-2.5 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {batches.map((b) => (
                <tr key={b.id}>
                  <td className="px-4 py-2.5 font-medium">{b.filename}</td>
                  <td className="px-4 py-2.5">{b.account_name}</td>
                  <td className="px-4 py-2.5 font-mono">{b.format}</td>
                  <td className="px-4 py-2.5 font-mono">{b.imported_lines} / {b.skipped_lines}</td>
                  <td className="px-4 py-2.5 text-right">
                    <button
                      type="button"
                      onClick={async () => {
                        await apiFetch(`/api/reconciliation/batches/${b.id}`, {method: 'DELETE'});
                        await load();
                      }}
                      className="text-rose-600 hover:underline"
                    >
                      Excluir lote
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : tab === 'rules' ? (
        <div className="space-y-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await apiFetch('/api/reconciliation/rules', {
                method: 'POST',
                body: JSON.stringify({
                  ...ruleForm,
                  priority: Number(ruleForm.priority),
                  category_id: ruleForm.category_id ? Number(ruleForm.category_id) : null,
                }),
              });
              setRuleForm({...ruleForm, name: '', pattern: ''});
              await load();
            }}
            className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 md:grid-cols-6"
          >
            <input required placeholder="Nome da regra (Tarifa Bancária)" value={ruleForm.name} onChange={(e) => setRuleForm({...ruleForm, name: e.target.value})} className="rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800" />
            <input required placeholder="Palavra-chave ou Regex" value={ruleForm.pattern} onChange={(e) => setRuleForm({...ruleForm, pattern: e.target.value})} className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono dark:border-slate-700 dark:bg-slate-800" />
            <select value={ruleForm.action} onChange={(e) => setRuleForm({...ruleForm, action: e.target.value})} className="rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800">
              <option value="auto_create_reconcile">Criar e conciliar automaticamente</option>
              <option value="classify">Apenas classificar</option>
            </select>
            <select value={ruleForm.category_id} onChange={(e) => setRuleForm({...ruleForm, category_id: e.target.value})} className="rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800">
              <option value="">Categoria...</option>
              {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <label className="flex items-center gap-2 text-xs">
              <input type="checkbox" checked={ruleForm.is_regex} onChange={(e) => setRuleForm({...ruleForm, is_regex: e.target.checked})} />
              Usar Regex
            </label>
            <button type="submit" className="inline-flex items-center justify-center gap-1 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-medium text-white">
              <Plus className="h-3.5 w-3.5" /> Salvar Regra
            </button>
          </form>

          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-800/50">
                <tr>
                  <th className="px-4 py-2.5">Regra</th>
                  <th className="px-4 py-2.5">Padrão</th>
                  <th className="px-4 py-2.5">Ação</th>
                  <th className="px-4 py-2.5">Categoria</th>
                  <th className="px-4 py-2.5 text-right">Excluir</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {rules.map((r) => (
                  <tr key={r.id}>
                    <td className="px-4 py-2.5 font-medium">{r.name}</td>
                    <td className="px-4 py-2.5 font-mono">{r.pattern} {r.is_regex ? '(regex)' : ''}</td>
                    <td className="px-4 py-2.5">{r.action}</td>
                    <td className="px-4 py-2.5">{r.category_name || '—'}</td>
                    <td className="px-4 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={async () => {
                          await apiFetch(`/api/reconciliation/rules/${r.id}`, {method: 'DELETE'});
                          await load();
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
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-800/50">
              <tr>
                <th className="px-4 py-2.5">Data</th>
                <th className="px-4 py-2.5">Descrição no Extrato</th>
                <th className="px-4 py-2.5">Par Sugerido / Conciliado</th>
                <th className="px-4 py-2.5 text-right">Valor</th>
                <th className="px-4 py-2.5 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {lines.length === 0 ? (
                <tr><td colSpan={5} className="px-4 py-6 text-center text-slate-500">Nenhuma movimentação nesta aba.</td></tr>
              ) : (
                lines.map((l) => (
                  <tr key={l.id}>
                    <td className="px-4 py-2.5 font-mono">{formatDateBR(l.date)}</td>
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-slate-900 dark:text-white">{l.description}</div>
                      <div className="text-[11px] text-slate-500">{l.account_name}</div>
                    </td>
                    <td className="px-4 py-2.5">
                      {l.status === 'matched' ? (
                        <span className="text-emerald-700 dark:text-emerald-400">{l.matched_description || 'Conciliado'}</span>
                      ) : l.suggested_transaction_id ? (
                        <div>
                          <span className="font-medium">{l.suggested_description}</span>
                          <span className="ml-2 font-mono text-[11px] text-emerald-700">{Math.round(l.suggestion_score * 100)}%</span>
                        </div>
                      ) : (
                        <span className="text-slate-400">Sem par sugerido</span>
                      )}
                    </td>
                    <td className={`px-4 py-2.5 text-right font-mono font-semibold ${l.type === 'income' ? 'text-emerald-700' : 'text-rose-600'}`}>
                      {l.type === 'income' ? '+' : '-'}{formatBRL(l.amount)}
                    </td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        {l.status === 'suggested' && l.suggested_transaction_id && (
                          <button
                            type="button"
                            onClick={async () => {
                              await apiFetch(`/api/reconciliation/lines/${l.id}/confirm`, {method: 'POST'});
                              await load();
                              onRefresh();
                            }}
                            className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2 py-1 text-white"
                          >
                            <Check className="h-3 w-3" /> Confirmar
                          </button>
                        )}
                        {(l.status === 'suggested' || l.status === 'unmatched') && (
                          <>
                            <button
                              type="button"
                              onClick={async () => {
                                await apiFetch(`/api/reconciliation/lines/${l.id}/create`, {
                                  method: 'POST',
                                  body: JSON.stringify({cost_center_id: costCenters[0]?.id ?? null}),
                                });
                                await load();
                                onRefresh();
                              }}
                              className="rounded border border-slate-200 px-2 py-1 hover:bg-slate-50 dark:border-slate-700"
                            >
                              Criar e conciliar
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                await apiFetch(`/api/reconciliation/lines/${l.id}/ignore`, {method: 'POST'});
                                await load();
                              }}
                              className="rounded p-1 text-slate-400 hover:text-slate-700"
                              title="Ignorar"
                            >
                              <XCircle className="h-3.5 w-3.5" />
                            </button>
                          </>
                        )}
                        {(l.status === 'matched' || l.status === 'ignored') && (
                          <button
                            type="button"
                            onClick={async () => {
                              await apiFetch(`/api/reconciliation/lines/${l.id}/undo`, {method: 'POST'});
                              await load();
                              onRefresh();
                            }}
                            className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-slate-600 hover:bg-slate-50"
                          >
                            <RotateCcw className="h-3 w-3" /> Desfazer
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
