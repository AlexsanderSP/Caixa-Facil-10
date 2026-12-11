import React, {useEffect, useMemo, useState} from 'react';
import {
  AlertTriangle,
  Bot,
  Copy,
  Download,
  FileSpreadsheet,
  Lock,
  Plus,
  Printer,
  Send,
  Sparkles,
  Trash2,
  Unlock,
} from 'lucide-react';
import {apiDownload, apiFetch, formatBRL, formatDateBR} from '../lib/api';
import type {BootstrapData, ProfileType} from '../types';
import {HelpTip} from './HelpDrawer';

interface CashflowDay {
  date: string;
  inflow: number;
  outflow: number;
  balance: number;
}

interface MomRow {
  category_id: number;
  category_name: string;
  type: 'income' | 'expense';
  current: number;
  previous: number;
  avg3: number;
  momPct: number | null;
}

interface BudgetRow {
  id: number;
  month: string;
  category_id: number | null;
  cost_center_id: number | null;
  amount: number;
  category_name: string | null;
  cost_center_name: string | null;
  actual_amount: number;
}

export const AnalyticsView: React.FC<{
  profileType: ProfileType;
  bootstrap: BootstrapData;
  canEdit: boolean;
}> = ({profileType, bootstrap, canEdit}) => {
  const [tab, setTab] = useState<'cashflow' | 'mom' | 'budgets' | 'ai'>('cashflow');

  // Cashflow & What-If
  const [days, setDays] = useState<30 | 60 | 90>(30);
  const [includeRecurrences, setIncludeRecurrences] = useState(true);
  const [delayDays, setDelayDays] = useState<0 | 7 | 15 | 30>(0);
  const [extraIncome, setExtraIncome] = useState('');
  const [extraExpense, setExtraExpense] = useState('');
  const [timeline, setTimeline] = useState<CashflowDay[]>([]);
  const [endingBalance, setEndingBalance] = useState(0);

  // MoM
  const currentMonth = new Date().toISOString().slice(0, 7);
  const [momMonth, setMomMonth] = useState(currentMonth);
  const [momRows, setMomRows] = useState<MomRow[]>([]);

  // Budgets
  const [budgetMonth, setBudgetMonth] = useState(currentMonth);
  const [budgets, setBudgets] = useState<BudgetRow[]>([]);
  const [newBudgetCat, setNewBudgetCat] = useState('');
  const [newBudgetCc, setNewBudgetCc] = useState('');
  const [newBudgetAmt, setNewBudgetAmt] = useState('');
  const [copyFromMonth, setCopyFromMonth] = useState('');

  // AI Advisor
  const [question, setQuestion] = useState('');
  const [aiResponse, setAiResponse] = useState<{answer: string; provider: string} | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [error, setError] = useState('');

  const loadCashflow = async () => {
    const params = new URLSearchParams({
      days: String(days),
      includeRecurrences: String(includeRecurrences),
      delayReceivablesDays: String(delayDays),
      extraIncome: String(Number(extraIncome || 0)),
      extraExpense: String(Number(extraExpense || 0)),
    });
    const res = await apiFetch<{timeline: CashflowDay[]; endingBalance: number}>(
      `/api/analytics/cashflow?${params.toString()}`,
    );
    setTimeline(res.timeline);
    setEndingBalance(res.endingBalance);
  };

  const loadMom = async () => {
    const res = await apiFetch<{rows: MomRow[]}>(`/api/analytics/mom?month=${momMonth}`);
    setMomRows(res.rows);
  };

  const loadBudgets = async () => {
    const res = await apiFetch<BudgetRow[]>(`/api/budgets?month=${budgetMonth}`);
    setBudgets(res);
  };

  useEffect(() => {
    void loadCashflow();
  }, [profileType, days, includeRecurrences, delayDays, extraIncome, extraExpense]);

  useEffect(() => {
    void loadMom();
  }, [profileType, momMonth]);

  useEffect(() => {
    void loadBudgets();
  }, [profileType, budgetMonth]);

  const minTimelineBalance = useMemo(
    () => (timeline.length > 0 ? Math.min(...timeline.map((d) => d.balance)) : 0),
    [timeline],
  );
  const maxAbsTimeline = useMemo(
    () => Math.max(100, ...timeline.map((d) => Math.abs(d.balance))),
    [timeline],
  );

  const handleCreateBudget = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await apiFetch('/api/budgets', {
        method: 'POST',
        body: JSON.stringify({
          month: budgetMonth,
          category_id: newBudgetCat ? Number(newBudgetCat) : null,
          cost_center_id: newBudgetCc ? Number(newBudgetCc) : null,
          amount: Number(newBudgetAmt),
        }),
      });
      setNewBudgetAmt('');
      await loadBudgets();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar orçamento.');
    }
  };

  const handleCopyBudget = async () => {
    if (!copyFromMonth) return;
    setError('');
    try {
      await apiFetch('/api/budgets/copy', {
        method: 'POST',
        body: JSON.stringify({from_month: copyFromMonth, to_month: budgetMonth}),
      });
      await loadBudgets();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao copiar metas.');
    }
  };

  const handleDeleteBudget = async (id: number) => {
    await apiFetch(`/api/budgets/${id}`, {method: 'DELETE'});
    await loadBudgets();
  };

  const askAi = async (promptText?: string) => {
    setAiLoading(true);
    setError('');
    try {
      const res = await apiFetch<{answer: string; provider: string}>('/api/analytics/ask-ai', {
        method: 'POST',
        body: JSON.stringify({question: promptText ?? question}),
      });
      setAiResponse(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível consultar a IA.');
    } finally {
      setAiLoading(false);
    }
  };

  const expenseCategories = bootstrap.categories.filter((c) => c.type === 'expense');

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3 dark:border-slate-800">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white">Análise de Gastos e Projeções</h2>
          <p className="text-xs text-slate-500">
            Fluxo de caixa futuro, simulador de cenários, orçamentos mensais e diagnóstico inteligente.
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {[
            {id: 'cashflow', label: 'Fluxo de Caixa & "E se..."'},
            {id: 'mom', label: 'Comparativo MoM'},
            {id: 'budgets', label: 'Orçamentos Mensais'},
            {id: 'ai', label: 'Diagnóstico & IA'},
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id as typeof tab)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                tab === t.id
                  ? 'bg-emerald-600 text-white'
                  : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
          {error}
        </div>
      )}

      {tab === 'cashflow' && (
        <div className="space-y-5">
          {/* Controls & What-If Simulator */}
          <div className="grid grid-cols-1 gap-4 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 lg:grid-cols-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">Horizonte</label>
              <div className="mt-1.5 flex gap-1.5">
                {([30, 60, 90] as const).map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setDays(d)}
                    className={`flex-1 rounded-lg border py-1.5 text-xs font-medium ${
                      days === d
                        ? 'border-emerald-600 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                        : 'border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {d} dias
                  </button>
                ))}
              </div>
              <label className="mt-2.5 flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={includeRecurrences}
                  onChange={(e) => setIncludeRecurrences(e.target.checked)}
                  className="rounded border-slate-300 text-emerald-600"
                />
                Incluir contas fixas recorrentes
              </label>
            </div>

            <div>
              <label className="flex items-center text-xs font-medium text-slate-600 dark:text-slate-400">
                Simular atraso nos recebíveis
                <HelpTip
                  title="Simulador E se..."
                  text="Desloca entradas pendentes em +7, +15 ou +30 dias para testar se o caixa suporta inadimplência temporária."
                />
              </label>
              <div className="mt-1.5 flex gap-1.5">
                {([0, 7, 15, 30] as const).map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setDelayDays(d)}
                    className={`flex-1 rounded-lg border py-1.5 text-xs font-medium ${
                      delayDays === d
                        ? 'border-amber-600 bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300'
                        : 'border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {d === 0 ? 'Normal' : `+${d}d`}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                Entrada extra temporária (R$)
              </label>
              <input
                type="number"
                step="0.01"
                value={extraIncome}
                onChange={(e) => setExtraIncome(e.target.value)}
                placeholder="0,00"
                className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-1.5 font-mono text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                Despesa imprevista simulada (R$)
              </label>
              <input
                type="number"
                step="0.01"
                value={extraExpense}
                onChange={(e) => setExtraExpense(e.target.value)}
                placeholder="0,00"
                className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-1.5 font-mono text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
          </div>

          {/* Summary KPIs */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <div className="text-xs text-slate-500">Saldo Projetado ao Final ({days}d)</div>
              <div
                className={`mt-1 font-mono text-xl font-bold tabular-nums ${
                  endingBalance >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600'
                }`}
              >
                {formatBRL(endingBalance)}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <div className="text-xs text-slate-500">Vale Mínimo no Período</div>
              <div
                className={`mt-1 font-mono text-xl font-bold tabular-nums ${
                  minTimelineBalance >= 0 ? 'text-slate-900 dark:text-white' : 'text-rose-600'
                }`}
              >
                {formatBRL(minTimelineBalance)}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <div className="text-xs text-slate-500">Status da Projeção</div>
              <div className="mt-1 text-sm font-semibold text-slate-800 dark:text-slate-200">
                {minTimelineBalance < 0
                  ? 'Atenção: risco de saldo negativo no horizonte'
                  : 'Caixa saudável em todo o período simulado'}
              </div>
            </div>
          </div>

          {/* Daily projection bar chart + sampled table */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Curva Diária de Saldo Projetado</h3>
            <div className="mt-4 flex h-44 items-end gap-1 overflow-x-auto pb-2">
              {timeline.map((d) => {
                const h = Math.max(4, Math.round((Math.abs(d.balance) / maxAbsTimeline) * 140));
                return (
                  <div
                    key={d.date}
                    title={`${formatDateBR(d.date)} · Saldo: ${formatBRL(d.balance)} (Entradas ${formatBRL(d.inflow)} / Saídas ${formatBRL(d.outflow)})`}
                    className="flex min-w-[8px] flex-1 flex-col items-center justify-end"
                  >
                    <div
                      style={{height: `${h}px`}}
                      className={`w-full rounded-t ${
                        d.balance >= 0 ? 'bg-emerald-600/85 hover:bg-emerald-500' : 'bg-rose-500/85 hover:bg-rose-400'
                      }`}
                    />
                  </div>
                );
              })}
            </div>

            <div className="mt-4 max-h-64 overflow-y-auto border-t border-slate-200 pt-3 dark:border-slate-800">
              <table className="w-full text-left text-xs">
                <thead className="text-slate-500">
                  <tr>
                    <th className="py-1.5">Data</th>
                    <th className="py-1.5 text-right">Entradas Previstas</th>
                    <th className="py-1.5 text-right">Saídas Previstas</th>
                    <th className="py-1.5 text-right">Saldo Acumulado</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {timeline
                    .filter((d, i) => i === 0 || d.inflow > 0 || d.outflow > 0 || i === timeline.length - 1)
                    .map((d) => (
                      <tr key={d.date}>
                        <td className="py-1.5 font-mono">{formatDateBR(d.date)}</td>
                        <td className="py-1.5 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                          {d.inflow > 0 ? `+${formatBRL(d.inflow)}` : '—'}
                        </td>
                        <td className="py-1.5 text-right font-mono tabular-nums text-rose-600">
                          {d.outflow > 0 ? `-${formatBRL(d.outflow)}` : '—'}
                        </td>
                        <td
                          className={`py-1.5 text-right font-mono font-semibold tabular-nums ${
                            d.balance >= 0 ? 'text-slate-900 dark:text-white' : 'text-rose-600'
                          }`}
                        >
                          {formatBRL(d.balance)}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'mom' && (
        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Comparativo Mês a Mês (MoM) vs Média dos Últimos 3 Meses
              </h3>
              <p className="text-xs text-slate-500">Variações percentuais em relação ao mês imediatamente anterior.</p>
            </div>
            <input
              type="month"
              value={momMonth}
              onChange={(e) => setMomMonth(e.target.value)}
              className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
          </div>

          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
                <tr>
                  <th className="py-2">Categoria</th>
                  <th className="py-2">Tipo</th>
                  <th className="py-2 text-right">Mês Selecionado</th>
                  <th className="py-2 text-right">Mês Anterior</th>
                  <th className="py-2 text-right">Média 3M</th>
                  <th className="py-2 text-right">Variação MoM</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {momRows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-slate-500">
                      Sem movimentações registradas para comparar neste período.
                    </td>
                  </tr>
                ) : (
                  momRows.map((r) => (
                    <tr key={r.category_id}>
                      <td className="py-2 font-medium text-slate-900 dark:text-white">{r.category_name}</td>
                      <td className="py-2 text-slate-500">{r.type === 'income' ? 'Receita' : 'Despesa'}</td>
                      <td className="py-2 text-right font-mono tabular-nums">{formatBRL(r.current)}</td>
                      <td className="py-2 text-right font-mono tabular-nums text-slate-500">{formatBRL(r.previous)}</td>
                      <td className="py-2 text-right font-mono tabular-nums text-slate-500">{formatBRL(r.avg3)}</td>
                      <td className="py-2 text-right font-mono font-semibold tabular-nums">
                        {r.momPct === null ? (
                          <span className="text-slate-400">—</span>
                        ) : (
                          <span
                            className={
                              r.type === 'expense'
                                ? r.momPct > 10
                                  ? 'text-rose-600'
                                  : 'text-emerald-600'
                                : r.momPct >= 0
                                  ? 'text-emerald-600'
                                  : 'text-rose-600'
                            }
                          >
                            {r.momPct > 0 ? '+' : ''}
                            {r.momPct}%
                          </span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'budgets' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center gap-2">
              <label className="text-xs font-medium text-slate-600 dark:text-slate-400">Competência:</label>
              <input
                type="month"
                value={budgetMonth}
                onChange={(e) => setBudgetMonth(e.target.value)}
                className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>

            {canEdit && (
              <div className="flex items-center gap-2">
                <input
                  type="month"
                  value={copyFromMonth}
                  onChange={(e) => setCopyFromMonth(e.target.value)}
                  className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
                <button
                  type="button"
                  onClick={handleCopyBudget}
                  disabled={!copyFromMonth}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200"
                >
                  <Copy className="h-3.5 w-3.5" />
                  Copiar metas de outro mês
                </button>
              </div>
            )}
          </div>

          {canEdit && (
            <form
              onSubmit={handleCreateBudget}
              className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 sm:grid-cols-4"
            >
              <select
                value={newBudgetCat}
                onChange={(e) => setNewBudgetCat(e.target.value)}
                className="rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              >
                <option value="">Todas as categorias de despesa</option>
                {expenseCategories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.code} · {c.name}
                  </option>
                ))}
              </select>
              <select
                value={newBudgetCc}
                onChange={(e) => setNewBudgetCc(e.target.value)}
                className="rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              >
                <option value="">Todos os centros de custo</option>
                {bootstrap.costCenters.map((cc) => (
                  <option key={cc.id} value={cc.id}>
                    {cc.code} · {cc.name}
                  </option>
                ))}
              </select>
              <input
                type="number"
                step="0.01"
                required
                value={newBudgetAmt}
                onChange={(e) => setNewBudgetAmt(e.target.value)}
                placeholder="Limite mensal (R$)"
                className="rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
              <button
                type="submit"
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-700"
              >
                <Plus className="h-3.5 w-3.5" />
                Definir Orçamento
              </button>
            </form>
          )}

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {budgets.length === 0 ? (
              <div className="rounded-xl border border-slate-200 bg-white p-6 text-center text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-900 md:col-span-2">
                Nenhum orçamento cadastrado para {budgetMonth}.
              </div>
            ) : (
              budgets.map((b) => {
                const pct = b.amount > 0 ? Math.round((b.actual_amount / b.amount) * 100) : 0;
                const isOver = pct >= 100;
                const isWarn = pct >= 80 && pct < 100;
                return (
                  <div
                    key={b.id}
                    className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-sm font-semibold text-slate-900 dark:text-white">
                          {b.category_name || 'Todas as despesas'}
                        </div>
                        <div className="text-xs text-slate-500">
                          {b.cost_center_name ? `Centro de custo: ${b.cost_center_name}` : 'Todos os centros de custo'}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        {(isOver || isWarn) && (
                          <span
                            className={`inline-flex items-center gap-1 text-xs font-semibold ${
                              isOver ? 'text-rose-600' : 'text-amber-600'
                            }`}
                          >
                            <AlertTriangle className="h-3.5 w-3.5" />
                            {pct}%
                          </span>
                        )}
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => handleDeleteBudget(b.id)}
                            className="text-slate-400 hover:text-rose-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="mt-3 flex justify-between font-mono text-xs tabular-nums">
                      <span>Realizado: {formatBRL(b.actual_amount)}</span>
                      <span className="text-slate-500">Meta: {formatBRL(b.amount)}</span>
                    </div>
                    <div className="mt-1.5 h-2.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                      <div
                        style={{width: `${Math.min(100, pct)}%`}}
                        className={`h-full rounded-full ${
                          isOver ? 'bg-rose-600' : isWarn ? 'bg-amber-500' : 'bg-emerald-600'
                        }`}
                      />
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {tab === 'ai' && (
        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-2">
            <Bot className="h-5 w-5 text-emerald-600" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Diagnóstico Financeiro & Pergunte à IA
            </h3>
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Usa o provedor híbrido configurado no servidor (Gemini ou IA Local Ollama/LM Studio) sobre seus dados reais.
          </p>

          <div className="mt-4 flex flex-wrap gap-2">
            {[
              'Resuma a saúde financeira e os 3 maiores riscos deste mês.',
              'Onde posso cortar custos operacionais sem afetar vendas?',
              'Avalie o equilíbrio entre contas a pagar e a receber.',
            ].map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => {
                  setQuestion(preset);
                  void askAi(preset);
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
              >
                <Sparkles className="h-3 w-3 text-emerald-600" />
                {preset}
              </button>
            ))}
          </div>

          <div className="mt-4 flex gap-2">
            <input
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Pergunte algo sobre suas receitas, despesas ou margem..."
              className="flex-1 rounded-lg border border-slate-200 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
            <button
              type="button"
              disabled={aiLoading}
              onClick={() => askAi()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" />
              {aiLoading ? 'Analisando...' : 'Consultar'}
            </button>
          </div>

          {aiResponse && (
            <div className="mt-5 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm leading-relaxed text-slate-800 whitespace-pre-wrap dark:border-slate-800 dark:bg-slate-800/60 dark:text-slate-200">
              <div className="mb-2 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                Resposta gerada via provedor: {aiResponse.provider}
              </div>
              {aiResponse.answer}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

// ---------------- REPORTS, DRE, DOUBLE-ENTRY ACCOUNTING & PERIOD LOCKS ----------------
interface DreData {
  summary: {
    receitaBruta: number;
    deducoes: number;
    receitaLiquida: number;
    custosVariaveis: number;
    lucroBruto: number;
    despesasOperacionais: number;
    resultadoOperacional: number;
    resultadoFinanceiro: number;
    impostosLucro: number;
    lucroLiquido: number;
  };
  transactions: Array<{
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
    category_name: string | null;
    account_name: string | null;
    contact_name: string | null;
  }>;
  commissions: Array<{
    seller: string;
    posSales: number;
    commercialSales: number;
    totalCommission: number;
  }>;
  irSummary: {
    totalRendimentosTributaveis: number;
    totalDespesasDedutiveis: number;
    resultadoLiquidoBase: number;
  };
}

export const ReportsView: React.FC<{
  profileType: ProfileType;
  bootstrap: BootstrapData;
  canEdit: boolean;
  onRefreshBootstrap: () => void;
}> = ({profileType, bootstrap, canEdit, onRefreshBootstrap}) => {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const lastDayOfMonth = new Date(y, now.getMonth() + 1, 0).getDate();

  const [preset, setPreset] = useState<'month' | 'prev_month' | 'year' | 'prev_year_ir' | 'custom'>('year');
  const [from, setFrom] = useState(`${y}-01-01`);
  const [to, setTo] = useState(`${y}-12-31`);
  const [scope, setScope] = useState<'active' | 'consolidated'>('active');
  const [regime, setRegime] = useState<'competencia' | 'caixa'>('competencia');
  const [costCenterId, setCostCenterId] = useState('');
  const [tab, setTab] = useState<'dre' | 'commissions' | 'ir' | 'statement'>('dre');
  const [dreData, setDreData] = useState<DreData | null>(null);
  const [locks, setLocks] = useState<Array<{id: number; month: string; locked_by: string; locked_at: string}>>(
    bootstrap.accountingLocks || [],
  );
  const [lockMonth, setLockMonth] = useState(`${y}-${m}`);

  const applyPreset = (p: typeof preset) => {
    setPreset(p);
    if (p === 'month') {
      setFrom(`${y}-${m}-01`);
      setTo(`${y}-${m}-${String(lastDayOfMonth).padStart(2, '0')}`);
    } else if (p === 'prev_month') {
      const prev = new Date(y, now.getMonth() - 1, 1);
      const py = prev.getFullYear();
      const pm = String(prev.getMonth() + 1).padStart(2, '0');
      const pLast = new Date(py, prev.getMonth() + 1, 0).getDate();
      setFrom(`${py}-${pm}-01`);
      setTo(`${py}-${pm}-${String(pLast).padStart(2, '0')}`);
    } else if (p === 'year') {
      setFrom(`${y}-01-01`);
      setTo(`${y}-12-31`);
    } else if (p === 'prev_year_ir') {
      setFrom(`${y - 1}-01-01`);
      setTo(`${y - 1}-12-31`);
    }
  };

  const loadDre = async () => {
    const qs = new URLSearchParams({
      from,
      to,
      scope,
      regime,
      ...(costCenterId ? {cost_center_id: costCenterId} : {}),
    });
    const res = await apiFetch<DreData>(`/api/reports/dre?${qs.toString()}`);
    setDreData(res);
  };

  const loadLocks = async () => {
    const res = await apiFetch<typeof locks>('/api/accounting-locks');
    setLocks(res);
  };

  useEffect(() => {
    void loadDre();
  }, [profileType, from, to, scope, regime, costCenterId]);

  useEffect(() => {
    void loadLocks();
  }, [profileType]);

  const addLock = async () => {
    await apiFetch('/api/accounting-locks', {
      method: 'POST',
      body: JSON.stringify({month: lockMonth}),
    });
    await loadLocks();
    onRefreshBootstrap();
  };

  const removeLock = async (monthStr: string) => {
    await apiFetch(`/api/accounting-locks/${monthStr}`, {method: 'DELETE'});
    await loadLocks();
    onRefreshBootstrap();
  };

  const exportAccounting = (format: 'xlsx' | 'csv') => {
    const qs = new URLSearchParams({from, to, scope, format});
    const ext = format === 'xlsx' ? 'xlsx' : 'csv';
    void apiDownload(
      `/api/reports/export-accounting?${qs.toString()}`,
      `contabil_caixafacil_${from}_${to}.${ext}`,
    );
  };

  const dreLines = dreData
    ? [
        {label: '(+) Receita Operacional Bruta', val: dreData.summary.receitaBruta, bold: false},
        {label: '(-) Deduções, Devoluções e Impostos s/ Venda', val: -dreData.summary.deducoes, bold: false},
        {label: '(=) Receita Operacional Líquida', val: dreData.summary.receitaLiquida, bold: true},
        {label: '(-) Custos Variáveis / CMV / Insumos', val: -dreData.summary.custosVariaveis, bold: false},
        {label: '(=) Lucro Bruto', val: dreData.summary.lucroBruto, bold: true},
        {label: '(-) Despesas Operacionais e Administrativas', val: -dreData.summary.despesasOperacionais, bold: false},
        {label: '(=) Resultado Operacional (EBIT)', val: dreData.summary.resultadoOperacional, bold: true},
        {label: '(+/-) Resultado Financeiro Líquido', val: dreData.summary.resultadoFinanceiro, bold: false},
        {label: '(-) Impostos sobre o Lucro', val: -dreData.summary.impostosLucro, bold: false},
        {label: '(=) Lucro / Prejuízo Líquido do Exercício', val: dreData.summary.lucroLiquido, bold: true, highlight: true},
      ]
    : [];

  return (
    <div className="space-y-5">
      {/* Header & Exports */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3 no-print dark:border-slate-800">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
            Relatórios, DRE e Fechamento Contábil
          </h2>
          <p className="text-xs text-slate-500">
            DRE Gerencial, Comissões, Base IR, Partida Dobrada (CSV/Excel 5 abas) e Trava de Competência.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <Printer className="h-3.5 w-3.5" />
            Imprimir PDF / A4
          </button>
          <button
            type="button"
            onClick={() => exportAccounting('xlsx')}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            Excel Contábil (5 abas)
          </button>
          <button
            type="button"
            onClick={() => exportAccounting('csv')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-600 px-3 py-1.5 text-xs font-medium text-emerald-700 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-950/40"
          >
            <Download className="h-3.5 w-3.5" />
            CSV Lote Contábil
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-4 no-print dark:border-slate-800 dark:bg-slate-900 lg:grid-cols-6">
        <div>
          <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">Período Rápido</label>
          <select
            value={preset}
            onChange={(e) => applyPreset(e.target.value as typeof preset)}
            className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
          >
            <option value="month">Mês Atual</option>
            <option value="prev_month">Mês Anterior</option>
            <option value="year">Ano Atual</option>
            <option value="prev_year_ir">Ano Anterior · Base IR</option>
            <option value="custom">Personalizado</option>
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">De</label>
          <input
            type="date"
            value={from}
            onChange={(e) => {
              setPreset('custom');
              setFrom(e.target.value);
            }}
            className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">Até</label>
          <input
            type="date"
            value={to}
            onChange={(e) => {
              setPreset('custom');
              setTo(e.target.value);
            }}
            className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">Escopo</label>
          <select
            value={scope}
            onChange={(e) => setScope(e.target.value as typeof scope)}
            className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
          >
            <option value="active">Perfil Ativo ({profileType === 'business' ? 'Empresa' : 'Pessoal'})</option>
            <option value="consolidated">Consolidado (Empresa + Pessoal)</option>
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">Centro de Custo</label>
          <select
            value={costCenterId}
            onChange={(e) => setCostCenterId(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
          >
            <option value="">Todos</option>
            {bootstrap.costCenters.map((cc) => (
              <option key={cc.id} value={cc.id}>
                {cc.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="flex items-center text-xs font-medium text-slate-600 dark:text-slate-400">
            Regime
            <HelpTip
              title="Regime Contábil"
              text="Competência usa a data do fato gerador; Caixa usa apenas títulos liquidados pela data de pagamento."
            />
          </label>
          <div className="mt-1 flex rounded-lg border border-slate-200 p-0.5 dark:border-slate-700">
            <button
              type="button"
              onClick={() => setRegime('competencia')}
              className={`flex-1 rounded-md py-1 text-xs font-medium ${
                regime === 'competencia' ? 'bg-emerald-600 text-white' : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              Competência
            </button>
            <button
              type="button"
              onClick={() => setRegime('caixa')}
              className={`flex-1 rounded-md py-1 text-xs font-medium ${
                regime === 'caixa' ? 'bg-emerald-600 text-white' : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              Caixa
            </button>
          </div>
        </div>
      </div>

      {/* Accounting Period Locks Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 no-print dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Lock className="h-4 w-4 text-slate-600 dark:text-slate-400" />
          <span className="font-semibold text-slate-800 dark:text-slate-200">Trava de Competência:</span>
          {locks.length === 0 ? (
            <span className="text-slate-500">Nenhum mês travado</span>
          ) : (
            locks.map((l) => (
              <span
                key={l.month}
                className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-800"
              >
                {l.month}
                {canEdit && (
                  <button
                    type="button"
                    title="Destravar mês"
                    onClick={() => removeLock(l.month)}
                    className="text-slate-400 hover:text-rose-600"
                  >
                    <Unlock className="h-3 w-3" />
                  </button>
                )}
              </span>
            ))
          )}
        </div>
        {canEdit && (
          <div className="flex items-center gap-2">
            <input
              type="month"
              value={lockMonth}
              onChange={(e) => setLockMonth(e.target.value)}
              className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
            <button
              type="button"
              onClick={addLock}
              className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 dark:bg-slate-700"
            >
              <Lock className="h-3 w-3" />
              Travar Mês
            </button>
          </div>
        )}
      </div>

      {/* Sub-tabs */}
      <div className="flex flex-wrap gap-1.5 no-print">
        {[
          {id: 'dre', label: 'DRE Gerencial'},
          {id: 'commissions', label: 'Comissões de Vendedores'},
          {id: 'ir', label: 'Base Imposto de Renda'},
          {id: 'statement', label: 'Extrato Detalhado'},
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id as typeof tab)}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
              tab === t.id
                ? 'bg-emerald-600 text-white'
                : 'border border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Printable Report Content */}
      <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-4 border-b border-slate-200 pb-3 dark:border-slate-800">
          <div className="text-base font-bold text-slate-900 dark:text-white">
            {bootstrap.company?.trade_name || bootstrap.company?.legal_name || 'CaixaFácil'}
          </div>
          <div className="text-xs text-slate-500">
            Período: {formatDateBR(from)} a {formatDateBR(to)} · Regime: {regime === 'competencia' ? 'Competência' : 'Caixa'} ·
            Escopo: {scope === 'consolidated' ? 'Consolidado' : profileType === 'business' ? 'Empresa / MEI' : 'Pessoal'}
          </div>
        </div>

        {!dreData ? (
          <p className="text-xs text-slate-500">Carregando demonstrativo...</p>
        ) : tab === 'dre' ? (
          <table className="w-full text-sm">
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {dreLines.map((line, i) => (
                <tr key={i} className={line.highlight ? 'bg-slate-50 dark:bg-slate-800/50' : ''}>
                  <td className={`py-2.5 ${line.bold ? 'font-semibold text-slate-900 dark:text-white' : 'text-slate-700 dark:text-slate-300'}`}>
                    {line.label}
                  </td>
                  <td
                    className={`py-2.5 text-right font-mono tabular-nums ${
                      line.bold ? 'font-bold' : ''
                    } ${line.val >= 0 ? 'text-slate-900 dark:text-white' : 'text-rose-600'}`}
                  >
                    {formatBRL(line.val)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : tab === 'commissions' ? (
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
              <tr>
                <th className="py-2">Vendedor</th>
                <th className="py-2 text-right">Vendas PDV</th>
                <th className="py-2 text-right">Pedidos / OS Faturados</th>
                <th className="py-2 text-right">Comissão Apurada</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {dreData.commissions.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-6 text-center text-slate-500">
                    Nenhuma venda comissionada encontrada neste período.
                  </td>
                </tr>
              ) : (
                dreData.commissions.map((c, idx) => (
                  <tr key={idx}>
                    <td className="py-2 font-medium text-slate-900 dark:text-white">{c.seller}</td>
                    <td className="py-2 text-right font-mono tabular-nums">{formatBRL(c.posSales)}</td>
                    <td className="py-2 text-right font-mono tabular-nums">{formatBRL(c.commercialSales)}</td>
                    <td className="py-2 text-right font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                      {formatBRL(c.totalCommission)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        ) : tab === 'ir' ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="rounded-lg border border-slate-200 p-4 dark:border-slate-800">
              <div className="text-xs text-slate-500">Rendimentos / Receitas Brutas</div>
              <div className="mt-1 font-mono text-xl font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                {formatBRL(dreData.irSummary.totalRendimentosTributaveis)}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 p-4 dark:border-slate-800">
              <div className="text-xs text-slate-500">Despesas & Custos Dedutíveis</div>
              <div className="mt-1 font-mono text-xl font-bold tabular-nums text-rose-600">
                {formatBRL(dreData.irSummary.totalDespesasDedutiveis)}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 p-4 dark:border-slate-800">
              <div className="text-xs text-slate-500">Resultado Líquido Base IR</div>
              <div className="mt-1 font-mono text-xl font-bold tabular-nums text-slate-900 dark:text-white">
                {formatBRL(dreData.irSummary.resultadoLiquidoBase)}
              </div>
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
                <tr>
                  <th className="py-2">Data</th>
                  <th className="py-2">Descrição</th>
                  <th className="py-2">Categoria</th>
                  <th className="py-2">Conta</th>
                  <th className="py-2">Status</th>
                  <th className="py-2 text-right">Valor</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {dreData.transactions.map((t) => (
                  <tr key={t.id}>
                    <td className="py-2 font-mono">{formatDateBR(regime === 'caixa' ? t.paid_date : t.competence_date)}</td>
                    <td className="py-2 font-medium text-slate-900 dark:text-white">{t.description}</td>
                    <td className="py-2 text-slate-500">{t.category_name || '—'}</td>
                    <td className="py-2 text-slate-500">{t.account_name || '—'}</td>
                    <td className="py-2 text-slate-500">{t.status}</td>
                    <td
                      className={`py-2 text-right font-mono font-semibold tabular-nums ${
                        t.type === 'income' ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600'
                      }`}
                    >
                      {t.type === 'income' ? '+' : '-'}
                      {formatBRL(t.amount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
