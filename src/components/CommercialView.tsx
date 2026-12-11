import React, {useEffect, useState} from 'react';
import {
  ArrowRightLeft,
  ClipboardList,
  Factory,
  History,
  Package,
  Plus,
  Printer,
  ShoppingCart,
  Tag,
  Trash2,
  Upload,
} from 'lucide-react';
import {apiFetch, formatBRL, formatDateBR} from '../lib/api';
import type {Account, Category, CompanySettings, Contact, Product} from '../types';

export const CommercialView: React.FC<{
  company: CompanySettings;
  accounts: Account[];
  categories: Category[];
  onRefreshBootstrap: () => void;
}> = ({company, accounts, categories, onRefreshBootstrap}) => {
  const [tab, setTab] = useState<'company' | 'catalog' | 'orders' | 'production'>('catalog');
  const [compForm, setCompForm] = useState<CompanySettings>(company);
  const [products, setProducts] = useState<Product[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [orders, setOrders] = useState<Array<Record<string, unknown> & {id: number; order_type: string; order_number: string; status: string; total: number; discount: number; issue_date: string; contact_name?: string; contact_document?: string; seller_name?: string; items: Array<{description: string; quantity: number; unit_price: number; total: number}>}>>([]);
  const [boms, setBoms] = useState<Array<{id: number; finished_product_id: number; finished_name: string; ingredient_name: string; quantity: number; ingredient_unit: string; ingredient_cost: number}>>([]);
  const [prodOrders, setProdOrders] = useState<Array<{id: number; order_number: string; finished_name: string; quantity: number; extra_cost: number; status: string; created_at: string}>>([]);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  // Product modal
  const [showProdModal, setShowProdModal] = useState(false);
  const [editProdId, setEditProdId] = useState<number | null>(null);
  const [prodForm, setProdForm] = useState({
    type: 'product',
    sku: '',
    name: '',
    ncm: '',
    unit: 'UN',
    cost_price: '0',
    retail_price: '0',
    wholesale_price: '0',
    current_stock: '0',
    min_stock: '0',
    batch_code: '',
    expiry_date: '',
    default_supplier_id: '',
  });

  // Kardex & Manual Movement & Inventory & Shelf Labels
  const [kardexProd, setKardexProd] = useState<Product | null>(null);
  const [kardexRows, setKardexRows] = useState<Array<{id: number; type: string; quantity: number; unit_cost: number; balance_after: number; reason: string; created_at: string}>>([]);
  const [kardexPage, setKardexPage] = useState(1);
  const [kardexTotalPages, setKardexTotalPages] = useState(1);
  const [moveProd, setMoveProd] = useState<Product | null>(null);
  const [moveForm, setMoveForm] = useState({type: 'in', quantity: '1', unit_cost: '', reason: ''});
  const [showInventory, setShowInventory] = useState(false);
  const [invCounts, setInvCounts] = useState<Record<number, string>>({});
  const [showLabels, setShowLabels] = useState(false);

  // Order modal + Invoice modal + Print modal
  const [showOrderModal, setShowOrderModal] = useState(false);
  const [orderForm, setOrderForm] = useState({
    order_type: 'ORC',
    contact_id: '',
    seller_name: '',
    commission_rate: '0',
    price_tier: 'retail',
    discount: '0',
    notes: '',
  });
  const [orderItems, setOrderItems] = useState<Array<{product_id: string; description: string; quantity: number; unit_price: number}>>([]);
  const [invoiceOrder, setInvoiceOrder] = useState<{id: number; order_number: string} | null>(null);
  const [invoiceForm, setInvoiceForm] = useState({account_id: '', category_id: '', installments: '1'});
  const [printOrder, setPrintOrder] = useState<(typeof orders)[number] & {pixQr?: string; pixPayload?: string} | null>(null);

  // Production forms
  const [bomForm, setBomForm] = useState({finished_product_id: '', ingredient_product_id: '', quantity: '1'});
  const [opForm, setOpForm] = useState({finished_product_id: '', quantity: '1', extra_cost: '0', notes: ''});

  useEffect(() => {
    setCompForm(company);
  }, [company]);

  const loadAll = async () => {
    const [prods, cts, ords, bm, pos] = await Promise.all([
      apiFetch<Product[]>('/api/products'),
      apiFetch<Contact[]>('/api/contacts'),
      apiFetch<typeof orders>('/api/orders'),
      apiFetch<typeof boms>('/api/boms'),
      apiFetch<typeof prodOrders>('/api/production-orders'),
    ]);
    setProducts(prods);
    setContacts(cts);
    setOrders(ords);
    setBoms(bm);
    setProdOrders(pos);
  };

  useEffect(() => {
    void loadAll();
  }, []);

  const saveCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/api/company', {method: 'PUT', body: JSON.stringify(compForm)});
    setMsg('Dados da empresa salvos.');
    onRefreshBootstrap();
  };

  const uploadLogo = async (file: File) => {
    const fd = new FormData();
    fd.append('logo', file);
    const res = await apiFetch<{logo_path: string}>('/api/company/logo', {method: 'POST', body: fd});
    setCompForm((c) => ({...c, logo_path: res.logo_path}));
    onRefreshBootstrap();
  };

  const saveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload = {
      ...prodForm,
      cost_price: Number(prodForm.cost_price),
      retail_price: Number(prodForm.retail_price),
      wholesale_price: Number(prodForm.wholesale_price),
      current_stock: Number(prodForm.current_stock),
      min_stock: Number(prodForm.min_stock),
      default_supplier_id: prodForm.default_supplier_id ? Number(prodForm.default_supplier_id) : null,
    };
    if (editProdId) {
      await apiFetch(`/api/products/${editProdId}`, {method: 'PUT', body: JSON.stringify(payload)});
    } else {
      await apiFetch('/api/products', {method: 'POST', body: JSON.stringify(payload)});
    }
    setShowProdModal(false);
    setEditProdId(null);
    await loadAll();
  };

  const openKardex = async (prod: Product, page = 1) => {
    setKardexProd(prod);
    const res = await apiFetch<{rows: typeof kardexRows; page: number; totalPages: number}>(
      `/api/products/${prod.id}/kardex?page=${page}&limit=15`,
    );
    setKardexRows(res.rows);
    setKardexPage(res.page);
    setKardexTotalPages(res.totalPages);
  };

  const submitMove = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!moveProd) return;
    await apiFetch(`/api/products/${moveProd.id}/movement`, {
      method: 'POST',
      body: JSON.stringify({
        type: moveForm.type,
        quantity: Number(moveForm.quantity),
        unit_cost: moveForm.unit_cost ? Number(moveForm.unit_cost) : undefined,
        reason: moveForm.reason,
      }),
    });
    setMoveProd(null);
    await loadAll();
  };

  const openOrderPrint = async (ord: (typeof orders)[number]) => {
    const pix = await apiFetch<{payload: string; qrDataUrl: string}>(`/api/orders/${ord.id}/pix`);
    setPrintOrder({...ord, pixQr: pix.qrDataUrl, pixPayload: pix.payload});
  };

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-lg font-semibold text-slate-900 dark:text-white">Comercial, Estoque e Produção</h2>
        <p className="text-xs text-slate-500">Exclusivo Empresa/MEI · Dados do emitente, Kardex, etiquetas, pedidos ORC/PV/PC/OS e produção BOM/OP.</p>
      </div>

      <div className="flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
        {[
          {id: 'company', label: 'Minha Empresa'},
          {id: 'catalog', label: 'Catálogo e Estoque'},
          {id: 'orders', label: 'Pedidos e OS'},
          {id: 'production', label: 'Produção (BOM e OP)'},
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

      {msg && <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">{msg}</div>}
      {err && <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{err}</div>}

      {/* TAB 1: MINHA EMPRESA */}
      {tab === 'company' && (
        <form onSubmit={saveCompany} className="grid grid-cols-1 gap-4 rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900 md:grid-cols-2">
          <div>
            <label className="block text-xs font-medium">Razão Social</label>
            <input value={compForm.legal_name || ''} onChange={(e) => setCompForm({...compForm, legal_name: e.target.value})} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800" />
          </div>
          <div>
            <label className="block text-xs font-medium">Nome Fantasia</label>
            <input value={compForm.trade_name || ''} onChange={(e) => setCompForm({...compForm, trade_name: e.target.value})} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800" />
          </div>
          <div>
            <label className="block text-xs font-medium">CNPJ / CPF</label>
            <input value={compForm.document || ''} onChange={(e) => setCompForm({...compForm, document: e.target.value})} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono dark:border-slate-700 dark:bg-slate-800" />
          </div>
          <div>
            <label className="block text-xs font-medium">Inscrição Estadual (IE)</label>
            <input value={compForm.ie || ''} onChange={(e) => setCompForm({...compForm, ie: e.target.value})} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono dark:border-slate-700 dark:bg-slate-800" />
          </div>
          <div className="md:col-span-2">
            <label className="block text-xs font-medium">Endereço Completo</label>
            <input value={compForm.address || ''} onChange={(e) => setCompForm({...compForm, address: e.target.value})} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800" />
          </div>
          <div>
            <label className="block text-xs font-medium">Telefone / WhatsApp</label>
            <input value={compForm.phone || ''} onChange={(e) => setCompForm({...compForm, phone: e.target.value})} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800" />
          </div>
          <div>
            <label className="block text-xs font-medium">E-mail</label>
            <input value={compForm.email || ''} onChange={(e) => setCompForm({...compForm, email: e.target.value})} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800" />
          </div>
          <div>
            <label className="block text-xs font-medium">Chave PIX Padrão</label>
            <input value={compForm.pix_key || ''} onChange={(e) => setCompForm({...compForm, pix_key: e.target.value})} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800" />
          </div>
          <div>
            <label className="block text-xs font-medium">Texto de Rodapé (PDFs e Cupons)</label>
            <input value={compForm.footer_text || ''} onChange={(e) => setCompForm({...compForm, footer_text: e.target.value})} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800" />
          </div>
          <div className="flex items-center gap-4 md:col-span-2">
            {compForm.logo_path && <img src={compForm.logo_path} alt="Logotipo" className="h-12 w-12 rounded border border-slate-200 object-contain p-1" />}
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium hover:bg-slate-50 dark:border-slate-700">
              <Upload className="h-3.5 w-3.5" /> Enviar Logotipo
              <input type="file" accept=".png,.jpg,.jpeg,.webp,.svg" className="hidden" onChange={(e) => e.target.files?.[0] && uploadLogo(e.target.files[0])} />
            </label>
            <button type="submit" className="ml-auto rounded-lg bg-emerald-600 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-700">
              Salvar Dados da Empresa
            </button>
          </div>
        </form>
      )}

      {/* TAB 2: CATALOGO E ESTOQUE */}
      {tab === 'catalog' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => {
                const map: Record<number, string> = {};
                for (const p of products) map[p.id] = String(p.current_stock);
                setInvCounts(map);
                setShowInventory(true);
              }} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium hover:bg-slate-50 dark:border-slate-700">
                <ClipboardList className="h-3.5 w-3.5" /> Inventário Físico
              </button>
              <button
                type="button"
                onClick={async () => {
                  try {
                    const res = await apiFetch<{orderIds: number[]}>('/api/products/replenish-po', {method: 'POST'});
                    setMsg(`${res.orderIds.length} Pedido(s) de Compra (PC) de reposição gerado(s).`);
                    await loadAll();
                  } catch (error) {
                    setErr(error instanceof Error ? error.message : 'Nenhum item abaixo do mínimo.');
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium hover:bg-slate-50 dark:border-slate-700"
              >
                <ShoppingCart className="h-3.5 w-3.5" /> Gerar PC Reposição
              </button>
              <button type="button" onClick={() => setShowLabels(true)} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium hover:bg-slate-50 dark:border-slate-700">
                <Tag className="h-3.5 w-3.5" /> Etiquetas de Gôndola
              </button>
            </div>
            <button
              type="button"
              onClick={() => {
                setEditProdId(null);
                setProdForm({type: 'product', sku: '', name: '', ncm: '', unit: 'UN', cost_price: '0', retail_price: '0', wholesale_price: '0', current_stock: '0', min_stock: '0', batch_code: '', expiry_date: '', default_supplier_id: ''});
                setShowProdModal(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-medium text-white hover:bg-emerald-700"
            >
              <Plus className="h-4 w-4" /> Novo Produto / Serviço
            </button>
          </div>

          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-800/50">
                <tr>
                  <th className="px-3 py-2.5">SKU / Nome</th>
                  <th className="px-3 py-2.5 text-right">Custo</th>
                  <th className="px-3 py-2.5 text-right">Varejo</th>
                  <th className="px-3 py-2.5 text-right">Atacado</th>
                  <th className="px-3 py-2.5 text-right">Estoque / Mín</th>
                  <th className="px-3 py-2.5 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {products.map((p) => (
                  <tr key={p.id}>
                    <td className="px-3 py-2.5">
                      <div className="font-medium text-slate-900 dark:text-white">{p.name}</div>
                      <div className="font-mono text-[11px] text-slate-500">
                        {p.sku || 'S/SKU'} · {p.unit} {p.batch_code ? `· Lote ${p.batch_code}` : ''} {p.expiry_date ? `· Val ${formatDateBR(p.expiry_date)}` : ''}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono">{formatBRL(p.cost_price)}</td>
                    <td className="px-3 py-2.5 text-right font-mono font-semibold">{formatBRL(p.retail_price)}</td>
                    <td className="px-3 py-2.5 text-right font-mono">{formatBRL(p.wholesale_price)}</td>
                    <td className={`px-3 py-2.5 text-right font-mono ${p.type === 'product' && p.min_stock > 0 && p.current_stock <= p.min_stock ? 'font-bold text-rose-600' : ''}`}>
                      {p.type === 'service' ? 'Serviço' : `${p.current_stock} / ${p.min_stock}`}
                    </td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap">
                      <button type="button" onClick={() => {setMoveProd(p); setMoveForm({type: 'in', quantity: '1', unit_cost: String(p.cost_price), reason: ''});}} className="mr-1.5 rounded border border-slate-200 px-2 py-1 text-[11px] dark:border-slate-700">Movimentar</button>
                      <button type="button" onClick={() => openKardex(p, 1)} className="mr-1.5 inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-[11px] dark:border-slate-700"><History className="h-3 w-3" /> Kardex</button>
                      <button type="button" onClick={async () => {await apiFetch(`/api/products/${p.id}`, {method: 'DELETE'}); await loadAll();}} className="text-slate-400 hover:text-rose-600"><Trash2 className="inline h-3.5 w-3.5" /></button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: PEDIDOS E OS */}
      {tab === 'orders' && (
        <div className="space-y-4">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => {
                setOrderItems([{product_id: products[0]?.id ? String(products[0].id) : '', description: products[0]?.name || 'Item', quantity: 1, unit_price: products[0]?.retail_price || 0}]);
                setShowOrderModal(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-medium text-white hover:bg-emerald-700"
            >
              <Plus className="h-4 w-4" /> Novo ORC / PV / PC / OS
            </button>
          </div>
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-800/50">
                <tr>
                  <th className="px-4 py-2.5">Número</th>
                  <th className="px-4 py-2.5">Cliente / Fornecedor</th>
                  <th className="px-4 py-2.5">Vendedor</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5 text-right">Total</th>
                  <th className="px-4 py-2.5 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {orders.map((o) => (
                  <tr key={o.id}>
                    <td className="px-4 py-2.5 font-mono font-semibold">{o.order_number}</td>
                    <td className="px-4 py-2.5">{o.contact_name || 'Avulso'}</td>
                    <td className="px-4 py-2.5">{o.seller_name || '—'}</td>
                    <td className="px-4 py-2.5">{o.status}</td>
                    <td className="px-4 py-2.5 text-right font-mono font-semibold">{formatBRL(o.total)}</td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap">
                      <div className="inline-flex gap-1">
                        <button type="button" onClick={() => openOrderPrint(o)} className="rounded border border-slate-200 px-2 py-1 text-[11px]">PDF A4</button>
                        {o.order_type === 'ORC' && o.status !== 'cancelled' && (
                          <button
                            type="button"
                            onClick={async () => {
                              await apiFetch(`/api/orders/${o.id}/convert`, {method: 'POST', body: JSON.stringify({target_type: 'PV'})});
                              await loadAll();
                            }}
                            className="inline-flex items-center gap-1 rounded bg-slate-900 px-2 py-1 text-[11px] text-white"
                          >
                            <ArrowRightLeft className="h-3 w-3" /> Converter PV
                          </button>
                        )}
                        {o.order_type !== 'ORC' && o.status !== 'invoiced' && o.status !== 'cancelled' && (
                          <button
                            type="button"
                            onClick={() => {
                              setInvoiceOrder({id: o.id, order_number: o.order_number});
                              setInvoiceForm({account_id: accounts[0]?.id ? String(accounts[0].id) : '', category_id: '', installments: '1'});
                            }}
                            className="rounded bg-emerald-600 px-2 py-1 text-[11px] text-white"
                          >
                            Faturar
                          </button>
                        )}
                        {o.status !== 'cancelled' && (
                          <button
                            type="button"
                            onClick={async () => {
                              await apiFetch(`/api/orders/${o.id}/cancel`, {method: 'POST', body: JSON.stringify({reverse_stock: true})});
                              await loadAll();
                            }}
                            className="rounded border border-rose-200 px-2 py-1 text-[11px] text-rose-600"
                          >
                            Cancelar
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: PRODUCAO (BOM E OP) */}
      {tab === 'production' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="flex items-center gap-2 text-sm font-semibold"><Package className="h-4 w-4 text-emerald-600" /> Ficha Técnica (BOM)</h3>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await apiFetch('/api/boms', {method: 'POST', body: JSON.stringify({...bomForm, quantity: Number(bomForm.quantity)})});
                await loadAll();
              }}
              className="grid grid-cols-1 gap-2 sm:grid-cols-4"
            >
              <select required value={bomForm.finished_product_id} onChange={(e) => setBomForm({...bomForm, finished_product_id: e.target.value})} className="rounded-lg border border-slate-200 px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800">
                <option value="">Produto Acabado...</option>
                {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
              <select required value={bomForm.ingredient_product_id} onChange={(e) => setBomForm({...bomForm, ingredient_product_id: e.target.value})} className="rounded-lg border border-slate-200 px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800">
                <option value="">Insumo...</option>
                {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
              <input required type="number" step="0.001" placeholder="Qtd" value={bomForm.quantity} onChange={(e) => setBomForm({...bomForm, quantity: e.target.value})} className="rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-mono dark:border-slate-700 dark:bg-slate-800" />
              <button type="submit" className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white">Vincular</button>
            </form>
            <div className="divide-y divide-slate-100 text-xs dark:divide-slate-800">
              {boms.map((b) => (
                <div key={b.id} className="flex items-center justify-between py-2">
                  <span><strong>{b.finished_name}</strong> ← {b.quantity} {b.ingredient_unit} de {b.ingredient_name}</span>
                  <button type="button" onClick={async () => {await apiFetch(`/api/boms/${b.id}`, {method: 'DELETE'}); await loadAll();}} className="text-rose-600">Remover</button>
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="flex items-center gap-2 text-sm font-semibold"><Factory className="h-4 w-4 text-emerald-600" /> Ordens de Produção (OP)</h3>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await apiFetch('/api/production-orders', {
                  method: 'POST',
                  body: JSON.stringify({
                    finished_product_id: Number(opForm.finished_product_id),
                    quantity: Number(opForm.quantity),
                    extra_cost: Number(opForm.extra_cost || 0),
                    notes: opForm.notes,
                  }),
                });
                await loadAll();
              }}
              className="grid grid-cols-1 gap-2 sm:grid-cols-4"
            >
              <select required value={opForm.finished_product_id} onChange={(e) => setOpForm({...opForm, finished_product_id: e.target.value})} className="rounded-lg border border-slate-200 px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800">
                <option value="">Produto...</option>
                {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
              <input required type="number" step="0.01" placeholder="Qtd Produzir" value={opForm.quantity} onChange={(e) => setOpForm({...opForm, quantity: e.target.value})} className="rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-mono dark:border-slate-700 dark:bg-slate-800" />
              <input type="number" step="0.01" placeholder="Custo Extra R$" value={opForm.extra_cost} onChange={(e) => setOpForm({...opForm, extra_cost: e.target.value})} className="rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-mono dark:border-slate-700 dark:bg-slate-800" />
              <button type="submit" className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white">Criar OP</button>
            </form>
            <div className="divide-y divide-slate-100 text-xs dark:divide-slate-800">
              {prodOrders.map((op) => (
                <div key={op.id} className="flex items-center justify-between gap-2 py-2">
                  <div>
                    <div className="font-mono font-semibold">{op.order_number} · {op.finished_name} ({op.quantity}x)</div>
                    <div className="text-[11px] text-slate-500">Status: {op.status} · Custo extra: {formatBRL(op.extra_cost)}</div>
                  </div>
                  <div className="flex gap-1">
                    {op.status === 'planned' && (
                      <button type="button" onClick={async () => {await apiFetch(`/api/production-orders/${op.id}/transition`, {method: 'POST', body: JSON.stringify({next_status: 'in_production'})}); await loadAll();}} className="rounded border border-slate-200 px-2 py-1 text-[11px]">Iniciar</button>
                    )}
                    {(op.status === 'planned' || op.status === 'in_production') && (
                      <button type="button" onClick={async () => {await apiFetch(`/api/production-orders/${op.id}/transition`, {method: 'POST', body: JSON.stringify({next_status: 'completed'})}); await loadAll();}} className="rounded bg-emerald-600 px-2 py-1 text-[11px] text-white">Concluir</button>
                    )}
                    {op.status !== 'cancelled' && (
                      <button type="button" onClick={async () => {await apiFetch(`/api/production-orders/${op.id}/transition`, {method: 'POST', body: JSON.stringify({next_status: 'cancelled'})}); await loadAll();}} className="rounded border border-rose-200 px-2 py-1 text-[11px] text-rose-600">Cancelar</button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* MODALS */}
      {showProdModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form onSubmit={saveProduct} className="w-full max-w-xl rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="text-base font-semibold">Cadastro de Produto / Serviço</h3>
            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
              <select value={prodForm.type} onChange={(e) => setProdForm({...prodForm, type: e.target.value})} className="rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800">
                <option value="product">Produto</option>
                <option value="service">Serviço</option>
              </select>
              <input placeholder="SKU / Cód Barras" value={prodForm.sku} onChange={(e) => setProdForm({...prodForm, sku: e.target.value})} className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono dark:border-slate-700 dark:bg-slate-800" />
              <input placeholder="Unidade (UN)" value={prodForm.unit} onChange={(e) => setProdForm({...prodForm, unit: e.target.value})} className="rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800" />
              <input required placeholder="Nome do item" value={prodForm.name} onChange={(e) => setProdForm({...prodForm, name: e.target.value})} className="col-span-2 rounded-lg border border-slate-200 px-3 py-2 text-xs sm:col-span-3 dark:border-slate-700 dark:bg-slate-800" />
              <input type="number" step="0.01" placeholder="Custo R$" value={prodForm.cost_price} onChange={(e) => setProdForm({...prodForm, cost_price: e.target.value})} className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono dark:border-slate-700 dark:bg-slate-800" />
              <input type="number" step="0.01" placeholder="Preço Varejo" value={prodForm.retail_price} onChange={(e) => setProdForm({...prodForm, retail_price: e.target.value})} className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono dark:border-slate-700 dark:bg-slate-800" />
              <input type="number" step="0.01" placeholder="Preço Atacado" value={prodForm.wholesale_price} onChange={(e) => setProdForm({...prodForm, wholesale_price: e.target.value})} className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono dark:border-slate-700 dark:bg-slate-800" />
              <input type="number" step="0.01" placeholder="Estoque Inicial" value={prodForm.current_stock} onChange={(e) => setProdForm({...prodForm, current_stock: e.target.value})} className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono dark:border-slate-700 dark:bg-slate-800" />
              <input type="number" step="0.01" placeholder="Estoque Mínimo" value={prodForm.min_stock} onChange={(e) => setProdForm({...prodForm, min_stock: e.target.value})} className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono dark:border-slate-700 dark:bg-slate-800" />
              <input placeholder="Lote" value={prodForm.batch_code} onChange={(e) => setProdForm({...prodForm, batch_code: e.target.value})} className="rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800" />
              <input type="date" placeholder="Validade" value={prodForm.expiry_date} onChange={(e) => setProdForm({...prodForm, expiry_date: e.target.value})} className="rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800" />
              <select value={prodForm.default_supplier_id} onChange={(e) => setProdForm({...prodForm, default_supplier_id: e.target.value})} className="col-span-2 rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800">
                <option value="">Fornecedor padrão...</option>
                {contacts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setShowProdModal(false)} className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs">Cancelar</button>
              <button type="submit" className="rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-medium text-white">Salvar</button>
            </div>
          </form>
        </div>
      )}

      {kardexProd && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-2xl rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="text-base font-semibold">Kardex · {kardexProd.name}</h3>
            <div className="mt-3 max-h-72 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-800">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800">
                  <tr>
                    <th className="px-3 py-2">Data</th>
                    <th className="px-3 py-2">Tipo</th>
                    <th className="px-3 py-2 text-right">Qtd</th>
                    <th className="px-3 py-2 text-right">Saldo</th>
                    <th className="px-3 py-2">Motivo</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {kardexRows.map((m) => (
                    <tr key={m.id}>
                      <td className="px-3 py-2 font-mono">{m.created_at.slice(0, 16)}</td>
                      <td className="px-3 py-2">{m.type}</td>
                      <td className="px-3 py-2 text-right font-mono">{m.quantity}</td>
                      <td className="px-3 py-2 text-right font-mono font-semibold">{m.balance_after}</td>
                      <td className="px-3 py-2">{m.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-4 flex items-center justify-between text-xs">
              <div className="flex gap-2">
                <button type="button" disabled={kardexPage <= 1} onClick={() => openKardex(kardexProd, kardexPage - 1)} className="rounded border px-2 py-1 disabled:opacity-40">Anterior</button>
                <span className="py-1 font-mono">{kardexPage} / {kardexTotalPages}</span>
                <button type="button" disabled={kardexPage >= kardexTotalPages} onClick={() => openKardex(kardexProd, kardexPage + 1)} className="rounded border px-2 py-1 disabled:opacity-40">Próxima</button>
              </div>
              <button type="button" onClick={() => setKardexProd(null)} className="rounded-lg border border-slate-200 px-3 py-1.5">Fechar</button>
            </div>
          </div>
        </div>
      )}

      {moveProd && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form onSubmit={submitMove} className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="text-base font-semibold">Movimentação Manual · {moveProd.name}</h3>
            <div className="mt-4 space-y-3">
              <select value={moveForm.type} onChange={(e) => setMoveForm({...moveForm, type: e.target.value})} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800">
                <option value="in">Entrada</option>
                <option value="out">Saída</option>
                <option value="adjustment">Ajuste de Saldo</option>
              </select>
              <input required type="number" step="0.001" placeholder="Quantidade" value={moveForm.quantity} onChange={(e) => setMoveForm({...moveForm, quantity: e.target.value})} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono dark:border-slate-700 dark:bg-slate-800" />
              <input required placeholder="Motivo" value={moveForm.reason} onChange={(e) => setMoveForm({...moveForm, reason: e.target.value})} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800" />
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setMoveProd(null)} className="rounded-lg border px-3 py-1.5 text-xs">Cancelar</button>
              <button type="submit" className="rounded-lg bg-emerald-600 px-4 py-1.5 text-xs text-white">Confirmar</button>
            </div>
          </form>
        </div>
      )}

      {showInventory && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-xl rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="text-base font-semibold">Inventário Físico em Lote</h3>
            <div className="mt-3 max-h-72 space-y-2 overflow-y-auto">
              {products.filter((p) => p.type === 'product').map((p) => (
                <div key={p.id} className="flex items-center justify-between gap-3 border-b border-slate-100 pb-2 text-xs dark:border-slate-800">
                  <span>{p.name} (Atual: <strong className="font-mono">{p.current_stock}</strong>)</span>
                  <input
                    type="number"
                    step="0.01"
                    value={invCounts[p.id] ?? String(p.current_stock)}
                    onChange={(e) => setInvCounts({...invCounts, [p.id]: e.target.value})}
                    className="w-24 rounded border border-slate-200 px-2 py-1 text-right font-mono dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
              ))}
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setShowInventory(false)} className="rounded-lg border px-3 py-1.5 text-xs">Cancelar</button>
              <button
                type="button"
                onClick={async () => {
                  const items = Object.entries(invCounts).map(([pid, val]) => ({product_id: Number(pid), counted_stock: Number(val)}));
                  await apiFetch('/api/products/inventory', {method: 'POST', body: JSON.stringify({items})});
                  setShowInventory(false);
                  await loadAll();
                }}
                className="rounded-lg bg-emerald-600 px-4 py-1.5 text-xs text-white"
              >
                Aplicar Ajustes
              </button>
            </div>
          </div>
        </div>
      )}

      {showLabels && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-xl border border-slate-200 bg-white p-6 text-slate-900">
            <div className="flex items-center justify-between no-print">
              <h3 className="text-base font-semibold">Folha de Etiquetas de Gôndola</h3>
              <div className="flex gap-2">
                <button type="button" onClick={() => window.print()} className="inline-flex items-center gap-1 rounded bg-slate-900 px-3 py-1.5 text-xs text-white"><Printer className="h-3.5 w-3.5" /> Imprimir</button>
                <button type="button" onClick={() => setShowLabels(false)} className="rounded border px-3 py-1.5 text-xs">Fechar</button>
              </div>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
              {products.filter((p) => p.type === 'product').map((p) => (
                <div key={p.id} className="rounded border border-slate-400 p-3">
                  <div className="truncate text-xs font-bold">{p.name}</div>
                  <div className="font-mono text-[10px] text-slate-500">SKU: {p.sku || p.id} · {p.unit}</div>
                  <div className="mt-2 font-mono text-lg font-extrabold">{formatBRL(p.retail_price)}</div>
                  {p.wholesale_price > 0 && p.wholesale_price !== p.retail_price && (
                    <div className="font-mono text-[10px] text-slate-600">Atacado: {formatBRL(p.wholesale_price)}</div>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {showOrderModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await apiFetch('/api/orders', {
                method: 'POST',
                body: JSON.stringify({
                  ...orderForm,
                  contact_id: orderForm.contact_id ? Number(orderForm.contact_id) : null,
                  commission_rate: Number(orderForm.commission_rate || 0),
                  discount: Number(orderForm.discount || 0),
                  items: orderItems.map((i) => ({...i, product_id: i.product_id ? Number(i.product_id) : null})),
                }),
              });
              setShowOrderModal(false);
              await loadAll();
            }}
            className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900"
          >
            <h3 className="text-base font-semibold">Novo Pedido / Orçamento / OS</h3>
            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <select value={orderForm.order_type} onChange={(e) => setOrderForm({...orderForm, order_type: e.target.value})} className="rounded-lg border px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800">
                <option value="ORC">Orçamento (ORC)</option>
                <option value="PV">Pedido Venda (PV)</option>
                <option value="PC">Pedido Compra (PC)</option>
                <option value="OS">Ordem Serviço (OS)</option>
              </select>
              <select value={orderForm.contact_id} onChange={(e) => setOrderForm({...orderForm, contact_id: e.target.value})} className="rounded-lg border px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800">
                <option value="">Cliente/Fornecedor...</option>
                {contacts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
              <input placeholder="Vendedor" value={orderForm.seller_name} onChange={(e) => setOrderForm({...orderForm, seller_name: e.target.value})} className="rounded-lg border px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800" />
              <input type="number" step="0.1" placeholder="Comissão %" value={orderForm.commission_rate} onChange={(e) => setOrderForm({...orderForm, commission_rate: e.target.value})} className="rounded-lg border px-2 py-1.5 text-xs font-mono dark:border-slate-700 dark:bg-slate-800" />
            </div>

            <div className="mt-4 space-y-2">
              {orderItems.map((it, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-2">
                  <select
                    value={it.product_id}
                    onChange={(e) => {
                      const pid = e.target.value;
                      const prod = products.find((p) => p.id === Number(pid));
                      const next = [...orderItems];
                      next[idx].product_id = pid;
                      if (prod) {
                        next[idx].description = prod.name;
                        next[idx].unit_price = orderForm.order_type === 'PC' ? prod.cost_price : prod.retail_price;
                      }
                      setOrderItems(next);
                    }}
                    className="col-span-5 rounded border px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-800"
                  >
                    <option value="">Item avulso</option>
                    {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                  <input value={it.description} onChange={(e) => {const n = [...orderItems]; n[idx].description = e.target.value; setOrderItems(n);}} className="col-span-3 rounded border px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-800" />
                  <input type="number" step="0.01" value={it.quantity} onChange={(e) => {const n = [...orderItems]; n[idx].quantity = Number(e.target.value); setOrderItems(n);}} className="col-span-2 rounded border px-2 py-1 text-xs font-mono dark:border-slate-700 dark:bg-slate-800" />
                  <input type="number" step="0.01" value={it.unit_price} onChange={(e) => {const n = [...orderItems]; n[idx].unit_price = Number(e.target.value); setOrderItems(n);}} className="col-span-2 rounded border px-2 py-1 text-xs font-mono dark:border-slate-700 dark:bg-slate-800" />
                </div>
              ))}
              <button type="button" onClick={() => setOrderItems([...orderItems, {product_id: '', description: 'Item', quantity: 1, unit_price: 0}])} className="text-xs font-medium text-emerald-600">+ Adicionar item</button>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setShowOrderModal(false)} className="rounded-lg border px-3 py-1.5 text-xs">Cancelar</button>
              <button type="submit" className="rounded-lg bg-emerald-600 px-4 py-1.5 text-xs text-white">Salvar</button>
            </div>
          </form>
        </div>
      )}

      {invoiceOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="text-base font-semibold">Faturar {invoiceOrder.order_number}</h3>
            <div className="mt-3 space-y-3">
              <select value={invoiceForm.account_id} onChange={(e) => setInvoiceForm({...invoiceForm, account_id: e.target.value})} className="w-full rounded-lg border px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800">
                <option value="">Conta Financeira...</option>
                {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
              <select value={invoiceForm.category_id} onChange={(e) => setInvoiceForm({...invoiceForm, category_id: e.target.value})} className="w-full rounded-lg border px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800">
                <option value="">Categoria...</option>
                {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
              <input type="number" min={1} max={24} value={invoiceForm.installments} onChange={(e) => setInvoiceForm({...invoiceForm, installments: e.target.value})} placeholder="Parcelas (1-24)" className="w-full rounded-lg border px-3 py-2 text-xs font-mono dark:border-slate-700 dark:bg-slate-800" />
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setInvoiceOrder(null)} className="rounded-lg border px-3 py-1.5 text-xs">Cancelar</button>
              <button
                type="button"
                onClick={async () => {
                  await apiFetch(`/api/orders/${invoiceOrder.id}/invoice`, {
                    method: 'POST',
                    body: JSON.stringify({
                      account_id: invoiceForm.account_id ? Number(invoiceForm.account_id) : null,
                      category_id: invoiceForm.category_id ? Number(invoiceForm.category_id) : null,
                      installments: Number(invoiceForm.installments || 1),
                    }),
                  });
                  setInvoiceOrder(null);
                  await loadAll();
                }}
                className="rounded-lg bg-emerald-600 px-4 py-1.5 text-xs text-white"
              >
                Confirmar Faturamento
              </button>
            </div>
          </div>
        </div>
      )}

      {printOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl bg-white p-8 text-slate-900">
            <div className="flex items-start justify-between border-b border-slate-200 pb-4">
              <div className="flex items-center gap-3">
                {company.logo_path && <img src={company.logo_path} alt="Logo" className="h-12 w-12 object-contain" />}
                <div>
                  <h2 className="text-lg font-bold">{company.trade_name || company.legal_name}</h2>
                  <div className="text-xs text-slate-600">{company.document} · {company.address}</div>
                </div>
              </div>
              <div className="text-right">
                <div className="font-mono text-sm font-bold">{printOrder.order_number}</div>
                <div className="text-xs text-slate-500">Emissão: {formatDateBR(printOrder.issue_date)}</div>
              </div>
            </div>
            <div className="my-4 text-xs">
              <strong>Cliente:</strong> {printOrder.contact_name || 'Consumidor'} {printOrder.contact_document ? `(${printOrder.contact_document})` : ''}
            </div>
            <table className="w-full border-y border-slate-200 text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200">
                  <th className="py-2">Descrição</th>
                  <th className="py-2 text-right">Qtd</th>
                  <th className="py-2 text-right">Unit.</th>
                  <th className="py-2 text-right">Total</th>
                </tr>
              </thead>
              <tbody>
                {printOrder.items.map((it, idx) => (
                  <tr key={idx} className="border-b border-slate-100">
                    <td className="py-1.5">{it.description}</td>
                    <td className="py-1.5 text-right font-mono">{it.quantity}</td>
                    <td className="py-1.5 text-right font-mono">{formatBRL(it.unit_price)}</td>
                    <td className="py-1.5 text-right font-mono">{formatBRL(it.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="mt-4 flex items-center justify-between">
              {printOrder.pixQr && (
                <div className="flex items-center gap-3">
                  <img src={printOrder.pixQr} alt="PIX" className="h-24 w-24 border p-1" />
                  <div className="text-[11px] text-slate-600">Pague via PIX<br />escaneando o QR Code</div>
                </div>
              )}
              <div className="text-right">
                <div className="text-xs text-slate-500">Desconto: {formatBRL(printOrder.discount)}</div>
                <div className="font-mono text-xl font-bold">Total: {formatBRL(printOrder.total)}</div>
              </div>
            </div>
            <div className="mt-6 flex justify-end gap-2 no-print">
              <button type="button" onClick={() => window.print()} className="rounded bg-slate-900 px-4 py-2 text-xs text-white">Imprimir PDF A4</button>
              <button type="button" onClick={() => setPrintOrder(null)} className="rounded border px-4 py-2 text-xs">Fechar</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
