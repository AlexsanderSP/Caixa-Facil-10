import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {
  ArrowLeftRight,
  BarChart3,
  BookOpen,
  Building2,
  CreditCard,
  FileSpreadsheet,
  FolderTree,
  HelpCircle,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Package,
  Receipt,
  Scale,
  Shield,
  Store,
  Sun,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import {AnalyticsView, ReportsView} from './components/AnalyticsAndReportsView';
import {AuthScreen, ChangePasswordModal} from './components/AuthViews';
import {CommercialView} from './components/CommercialView';
import {ErrorBoundary} from './components/ErrorBoundary';
import {HelpDrawer} from './components/HelpDrawer';
import {OverviewView} from './components/OverviewView';
import {PosView} from './components/PosView';
import {ReconciliationView} from './components/ReconciliationView';
import {
  AccountsView,
  CategoriesView,
  ContactsView,
  CostCentersView,
  TransfersView,
} from './components/StructureViews';
import {BackupView, UsersView} from './components/SystemViews';
import {TransactionsView} from './components/TransactionsView';
import {apiFetch, setActiveProfileHeader, setAuthToken} from './lib/api';
import {OfflineIndicator, PWAInstallButton} from './lib/usePWAInstall';
import type {AuthUser, BootstrapData, ModuleKey, ProfileType} from './types';

interface NavSection {
  title: string;
  items: Array<{
    id: ModuleKey;
    label: string;
    icon: React.ComponentType<{className?: string}>;
    businessOnly?: boolean;
  }>;
}

const NAV_SECTIONS: NavSection[] = [
  {
    title: 'Principal',
    items: [{id: 'overview', label: 'Visão Geral', icon: LayoutDashboard}],
  },
  {
    title: 'Operação Comercial',
    items: [
      {id: 'pos', label: 'Frente de Caixa (PDV)', icon: Store, businessOnly: true},
      {id: 'commercial', label: 'Comercial e Estoque', icon: Package, businessOnly: true},
    ],
  },
  {
    title: 'Financeiro',
    items: [
      {id: 'transactions', label: 'Contas a Pagar/Receber', icon: Receipt},
      {id: 'accounts', label: 'Contas e Cartões', icon: CreditCard},
      {id: 'transfers', label: 'Transferências', icon: ArrowLeftRight},
      {id: 'reconciliation', label: 'Conciliação Bancária', icon: Scale},
    ],
  },
  {
    title: 'Planejamento e Fechamento',
    items: [
      {id: 'analytics', label: 'Análise de Gastos', icon: BarChart3},
      {id: 'reports', label: 'Relatórios e DRE', icon: FileSpreadsheet},
    ],
  },
  {
    title: 'Cadastros',
    items: [
      {id: 'contacts', label: 'Clientes e Fornecedores', icon: Users},
      {id: 'categories', label: 'Plano de Contas', icon: FolderTree},
      {id: 'cost_centers', label: 'Centros de Custo', icon: Building2},
    ],
  },
  {
    title: 'Sistema',
    items: [
      {id: 'users', label: 'Usuários e Permissões', icon: UserCheck},
      {id: 'backup', label: 'Backup e Segurança', icon: Shield},
    ],
  },
];

function CaixaFacilShell() {
  const [needsInitialSetup, setNeedsInitialSetup] = useState<boolean | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [profileType, setProfileType] = useState<ProfileType>('business');
  const [bootstrap, setBootstrap] = useState<BootstrapData | null>(null);
  const [activeModule, setActiveModule] = useState<ModuleKey>('overview');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [passwordModalOpen, setPasswordModalOpen] = useState(false);
  const [darkMode, setDarkMode] = useState(false);

  // Check initial setup state
  const checkAuthStatus = useCallback(async () => {
    const res = await apiFetch<{needsInitialSetup: boolean}>('/api/auth/status');
    setNeedsInitialSetup(res.needsInitialSetup);
  }, []);

  useEffect(() => {
    void checkAuthStatus();
  }, [checkAuthStatus]);

  // Global F1 key listener for HelpDrawer
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F1') {
        e.preventDefault();
        setHelpOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
  }, [darkMode]);

  const loadBootstrap = useCallback(async (profile: ProfileType) => {
    setActiveProfileHeader(profile);
    const data = await apiFetch<BootstrapData>('/api/bootstrap');
    setBootstrap(data);
    setUser(data.user);
  }, []);

  useEffect(() => {
    if (user) {
      void loadBootstrap(profileType);
    }
  }, [user?.id, profileType, loadBootstrap]);

  const handleAuthenticated = (authUser: AuthUser) => {
    setUser(authUser);
    setNeedsInitialSetup(false);
    const defaultProfile: ProfileType = authUser.permissions.profiles.business ? 'business' : 'personal';
    setProfileType(defaultProfile);
    setActiveProfileHeader(defaultProfile);
  };

  const handleLogout = async () => {
    try {
      await apiFetch('/api/auth/logout', {method: 'POST'});
    } catch {
      // ignore logout network errors
    }
    setAuthToken(null);
    setUser(null);
    setBootstrap(null);
    void checkAuthStatus();
  };

  const handleProfileSwitch = (next: ProfileType) => {
    if (!user?.permissions.profiles[next]) return;
    setProfileType(next);
    if (next === 'personal' && (activeModule === 'pos' || activeModule === 'commercial')) {
      setActiveModule('overview');
    }
  };

  const visibleSections = useMemo(() => {
    if (!user) return [];
    return NAV_SECTIONS.map((sec) => ({
      ...sec,
      items: sec.items.filter((item) => {
        if (item.businessOnly && profileType !== 'business') return false;
        return Boolean(user.permissions.modules[item.id]?.view);
      }),
    })).filter((sec) => sec.items.length > 0);
  }, [user, profileType]);

  const canEditCurrent = Boolean(user?.permissions.modules[activeModule]?.edit);

  if (needsInitialSetup === null) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-500 dark:bg-slate-950">
        Iniciando CaixaFácil...
      </div>
    );
  }

  if (!user || !bootstrap) {
    if (!user) {
      return <AuthScreen needsInitialSetup={needsInitialSetup} onAuthenticated={handleAuthenticated} />;
    }
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-500 dark:bg-slate-950">
        Carregando ambiente...
      </div>
    );
  }

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Mobile Sidebar Backdrop */}
      {sidebarOpen && (
        <div
          onClick={() => setSidebarOpen(false)}
          className="fixed inset-0 z-30 bg-black/40 lg:hidden"
        />
      )}

      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-64 flex-col border-r border-slate-200 bg-white transition-transform no-print dark:border-slate-800 dark:bg-slate-900 lg:static lg:translate-x-0 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex h-14 items-center justify-between border-b border-slate-200 px-4 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            {bootstrap.company?.logo_path ? (
              <img
                src={bootstrap.company.logo_path}
                alt="Logo"
                className="h-7 w-7 rounded object-contain"
              />
            ) : (
              <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-600 text-xs font-bold text-white">
                CF
              </div>
            )}
            <div className="leading-tight">
              <div className="text-sm font-bold tracking-tight text-slate-900 dark:text-white">CaixaFácil</div>
              <div className="max-w-[140px] truncate text-[11px] text-slate-500">
                {bootstrap.company?.trade_name || (profileType === 'business' ? 'Empresa / MEI' : 'Pessoal')}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="rounded p-1 text-slate-400 hover:text-slate-700 lg:hidden"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
          {visibleSections.map((sec) => (
            <div key={sec.title}>
              <div className="px-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                {sec.title}
              </div>
              <div className="mt-1.5 space-y-0.5">
                {sec.items.map((item) => {
                  const Icon = item.icon;
                  const active = activeModule === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setActiveModule(item.id);
                        setSidebarOpen(false);
                      }}
                      className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium transition-colors ${
                        active
                          ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                          : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white'
                      }`}
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        <div className="border-t border-slate-200 p-3 dark:border-slate-800">
          <button
            type="button"
            onClick={() => setHelpOpen(true)}
            className="flex w-full items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <BookOpen className="h-4 w-4 text-emerald-600" />
            Ajuda & Atalhos (F1)
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Bar */}
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 no-print dark:border-slate-800 dark:bg-slate-900 sm:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 lg:hidden dark:hover:bg-slate-800"
            >
              <Menu className="h-5 w-5" />
            </button>

            {/* Profile Switcher */}
            <div className="flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-800">
              {user.permissions.profiles.business && (
                <button
                  type="button"
                  onClick={() => handleProfileSwitch('business')}
                  className={`rounded-md px-3 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                    profileType === 'business'
                      ? 'bg-emerald-600 text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
                  }`}
                >
                  Empresa / MEI
                </button>
              )}
              {user.permissions.profiles.personal && (
                <button
                  type="button"
                  onClick={() => handleProfileSwitch('personal')}
                  className={`rounded-md px-3 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                    profileType === 'personal'
                      ? 'bg-emerald-600 text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
                  }`}
                >
                  Pessoal
                </button>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <PWAInstallButton />

            <button
              type="button"
              onClick={() => setHelpOpen(true)}
              title="Ajuda contextual (F1)"
              className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800"
            >
              <HelpCircle className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => setDarkMode((d) => !d)}
              title={darkMode ? 'Tema claro' : 'Tema escuro'}
              className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800"
            >
              {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>

            <div className="hidden items-center gap-2 border-l border-slate-200 pl-3 text-xs sm:flex dark:border-slate-700">
              <span className="font-medium text-slate-800 dark:text-slate-200">{user.name}</span>
              <span className="font-mono text-[11px] text-slate-400">({user.role})</span>
            </div>

            <button
              type="button"
              onClick={() => setPasswordModalOpen(true)}
              title="Alterar própria senha"
              className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800"
            >
              <KeyRound className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={handleLogout}
              title="Sair"
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Sair</span>
            </button>
          </div>
        </header>

        {/* Active Module Viewport */}
        <main className="mx-auto w-full max-w-7xl flex-1 p-4 sm:p-6">
          {activeModule === 'overview' && (
            <OverviewView
              profileType={profileType}
              bootstrap={bootstrap}
              onNavigate={setActiveModule}
              onRefreshBootstrap={() => void loadBootstrap(profileType)}
            />
          )}
          {activeModule === 'pos' && profileType === 'business' && (
            <PosView
              user={user}
              accounts={bootstrap.accounts}
              company={bootstrap.company}
              onRefreshBootstrap={() => void loadBootstrap(profileType)}
            />
          )}
          {activeModule === 'commercial' && profileType === 'business' && (
            <CommercialView
              company={bootstrap.company}
              accounts={bootstrap.accounts}
              categories={bootstrap.categories}
              onRefreshBootstrap={() => void loadBootstrap(profileType)}
            />
          )}
          {activeModule === 'transactions' && (
            <TransactionsView
              profileType={profileType}
              accounts={bootstrap.accounts}
              categories={bootstrap.categories}
              costCenters={bootstrap.costCenters}
              company={bootstrap.company}
              onRefresh={() => void loadBootstrap(profileType)}
            />
          )}
          {activeModule === 'accounts' && (
            <AccountsView onRefresh={() => void loadBootstrap(profileType)} />
          )}
          {activeModule === 'transfers' && (
            <TransfersView
              accounts={bootstrap.accounts}
              onRefresh={() => void loadBootstrap(profileType)}
            />
          )}
          {activeModule === 'reconciliation' && (
            <ReconciliationView
              accounts={bootstrap.accounts}
              categories={bootstrap.categories}
              costCenters={bootstrap.costCenters}
              onRefresh={() => void loadBootstrap(profileType)}
            />
          )}
          {activeModule === 'analytics' && (
            <AnalyticsView
              profileType={profileType}
              bootstrap={bootstrap}
              canEdit={canEditCurrent}
            />
          )}
          {activeModule === 'reports' && (
            <ReportsView
              profileType={profileType}
              bootstrap={bootstrap}
              canEdit={canEditCurrent}
              onRefreshBootstrap={() => void loadBootstrap(profileType)}
            />
          )}
          {activeModule === 'contacts' && <ContactsView categories={bootstrap.categories} />}
          {activeModule === 'categories' && (
            <CategoriesView onRefresh={() => void loadBootstrap(profileType)} />
          )}
          {activeModule === 'cost_centers' && (
            <CostCentersView onRefresh={() => void loadBootstrap(profileType)} />
          )}
          {activeModule === 'users' && <UsersView currentUser={user} canEdit={canEditCurrent} />}
          {activeModule === 'backup' && (
            <BackupView canEdit={canEditCurrent} onRestored={() => void handleLogout()} />
          )}
        </main>
      </div>

      <HelpDrawer open={helpOpen} onClose={() => setHelpOpen(false)} activeModule={activeModule} />
      <ChangePasswordModal open={passwordModalOpen} onClose={() => setPasswordModalOpen(false)} />
      <OfflineIndicator />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <CaixaFacilShell />
    </ErrorBoundary>
  );
}
