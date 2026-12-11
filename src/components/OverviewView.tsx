import React, {useEffect, useState} from 'react';
import {
  AlertCircle,
  ArrowDownRight,
  ArrowUpRight,
  CheckCircle2,
  EyeOff,
  Package,
  Plus,
  ShoppingCart,
  Store,
  Wallet,
} from 'lucide-react';
import {apiFetch, formatBRL, formatDateBR} from '../lib/api';
import type {BootstrapData, ModuleKey, ProfileType} from '../types';
import {HelpTip} from './HelpDrawer';

interface OverviewResponse {
  realBalance: number;
  projectedBalance: number;
  monthInflows: number;
  monthOutflows: number;
  pendingIncome: number;
  pendingExpense: number;
  alerts: {
    overdueBills: Array<{id: number; type: string; description: string; amount: number; paid_amount: number; due_date: string}>;
    upcomingBills: Array<{id: number; type: string; description: string; amount: number; paid_amount: number; due_date: string}>;
    lowStock: Array<{id: number; name: string; sku: string; current_stock: number; min_stock: number}>;
    expiringBatches: Array<{id: number; name: string; batch_code: string; expiry_date: string; current_stock: number}>;
    openPosSession: {id: number; user_name: string; opened_at: string} | null;
  };
  monthlySeries: Array<{month: string; income: number; expense: number}>;
  topExpenses: Array<{category_name: string; total: number}>;
}

export const OverviewView: React.FC<{
  profileType: ProfileType;
  bootstrap: BootstrapData;
  onNavigate: (mod: ModuleKey) => void;
  onRefreshBootstrap: () => void;
}> = ({profileType, bootstrap, onNavigate, onRefreshBootstrap}) => {
  const [data, setData] = useState<OverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [hideChecklist, setHideChecklist] = useState(bootstrap.preferences?.hide_onboarding === 'true');
  const [settlingId, setSettlingId] = useState<number | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const res = await apiFetch<OverviewResponse>('/api/analytics/overview');
      setData(res);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [profileType]);

  const quickSettle = async (id: number) => {
    setSettlingId(id);
    try {
      await apiFetch(`/api/transactions/${id}/settle`, {
        method: 'POST',
        body: JSON.stringify({paid_date: new Date().toISOString().slice(0, 10)}),
      });
      await load();
      onRefreshBootstrap();
    } finally {
      setSettlingId(null);
    }
  };

  const dismissChecklist = async () => {
    setHideChecklist(true);
    await apiFetch('/api/preferences/hide_onboarding', {
      method: 'PUT',
      body: JSON.stringify({value: 'true'}),
    });
  };

  if (loading || !data) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-24 animate-pulse rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900" />
          ))}
        </div>
      </div>
    );
  }

  const maxChartVal = Math.max(
    100,
    ...data.monthlySeries.flatMap((m) => [m.income, m.expense]),
  );

  const onboardingSteps = [
    {done: bootstrap.accounts.length >= 2, label: 'Conferir contas bancárias / caixa', mod: 'accounts' as ModuleKey},
    {done: bootstrap.categories.length >= 5, label: 'Revisar Plano de Contas', mod: 'categories' as ModuleKey},
    {done: data.monthInflows > 0 || data.monthOutflows > 0 || data.pendingIncome > 0 || data.pendingExpense > 0, label: 'Registrar primeiro lançamento', mod: 'transactions' as ModuleKey},
    ...(profileType === 'business'
      ? [{done: Boolean(bootstrap.company?.document), label: 'Configurar dados da Minha Empresa', mod: 'commercial' as ModuleKey}]
      : []),
  ];

  return (
    <div className="space-y-6">
      {/* Atalhos do Dia */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900">
        <div className="text-xs font-medium text-slate-600 dark:text-slate-400">Atalhos do dia</div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate('transactions')}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            Novo Lançamento
          </button>
          {profileType === 'business' && (
            <>
              <button
                type="button"
                onClick={() => onNavigate('pos')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <Store className="h-3.5 w-3.5" />
                Abrir PDV
              </button>
              <button
                type="button"
                onClick={() => onNavigate('commercial')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <ShoppingCart className="h-3.5 w-3.5" />
                Pedidos & Estoque
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => onNavigate('reconciliation')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            Conciliar Extrato
          </button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span className="flex items-center">
              Saldo Real
              <HelpTip title="Saldo Real" text="Soma dos saldos iniciais + movimentações já pagas/recebidas e transferências." />
            </span>
            <Wallet className="h-4 w-4 text-slate-400" />
          </div>
          <div className={`mt-2 font-mono text-2xl font-bold tabular-nums ${data.realBalance >= 0 ? 'text-slate-900 dark:text-white' : 'text-rose-600'}`}>
            {formatBRL(data.realBalance)}
          </div>
          <div className="mt-1 text-xs text-slate-500">Disponível em contas ativas</div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span className="flex items-center">
              Saldo Projetado
              <HelpTip title="Saldo Projetado" text="Saldo real somado aos recebíveis em aberto menos contas a pagar pendentes." />
            </span>
          </div>
          <div className={`mt-2 font-mono text-2xl font-bold tabular-nums ${data.projectedBalance >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600'}`}>
            {formatBRL(data.projectedBalance)}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            A receber {formatBRL(data.pendingIncome)} · A pagar {formatBRL(data.pendingExpense)}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Entradas do Mês</span>
            <ArrowUpRight className="h-4 w-4 text-emerald-600" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
            {formatBRL(data.monthInflows)}
          </div>
          <div className="mt-1 text-xs text-slate-500">Realizado no mês corrente</div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Saídas do Mês</span>
            <ArrowDownRight className="h-4 w-4 text-rose-600" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-rose-600 dark:text-rose-400">
            {formatBRL(data.monthOutflows)}
          </div>
          <div className="mt-1 text-xs text-slate-500">Pagamentos realizados</div>
        </div>
      </div>

      {/* Primeiros passos checklist (hideable) */}
      {!hideChecklist && (
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Primeiros passos no CaixaFácil</h3>
            <button
              type="button"
              onClick={dismissChecklist}
              className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
            >
              <EyeOff className="h-3.5 w-3.5" />
              Ocultar guia
            </button>
          </div>
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {onboardingSteps.map((st, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => onNavigate(st.mod)}
                className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-left text-xs hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800"
              >
                <CheckCircle2 className={`h-4 w-4 shrink-0 ${st.done ? 'text-emerald-600' : 'text-slate-300 dark:text-slate-600'}`} />
                <span className={st.done ? 'text-slate-500 line-through' : 'font-medium text-slate-800 dark:text-slate-200'}>
                  {st.label}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Proactive Alerts + Charts */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* Alertas do dia */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 lg:col-span-1">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
            <AlertCircle className="h-4 w-4 text-amber-600" />
            Alertas Proativos do Dia
          </div>

          <div className="mt-4 space-y-4 text-xs">
            {profileType === 'business' && (
              <div className="flex items-center justify-between border-b border-slate-100 pb-2 dark:border-slate-800">
                <span className="text-slate-600 dark:text-slate-400">Turno do PDV</span>
                {data.alerts.openPosSession ? (
                  <button
                    type="button"
                    onClick={() => onNavigate('pos')}
                    className="font-medium text-emerald-700 hover:underline dark:text-emerald-400"
                  >
                    Aberto · {data.alerts.openPosSession.user_name}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => onNavigate('pos')}
                    className="font-medium text-slate-600 hover:underline dark:text-slate-300"
                  >
                    Fechado · Abrir caixa
                  </button>
                )}
              </div>
            )}

            <div>
              <div className="font-medium text-rose-700 dark:text-rose-400">
                Contas vencidas ({data.alerts.overdueBills.length})
              </div>
              {data.alerts.overdueBills.length === 0 ? (
                <p className="mt-1 text-slate-500">Nenhuma conta vencida.</p>
              ) : (
                <div className="mt-1.5 space-y-1.5">
                  {data.alerts.overdueBills.slice(0, 4).map((b) => (
                    <div key={b.id} className="flex items-center justify-between gap-2 rounded-lg border border-rose-100 bg-rose-50/50 px-2.5 py-1.5 dark:border-rose-950 dark:bg-rose-950/20">
                      <div className="min-w-0">
                        <div className="truncate font-medium text-slate-800 dark:text-slate-200">{b.description}</div>
                        <div className="font-mono text-[11px] text-slate-500">
                          {formatDateBR(b.due_date)} · {formatBRL(b.amount - b.paid_amount)}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={settlingId === b.id}
                        onClick={() => quickSettle(b.id)}
                        className="shrink-0 rounded bg-emerald-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-emerald-700"
                      >
                        {settlingId === b.id ? '...' : 'Baixar'}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div>
              <div className="font-medium text-amber-700 dark:text-amber-400">
                Vencendo em até 3 dias ({data.alerts.upcomingBills.length})
              </div>
              {data.alerts.upcomingBills.length === 0 ? (
                <p className="mt-1 text-slate-500">Nenhum vencimento nos próximos 3 dias.</p>
              ) : (
                <ul className="mt-1 space-y-1 text-slate-600 dark:text-slate-300">
                  {data.alerts.upcomingBills.slice(0, 4).map((b) => (
                    <li key={b.id} className="flex justify-between gap-2">
                      <span className="truncate">{b.description}</span>
                      <span className="font-mono tabular-nums">{formatBRL(b.amount - b.paid_amount)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {profileType === 'business' && (
              <>
                <div>
                  <div className="flex items-center gap-1 font-medium text-slate-800 dark:text-slate-200">
                    <Package className="h-3.5 w-3.5 text-amber-600" />
                    Estoque mínimo ({data.alerts.lowStock.length})
                  </div>
                  {data.alerts.lowStock.length === 0 ? (
                    <p className="mt-1 text-slate-500">Estoque dentro do nível mínimo.</p>
                  ) : (
                    <ul className="mt-1 space-y-1 text-slate-600 dark:text-slate-300">
                      {data.alerts.lowStock.slice(0, 3).map((p) => (
                        <li key={p.id} className="flex justify-between">
                          <span className="truncate">{p.name}</span>
                          <span className="font-mono text-rose-600">{p.current_stock} / {p.min_stock}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                {data.alerts.expiringBatches.length > 0 && (
                  <div>
                    <div className="font-medium text-amber-700 dark:text-amber-400">
                      Lotes vencendo em 30d ({data.alerts.expiringBatches.length})
                    </div>
                    <ul className="mt-1 space-y-1 text-slate-600 dark:text-slate-300">
                      {data.alerts.expiringBatches.slice(0, 3).map((p) => (
                        <li key={p.id} className="flex justify-between">
                          <span className="truncate">{p.name} ({p.batch_code || 'Lote'})</span>
                          <span className="font-mono">{formatDateBR(p.expiry_date)}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        {/* Gráfico comparativo 6 meses + Ranking despesas */}
        <div className="space-y-6 lg:col-span-2">
          <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Receitas vs Despesas · Últimos 6 Meses
              </h3>
              <div className="flex items-center gap-4 text-xs text-slate-500">
                <span className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm bg-emerald-600" /> Entradas
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm bg-rose-500" /> Saídas
                </span>
              </div>
            </div>
            <div className="mt-5 grid grid-cols-6 gap-3">
              {data.monthlySeries.map((m) => {
                const hInc = Math.round((m.income / maxChartVal) * 120);
                const hExp = Math.round((m.expense / maxChartVal) * 120);
                return (
                  <div key={m.month} className="flex flex-col items-center">
                    <div className="flex h-32 items-end gap-1.5">
                      <div
                        title={`Receitas: ${formatBRL(m.income)}`}
                        style={{height: `${Math.max(4, hInc)}px`}}
                        className="w-5 rounded-t bg-emerald-600 transition-all"
                      />
                      <div
                        title={`Despesas: ${formatBRL(m.expense)}`}
                        style={{height: `${Math.max(4, hExp)}px`}}
                        className="w-5 rounded-t bg-rose-500 transition-all"
                      />
                    </div>
                    <div className="mt-2 font-mono text-[11px] text-slate-500">{m.month}</div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Maiores Despesas do Mês por Categoria
            </h3>
            {data.topExpenses.length === 0 ? (
              <p className="mt-3 text-xs text-slate-500">Nenhuma despesa lançada neste mês ainda.</p>
            ) : (
              <div className="mt-3 space-y-2.5">
                {data.topExpenses.map((item, idx) => {
                  const maxExp = Math.max(1, data.topExpenses[0]?.total || 1);
                  const pct = Math.round((item.total / maxExp) * 100);
                  return (
                    <div key={idx} className="space-y-1">
                      <div className="flex justify-between text-xs">
                        <span className="font-medium text-slate-700 dark:text-slate-300">{item.category_name}</span>
                        <span className="font-mono tabular-nums text-slate-900 dark:text-white">{formatBRL(item.total)}</span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                        <div className="h-full rounded-full bg-slate-700 dark:bg-emerald-500" style={{width: `${pct}%`}} />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
