import React, {useEffect, useRef, useState} from 'react';
import {
  AlertTriangle,
  ArrowDownCircle,
  ArrowUpCircle,
  DoorClosed,
  DoorOpen,
  Plus,
  Printer,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import {apiFetch, formatBRL} from '../lib/api';
import type {Account, AuthUser, CompanySettings, Contact, Product} from '../types';

interface CartItem {
  product_id: number | null;
  description: string;
  quantity: number;
  retail_price: number;
  wholesale_price: number;
  price_tier: 'retail' | 'wholesale';
  unit_price: number;
}

interface PosSession {
  id: number;
  user_name: string;
  account_id: number;
  account_name: string;
  opening_balance: number;
  expected_cash: number;
  opened_at: string;
  movements: Array<{id: number; type: string; amount: number; reason: string; created_at: string}>;
}

export const PosView: React.FC<{
  user: AuthUser;
  accounts: Account[];
  company: CompanySettings;
  onRefreshBootstrap: () => void;
}> = ({user, accounts, company, onRefreshBootstrap}) => {
  const [tab, setTab] = useState<'register' | 'history'>('register');
  const [session, setSession] = useState<PosSession | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [search, setSearch] = useState('');
  const [cart, setCart] = useState<CartItem[]>([]);
  const [contactId, setContactId] = useState('');
  const [contactAlerts, setContactAlerts] = useState<{hasOverdue: boolean; creditExceeded: boolean; storeCreditBalance: number} | null>(null);
  const [sellerName, setSellerName] = useState(user.name);
  const [commissionRate, setCommissionRate] = useState('0');
  const [discount, setDiscount] = useState('0');

  // Payments
  const [payments, setPayments] = useState<Array<{method: string; amount: number; installments: number; received_amount?: number}>>([
    {method: 'Dinheiro', amount: 0, installments: 1, received_amount: 0},
  ]);

  // Modals (pause shortcuts when open!)
  const [showOpenModal, setShowOpenModal] = useState(false);
  const [openForm, setOpenForm] = useState({account_id: '', opening_balance: '0'});
  const [showCloseModal, setShowCloseModal] = useState(false);
  const [countedCash, setCountedCash] = useState('0');
  const [showMovementModal, setShowMovementModal] = useState<'suprimento' | 'sangria' | null>(null);
  const [movForm, setMovForm] = useState({amount: '', reason: ''});
  const [showMiscModal, setShowMiscModal] = useState(false);
  const [miscForm, setMiscForm] = useState({description: 'Item Avulso', price: '', quantity: '1'});
  const [couponModal, setCouponModal] = useState<{
    sale_number: string;
    total: number;
    items: CartItem[];
    payments: typeof payments;
    pixQr?: string;
    width: '58mm' | '80mm';
  } | null>(null);

  // History & Returns
  const [salesPage, setSalesPage] = useState(1);
  const [salesHistory, setSalesHistory] = useState<{
    rows: Array<{id: number; sale_number: string; total: number; status: string; created_at: string; contact_name?: string; items: Array<{product_id: number | null; description: string; quantity: number; unit_price: number}>}>;
    totalPages: number;
  }>({rows: [], totalPages: 1});
  const [returnSale, setReturnSale] = useState<(typeof salesHistory.rows)[number] | null>(null);
  const [returnMethod, setReturnMethod] = useState<'store_credit' | 'cash' | 'reversal'>('store_credit');

  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const searchRef = useRef<HTMLInputElement>(null);
  const discountRef = useRef<HTMLInputElement>(null);
  const cashReceivedRef = useRef<HTMLInputElement>(null);

  const anyModalOpen = Boolean(
    showOpenModal || showCloseModal || showMovementModal || showMiscModal || couponModal || returnSale,
  );

  const subtotal = Number(cart.reduce((s, i) => s + i.quantity * i.unit_price, 0).toFixed(2));
  const discNum = Math.max(0, Number(discount || 0));
  const total = Math.max(0, Number((subtotal - discNum).toFixed(2)));
  const cashPay = payments.find((p) => p.method === 'Dinheiro');
  const changeAmount = cashPay ? Math.max(0, Number(((cashPay.received_amount || 0) - cashPay.amount).toFixed(2))) : 0;

  const loadData = async () => {
    const [sess, prods, cts] = await Promise.all([
      apiFetch<{session: PosSession | null}>('/api/pos/session/current'),
      apiFetch<Product[]>('/api/products'),
      apiFetch<Contact[]>('/api/contacts'),
    ]);
    setSession(sess.session);
    setProducts(prods.filter((p) => p.is_active));
    setContacts(cts);
  };

  const loadHistory = async (page = 1) => {
    const res = await apiFetch<typeof salesHistory>(`/api/pos/sales?page=${page}&limit=15`);
    setSalesHistory(res);
    setSalesPage(page);
  };

  useEffect(() => {
    void loadData();
  }, []);

  useEffect(() => {
    if (tab === 'history') void loadHistory(1);
  }, [tab]);

  // Keep single payment synced when only 1 payment method exists
  useEffect(() => {
    if (payments.length === 1) {
      setPayments((prev) => [{...prev[0], amount: total}]);
    }
  }, [total]);

  const addToCart = (prod: Product) => {
    setCart((prev) => {
      const idx = prev.findIndex((i) => i.product_id === prod.id);
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = {...copy[idx], quantity: copy[idx].quantity + 1};
        return copy;
      }
      return [
        ...prev,
        {
          product_id: prod.id,
          description: prod.name,
          quantity: 1,
          retail_price: prod.retail_price,
          wholesale_price: prod.wholesale_price || prod.retail_price,
          price_tier: 'retail',
          unit_price: prod.retail_price,
        },
      ];
    });
  };

  const finalizeSale = async () => {
    setErr('');
    setMsg('');
    if (!session) {
      setErr('Abra o turno do caixa primeiro.');
      return;
    }
    if (cart.length === 0) {
      setErr('Adicione itens ao carrinho.');
      return;
    }
    try {
      const res = await apiFetch<{sale_number: string; total: number; pix?: {qrDataUrl: string} | null}>('/api/pos/sales', {
        method: 'POST',
        body: JSON.stringify({
          contact_id: contactId ? Number(contactId) : null,
          seller_name: sellerName,
          commission_rate: Number(commissionRate || 0),
          discount: discNum,
          items: cart,
          payments,
        }),
      });
      setCouponModal({
        sale_number: res.sale_number,
        total: res.total,
        items: [...cart],
        payments: [...payments],
        pixQr: res.pix?.qrDataUrl,
        width: '80mm',
      });
      setCart([]);
      setDiscount('0');
      setPayments([{method: 'Dinheiro', amount: 0, installments: 1, received_amount: 0}]);
      await loadData();
      onRefreshBootstrap();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Erro ao concluir venda.');
    }
  };

  // Keyboard shortcuts (paused when sub-modals are open)
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (anyModalOpen || tab !== 'register') return;
      if (e.key === 'F2') {
        e.preventDefault();
        searchRef.current?.focus();
      } else if (e.key === 'F4') {
        e.preventDefault();
        discountRef.current?.focus();
      } else if (e.key === 'F8') {
        e.preventDefault();
        cashReceivedRef.current?.focus();
      } else if (e.key === 'F9') {
        e.preventDefault();
        setShowMiscModal(true);
      } else if (e.key === 'F10') {
        e.preventDefault();
        void finalizeSale();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  });

  const filteredProducts = products.filter((p) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q);
  });

  const handleBarcodeEnter = (e: React.KeyboardEvent) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const q = search.trim().toLowerCase();
    const exact = products.find((p) => p.sku.toLowerCase() === q);
    if (exact) {
      addToCart(exact);
      setSearch('');
      return;
    }
    if (filteredProducts.length === 1) {
      addToCart(filteredProducts[0]);
      setSearch('');
    }
  };

  return (
    <div className="space-y-4">
      {/* Header & Shift Control */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-3">
          <div className="flex gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
            <button type="button" onClick={() => setTab('register')} className={`rounded-md px-3 py-1 text-xs font-medium ${tab === 'register' ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white' : 'text-slate-600'}`}>Caixa Balcão</button>
            <button type="button" onClick={() => setTab('history')} className={`rounded-md px-3 py-1 text-xs font-medium ${tab === 'history' ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white' : 'text-slate-600'}`}>Histórico / Trocas</button>
          </div>
          {session ? (
            <span className="text-xs text-emerald-700 dark:text-emerald-400">
              Turno #{session.id} Aberto · {session.account_name} · Esperado gaveta:{' '}
              <strong className="font-mono">{formatBRL(session.expected_cash)}</strong>
            </span>
          ) : (
            <span className="text-xs text-amber-700">Caixa fechado</span>
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          {!session ? (
            <button
              type="button"
              onClick={() => {
                const cashAcc = accounts.find((a) => a.type === 'cash') || accounts[0];
                setOpenForm({account_id: cashAcc ? String(cashAcc.id) : '', opening_balance: '100'});
                setShowOpenModal(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700"
            >
              <DoorOpen className="h-3.5 w-3.5" /> Abrir Caixa
            </button>
          ) : (
            <>
              <button type="button" onClick={() => setShowMovementModal('suprimento')} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium hover:bg-slate-50 dark:border-slate-700">
                <ArrowUpCircle className="h-3.5 w-3.5 text-emerald-600" /> Suprimento
              </button>
              <button type="button" onClick={() => setShowMovementModal('sangria')} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium hover:bg-slate-50 dark:border-slate-700">
                <ArrowDownCircle className="h-3.5 w-3.5 text-rose-600" /> Sangria
              </button>
              <button type="button" onClick={() => {setCountedCash(String(session.expected_cash)); setShowCloseModal(true);}} className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white">
                <DoorClosed className="h-3.5 w-3.5" /> Fechar Turno
              </button>
            </>
          )}
        </div>
      </div>

      {msg && <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">{msg}</div>}
      {err && <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{err}</div>}

      {tab === 'register' ? (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Left: Product search & quick grid */}
          <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 lg:col-span-7">
            <div className="flex gap-2">
              <input
                ref={searchRef}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={handleBarcodeEnter}
                placeholder="[F2] Bipar código de barras (SKU) ou buscar produto..."
                className="flex-1 rounded-lg border border-slate-200 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
              <button type="button" onClick={() => setShowMiscModal(true)} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium hover:bg-slate-50 dark:border-slate-700 whitespace-nowrap">
                <Plus className="h-3.5 w-3.5" /> [F9] Item Avulso
              </button>
            </div>

            <div className="grid max-h-[460px] grid-cols-2 gap-2.5 overflow-y-auto sm:grid-cols-3">
              {filteredProducts.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => addToCart(p)}
                  className="flex flex-col justify-between rounded-lg border border-slate-200 p-3 text-left hover:border-emerald-600 hover:bg-emerald-50/40 dark:border-slate-800 dark:hover:bg-slate-800"
                >
                  <div>
                    <div className="line-clamp-2 text-xs font-semibold text-slate-900 dark:text-white">{p.name}</div>
                    <div className="mt-0.5 font-mono text-[10px] text-slate-500">
                      {p.sku || `#${p.id}`} {p.type === 'product' ? `· Est: ${p.current_stock}` : '· Serviço'}
                    </div>
                  </div>
                  <div className="mt-2 font-mono text-sm font-bold text-emerald-700 dark:text-emerald-400">
                    {formatBRL(p.retail_price)}
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* Right: Cart & Payment */}
          <div className="flex flex-col justify-between space-y-4 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 lg:col-span-5">
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={contactId}
                  onChange={async (e) => {
                    const cid = e.target.value;
                    setContactId(cid);
                    if (cid) {
                      setContactAlerts(await apiFetch(`/api/contacts/${cid}/alerts`));
                    } else {
                      setContactAlerts(null);
                    }
                  }}
                  className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
                >
                  <option value="">Consumidor Final</option>
                  {contacts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
                <div className="flex gap-1">
                  <input placeholder="Vendedor" value={sellerName} onChange={(e) => setSellerName(e.target.value)} className="w-2/3 rounded-lg border border-slate-200 px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800" />
                  <input type="number" step="0.5" placeholder="Com%" value={commissionRate} onChange={(e) => setCommissionRate(e.target.value)} className="w-1/3 rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-mono dark:border-slate-700 dark:bg-slate-800" />
                </div>
              </div>

              {contactAlerts && (contactAlerts.hasOverdue || contactAlerts.creditExceeded || contactAlerts.storeCreditBalance > 0) && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] text-amber-800">
                  {(contactAlerts.hasOverdue || contactAlerts.creditExceeded) && (
                    <span className="inline-flex items-center gap-1 font-medium text-rose-700">
                      <AlertTriangle className="h-3 w-3" /> Cliente com pendência/limite ·{' '}
                    </span>
                  )}
                  Vale-Crédito disponível: <strong className="font-mono">{formatBRL(contactAlerts.storeCreditBalance)}</strong>
                </div>
              )}

              <div className="max-h-52 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                {cart.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-400">Carrinho vazio · Pressione F2 para buscar itens</div>
                ) : (
                  cart.map((it, idx) => (
                    <div key={idx} className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-medium">{it.description}</div>
                        <div className="mt-0.5 flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              const copy = [...cart];
                              const nextTier = copy[idx].price_tier === 'retail' ? 'wholesale' : 'retail';
                              copy[idx].price_tier = nextTier;
                              copy[idx].unit_price = nextTier === 'wholesale' ? copy[idx].wholesale_price : copy[idx].retail_price;
                              setCart(copy);
                            }}
                            className="rounded border border-slate-200 px-1.5 py-0.5 text-[10px] text-slate-600 dark:border-slate-700"
                          >
                            {it.price_tier === 'retail' ? 'Varejo' : 'Atacado'}
                          </button>
                          <span className="font-mono text-[11px] text-slate-500">{formatBRL(it.unit_price)}</span>
                        </div>
                      </div>
                      <input
                        type="number"
                        min={0.01}
                        step="1"
                        value={it.quantity}
                        onChange={(e) => {
                          const copy = [...cart];
                          copy[idx].quantity = Math.max(0.01, Number(e.target.value));
                          setCart(copy);
                        }}
                        className="w-14 rounded border border-slate-200 px-1.5 py-1 text-center font-mono dark:border-slate-700 dark:bg-slate-800"
                      />
                      <span className="w-20 text-right font-mono font-semibold">{formatBRL(it.quantity * it.unit_price)}</span>
                      <button type="button" onClick={() => setCart(cart.filter((_, i) => i !== idx))} className="text-slate-400 hover:text-rose-600">
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Totals & Combined Payments */}
            <div className="space-y-3 border-t border-slate-200 pt-3 dark:border-slate-800">
              <div className="flex items-center justify-between text-xs">
                <span>Subtotal: <strong className="font-mono">{formatBRL(subtotal)}</strong></span>
                <div className="flex items-center gap-1.5">
                  <span>[F4] Desconto R$:</span>
                  <input
                    ref={discountRef}
                    type="number"
                    step="0.01"
                    value={discount}
                    onChange={(e) => setDiscount(e.target.value)}
                    className="w-20 rounded border border-slate-200 px-2 py-1 text-right font-mono text-xs dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
              </div>
              {user.role === 'operator' && (
                <div className="text-[11px] text-slate-500">Alçada do operador: máximo 10% de desconto ({formatBRL(subtotal * 0.1)})</div>
              )}

              <div className="space-y-2">
                {payments.map((p, idx) => (
                  <div key={idx} className="flex items-center gap-2 text-xs">
                    <select
                      value={p.method}
                      onChange={(e) => {
                        const next = [...payments];
                        next[idx].method = e.target.value;
                        setPayments(next);
                      }}
                      className="rounded border border-slate-200 px-2 py-1.5 dark:border-slate-700 dark:bg-slate-800"
                    >
                      <option value="Dinheiro">Dinheiro</option>
                      <option value="PIX">PIX</option>
                      <option value="Débito">Débito</option>
                      <option value="Crédito">Crédito</option>
                      <option value="Vale-Crédito">Vale-Crédito</option>
                    </select>
                    <input
                      type="number"
                      step="0.01"
                      value={p.amount}
                      onChange={(e) => {
                        const next = [...payments];
                        next[idx].amount = Number(e.target.value);
                        setPayments(next);
                      }}
                      className="w-24 rounded border border-slate-200 px-2 py-1.5 text-right font-mono dark:border-slate-700 dark:bg-slate-800"
                    />
                    {p.method === 'Crédito' && (
                      <input
                        type="number"
                        min={1}
                        max={24}
                        value={p.installments}
                        onChange={(e) => {
                          const next = [...payments];
                          next[idx].installments = Number(e.target.value);
                          setPayments(next);
                        }}
                        className="w-14 rounded border border-slate-200 px-2 py-1.5 font-mono dark:border-slate-700 dark:bg-slate-800"
                        title="Parcelas"
                      />
                    )}
                    {p.method === 'Dinheiro' && (
                      <input
                        ref={idx === 0 ? cashReceivedRef : undefined}
                        type="number"
                        step="0.01"
                        placeholder="[F8] Recebido"
                        value={p.received_amount || ''}
                        onChange={(e) => {
                          const next = [...payments];
                          next[idx].received_amount = Number(e.target.value);
                          setPayments(next);
                        }}
                        className="w-24 rounded border border-slate-200 px-2 py-1.5 text-right font-mono dark:border-slate-700 dark:bg-slate-800"
                      />
                    )}
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() => setPayments([...payments, {method: 'PIX', amount: 0, installments: 1}])}
                  className="text-[11px] font-medium text-emerald-600 hover:underline"
                >
                  + Combinar outra forma de pagamento
                </button>
              </div>

              <div className="flex items-center justify-between rounded-lg bg-slate-900 px-4 py-3 text-white">
                <div>
                  <div className="text-[11px] text-slate-400">Total a Pagar {changeAmount > 0 ? `· Troco: ${formatBRL(changeAmount)}` : ''}</div>
                  <div className="font-mono text-xl font-bold">{formatBRL(total)}</div>
                </div>
                <button
                  type="button"
                  onClick={finalizeSale}
                  className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500"
                >
                  [F10] Concluir Venda
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : (
        /* HISTORY & RETURNS TAB */
        <div className="space-y-4">
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-800/50">
                <tr>
                  <th className="px-4 py-2.5">Venda</th>
                  <th className="px-4 py-2.5">Data/Hora</th>
                  <th className="px-4 py-2.5">Cliente</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5 text-right">Total</th>
                  <th className="px-4 py-2.5 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {salesHistory.rows.map((s) => (
                  <tr key={s.id}>
                    <td className="px-4 py-2.5 font-mono font-semibold">{s.sale_number}</td>
                    <td className="px-4 py-2.5 font-mono">{s.created_at.slice(0, 16)}</td>
                    <td className="px-4 py-2.5">{s.contact_name || 'Consumidor'}</td>
                    <td className="px-4 py-2.5">{s.status}</td>
                    <td className="px-4 py-2.5 text-right font-mono font-semibold">{formatBRL(s.total)}</td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap">
                      {s.status !== 'cancelled' && (
                        <>
                          <button type="button" onClick={() => setReturnSale(s)} className="mr-2 inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-[11px]">
                            <RotateCcw className="h-3 w-3" /> Troca / Devolução
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await apiFetch(`/api/pos/sales/${s.id}/cancel`, {method: 'POST'});
                              await loadHistory(salesPage);
                              await loadData();
                            }}
                            className="rounded border border-rose-200 px-2 py-1 text-[11px] text-rose-600"
                          >
                            Cancelar
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-end gap-2 text-xs">
            <button type="button" disabled={salesPage <= 1} onClick={() => loadHistory(salesPage - 1)} className="rounded border px-3 py-1 disabled:opacity-40">Anterior</button>
            <span className="font-mono">{salesPage} / {salesHistory.totalPages}</span>
            <button type="button" disabled={salesPage >= salesHistory.totalPages} onClick={() => loadHistory(salesPage + 1)} className="rounded border px-3 py-1 disabled:opacity-40">Próxima</button>
          </div>
        </div>
      )}

      {/* OPEN SESSION MODAL */}
      {showOpenModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await apiFetch('/api/pos/session/open', {
                method: 'POST',
                body: JSON.stringify({account_id: Number(openForm.account_id), opening_balance: Number(openForm.opening_balance)}),
              });
              setShowOpenModal(false);
              await loadData();
            }}
            className="w-full max-w-sm rounded-xl bg-white p-6 dark:bg-slate-900"
          >
            <h3 className="text-base font-semibold">Abrir Turno de Caixa</h3>
            <div className="mt-4 space-y-3">
              <select required value={openForm.account_id} onChange={(e) => setOpenForm({...openForm, account_id: e.target.value})} className="w-full rounded-lg border px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800">
                <option value="">Conta física / gaveta...</option>
                {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
              <input required type="number" step="0.01" placeholder="Fundo de troco R$" value={openForm.opening_balance} onChange={(e) => setOpenForm({...openForm, opening_balance: e.target.value})} className="w-full rounded-lg border px-3 py-2 text-xs font-mono dark:border-slate-700 dark:bg-slate-800" />
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setShowOpenModal(false)} className="rounded-lg border px-3 py-1.5 text-xs">Cancelar</button>
              <button type="submit" className="rounded-lg bg-emerald-600 px-4 py-1.5 text-xs text-white">Abrir Caixa</button>
            </div>
          </form>
        </div>
      )}

      {/* MOVEMENT MODAL (SUPRIMENTO / SANGRIA) */}
      {showMovementModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await apiFetch('/api/pos/session/movement', {
                method: 'POST',
                body: JSON.stringify({type: showMovementModal, amount: Number(movForm.amount), reason: movForm.reason}),
              });
              setShowMovementModal(null);
              setMovForm({amount: '', reason: ''});
              await loadData();
            }}
            className="w-full max-w-sm rounded-xl bg-white p-6 dark:bg-slate-900"
          >
            <h3 className="text-base font-semibold capitalize">{showMovementModal} de Caixa</h3>
            <div className="mt-4 space-y-3">
              <input required type="number" step="0.01" placeholder="Valor R$" value={movForm.amount} onChange={(e) => setMovForm({...movForm, amount: e.target.value})} className="w-full rounded-lg border px-3 py-2 text-xs font-mono dark:border-slate-700 dark:bg-slate-800" />
              <input required placeholder="Motivo" value={movForm.reason} onChange={(e) => setMovForm({...movForm, reason: e.target.value})} className="w-full rounded-lg border px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800" />
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setShowMovementModal(null)} className="rounded-lg border px-3 py-1.5 text-xs">Cancelar</button>
              <button type="submit" className="rounded-lg bg-emerald-600 px-4 py-1.5 text-xs text-white">Registrar</button>
            </div>
          </form>
        </div>
      )}

      {/* CLOSE SESSION MODAL */}
      {showCloseModal && session && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const res = await apiFetch<{expected_cash: number; difference: number}>('/api/pos/session/close', {
                method: 'POST',
                body: JSON.stringify({closing_counted: Number(countedCash)}),
              });
              setShowCloseModal(false);
              setMsg(`Turno fechado. Esperado: ${formatBRL(res.expected_cash)} · Diferença: ${formatBRL(res.difference)}`);
              await loadData();
            }}
            className="w-full max-w-sm rounded-xl bg-white p-6 dark:bg-slate-900"
          >
            <h3 className="text-base font-semibold">Fechar Turno #{session.id}</h3>
            <p className="mt-1 text-xs text-slate-500">Esperado em dinheiro na gaveta: <strong className="font-mono">{formatBRL(session.expected_cash)}</strong></p>
            <div className="mt-4">
              <label className="block text-xs font-medium">Saldo contado na gaveta (R$)</label>
              <input required type="number" step="0.01" value={countedCash} onChange={(e) => setCountedCash(e.target.value)} className="mt-1 w-full rounded-lg border px-3 py-2 text-sm font-mono dark:border-slate-700 dark:bg-slate-800" />
              <div className="mt-2 font-mono text-xs">
                Diferença calculada: {formatBRL(Number(countedCash || 0) - session.expected_cash)}
              </div>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setShowCloseModal(false)} className="rounded-lg border px-3 py-1.5 text-xs">Cancelar</button>
              <button type="submit" className="rounded-lg bg-slate-900 px-4 py-1.5 text-xs text-white">Confirmar Fechamento</button>
            </div>
          </form>
        </div>
      )}

      {/* MISC ITEM MODAL (F9) */}
      {showMiscModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const price = Number(miscForm.price || 0);
              const qty = Number(miscForm.quantity || 1);
              setCart((prev) => [
                ...prev,
                {product_id: null, description: miscForm.description, quantity: qty, retail_price: price, wholesale_price: price, price_tier: 'retail', unit_price: price},
              ]);
              setShowMiscModal(false);
              setMiscForm({description: 'Item Avulso', price: '', quantity: '1'});
            }}
            className="w-full max-w-sm rounded-xl bg-white p-6 dark:bg-slate-900"
          >
            <h3 className="text-base font-semibold">Adicionar Item Avulso</h3>
            <div className="mt-3 space-y-3">
              <input required placeholder="Descrição" value={miscForm.description} onChange={(e) => setMiscForm({...miscForm, description: e.target.value})} className="w-full rounded-lg border px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800" />
              <input required type="number" step="0.01" placeholder="Valor unitário R$" value={miscForm.price} onChange={(e) => setMiscForm({...miscForm, price: e.target.value})} className="w-full rounded-lg border px-3 py-2 text-xs font-mono dark:border-slate-700 dark:bg-slate-800" />
              <input required type="number" step="0.01" placeholder="Quantidade" value={miscForm.quantity} onChange={(e) => setMiscForm({...miscForm, quantity: e.target.value})} className="w-full rounded-lg border px-3 py-2 text-xs font-mono dark:border-slate-700 dark:bg-slate-800" />
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setShowMiscModal(false)} className="rounded-lg border px-3 py-1.5 text-xs">Cancelar</button>
              <button type="submit" className="rounded-lg bg-emerald-600 px-4 py-1.5 text-xs text-white">Inserir</button>
            </div>
          </form>
        </div>
      )}

      {/* RETURN / EXCHANGE MODAL */}
      {returnSale && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-xl bg-white p-6 dark:bg-slate-900">
            <h3 className="text-base font-semibold">Troca / Devolução · {returnSale.sale_number}</h3>
            <p className="mt-1 text-xs text-slate-500">Devolvendo todos os itens da venda ({formatBRL(returnSale.total)}):</p>
            <select value={returnMethod} onChange={(e) => setReturnMethod(e.target.value as typeof returnMethod)} className="mt-3 w-full rounded-lg border px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800">
              <option value="store_credit">Gerar Vale-Crédito Loja (saldo do cliente)</option>
              <option value="cash">Reembolsar em Dinheiro da gaveta</option>
              <option value="reversal">Estorno financeiro</option>
            </select>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setReturnSale(null)} className="rounded-lg border px-3 py-1.5 text-xs">Cancelar</button>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await apiFetch(`/api/pos/sales/${returnSale.id}/return`, {
                      method: 'POST',
                      body: JSON.stringify({items: returnSale.items, refund_method: returnMethod, reason: 'Devolução no balcão'}),
                    });
                    setReturnSale(null);
                    await loadHistory(salesPage);
                    await loadData();
                  } catch (error) {
                    setErr(error instanceof Error ? error.message : 'Erro na devolução.');
                  }
                }}
                className="rounded-lg bg-emerald-600 px-4 py-1.5 text-xs text-white"
              >
                Confirmar Devolução
              </button>
            </div>
          </div>
        </div>
      )}

      {/* THERMAL RECEIPT MODAL (58mm / 80mm) */}
      {couponModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="rounded-xl bg-white p-6 text-slate-900">
            <div className="mb-3 flex items-center justify-between gap-4 no-print">
              <div className="flex gap-1 text-xs">
                <button type="button" onClick={() => setCouponModal({...couponModal, width: '58mm'})} className={`rounded border px-2 py-1 ${couponModal.width === '58mm' ? 'bg-slate-900 text-white' : ''}`}>58mm</button>
                <button type="button" onClick={() => setCouponModal({...couponModal, width: '80mm'})} className={`rounded border px-2 py-1 ${couponModal.width === '80mm' ? 'bg-slate-900 text-white' : ''}`}>80mm</button>
              </div>
              <div className="flex gap-2">
                <button type="button" onClick={() => window.print()} className="inline-flex items-center gap-1 rounded bg-slate-900 px-3 py-1 text-xs text-white"><Printer className="h-3.5 w-3.5" /> Imprimir Cupom</button>
                <button type="button" onClick={() => setCouponModal(null)} className="rounded border px-3 py-1 text-xs">Fechar</button>
              </div>
            </div>
            <div style={{width: couponModal.width === '58mm' ? '220px' : '300px'}} className="mx-auto border border-dashed border-slate-300 p-3 font-mono text-[11px]">
              <div className="text-center font-bold">{company.trade_name || company.legal_name}</div>
              <div className="text-center text-[10px]">{company.document}</div>
              <div className="my-2 border-t border-dashed border-slate-300" />
              <div className="text-center font-bold">CUPOM NÃO FISCAL · {couponModal.sale_number}</div>
              <div className="my-2 border-t border-dashed border-slate-300" />
              {couponModal.items.map((it, idx) => (
                <div key={idx} className="flex justify-between">
                  <span className="truncate">{it.quantity}x {it.description}</span>
                  <span>{formatBRL(it.quantity * it.unit_price)}</span>
                </div>
              ))}
              <div className="my-2 border-t border-dashed border-slate-300" />
              <div className="flex justify-between text-xs font-bold">
                <span>TOTAL</span>
                <span>{formatBRL(couponModal.total)}</span>
              </div>
              {couponModal.pixQr && <img src={couponModal.pixQr} alt="PIX" className="mx-auto mt-2 h-28 w-28" />}
              <div className="mt-2 text-center text-[9px] text-slate-500">{company.footer_text}</div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
