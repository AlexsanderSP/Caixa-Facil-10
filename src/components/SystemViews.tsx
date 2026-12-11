import React, {useEffect, useState} from 'react';
import {
  Clock,
  Download,
  FileCheck2,
  History,
  Lock,
  Plus,
  RotateCcw,
  Shield,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';
import {apiDownload, apiFetch, formatDateBR} from '../lib/api';
import type {AuthUser, ModuleKey, RolePermissionsMatrix, UserRole} from '../types';

const MODULE_LABELS: Record<ModuleKey, string> = {
  overview: 'Visão Geral',
  pos: 'Frente de Caixa (PDV)',
  commercial: 'Comercial e Estoque',
  transactions: 'Contas a Pagar/Receber',
  accounts: 'Contas e Cartões',
  transfers: 'Transferências',
  reconciliation: 'Conciliação Bancária',
  analytics: 'Análise de Gastos',
  reports: 'Relatórios e DRE',
  contacts: 'Clientes e Fornecedores',
  categories: 'Plano de Contas',
  cost_centers: 'Centros de Custo',
  users: 'Usuários e Permissões',
  backup: 'Backup e Segurança',
};

const ALL_MODULES = Object.keys(MODULE_LABELS) as ModuleKey[];

function defaultMatrixForRole(role: UserRole): RolePermissionsMatrix {
  const modules = {} as Record<ModuleKey, {view: boolean; edit: boolean}>;
  for (const m of ALL_MODULES) {
    if (role === 'admin') modules[m] = {view: true, edit: true};
    else if (role === 'manager') modules[m] = {view: m !== 'users' && m !== 'backup', edit: m !== 'users' && m !== 'backup'};
    else if (role === 'operator') {
      modules[m] = {
        view: m !== 'users' && m !== 'backup' && m !== 'reports',
        edit: ['pos', 'commercial', 'transactions', 'contacts'].includes(m),
      };
    } else modules[m] = {view: m !== 'users' && m !== 'backup', edit: false};
  }
  return {
    profiles: {business: true, personal: role !== 'operator'},
    modules,
  };
}

interface AuditLogRow {
  id: number;
  user_name: string;
  action: string;
  entity: string;
  entity_id: string | null;
  summary: string;
  profile_type: string | null;
  created_at: string;
}

export const UsersView: React.FC<{currentUser: AuthUser; canEdit: boolean}> = ({currentUser, canEdit}) => {
  const [tab, setTab] = useState<'team' | 'audit'>('team');
  const [users, setUsers] = useState<AuthUser[]>([]);
  const [logs, setLogs] = useState<AuditLogRow[]>([]);
  const [filterAction, setFilterAction] = useState('');
  const [filterUser, setFilterUser] = useState('');
  const [editingId, setEditingId] = useState<number | null>(null);
  const [username, setUsername] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<UserRole>('operator');
  const [isActive, setIsActive] = useState(true);
  const [matrix, setMatrix] = useState<RolePermissionsMatrix>(defaultMatrixForRole('operator'));
  const [showForm, setShowForm] = useState(false);
  const [err, setErr] = useState('');

  const loadUsers = async () => {
    const res = await apiFetch<AuthUser[]>('/api/users');
    setUsers(res);
  };

  const loadLogs = async () => {
    const qs = new URLSearchParams();
    if (filterUser) qs.set('user_name', filterUser);
    if (filterAction) qs.set('action', filterAction);
    const res = await apiFetch<AuditLogRow[]>(`/api/audit-logs?${qs.toString()}`);
    setLogs(res);
  };

  useEffect(() => {
    void loadUsers();
  }, []);

  useEffect(() => {
    if (tab === 'audit') void loadLogs();
  }, [tab, filterUser, filterAction]);

  const openNew = () => {
    setEditingId(null);
    setUsername('');
    setName('');
    setEmail('');
    setPassword('');
    setRole('operator');
    setIsActive(true);
    setMatrix(defaultMatrixForRole('operator'));
    setShowForm(true);
    setErr('');
  };

  const openEdit = (u: AuthUser) => {
    setEditingId(u.id);
    setUsername(u.username);
    setName(u.name);
    setEmail(u.email);
    setPassword('');
    setRole(u.role);
    setIsActive(Boolean(u.is_active));
    setMatrix(u.permissions);
    setShowForm(true);
    setErr('');
  };

  const saveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    try {
      if (editingId) {
        await apiFetch(`/api/users/${editingId}`, {
          method: 'PUT',
          body: JSON.stringify({
            name,
            email,
            role,
            is_active: isActive ? 1 : 0,
            permissions: matrix,
            ...(password ? {password} : {}),
          }),
        });
      } else {
        await apiFetch('/api/users', {
          method: 'POST',
          body: JSON.stringify({
            username,
            name,
            email,
            password,
            role,
            is_active: isActive ? 1 : 0,
            permissions: matrix,
          }),
        });
      }
      setShowForm(false);
      await loadUsers();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Erro ao salvar usuário.');
    }
  };

  const deleteUser = async (id: number) => {
    setErr('');
    try {
      await apiFetch(`/api/users/${id}`, {method: 'DELETE'});
      await loadUsers();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Erro ao excluir usuário.');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3 dark:border-slate-800">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white">Usuários, RBAC e Auditoria</h2>
          <p className="text-xs text-slate-500">
            Controle de equipe, matriz granular por perfil e módulo, e trilha de auditoria.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setTab('team')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium ${
              tab === 'team'
                ? 'bg-emerald-600 text-white'
                : 'border border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
            }`}
          >
            <Users className="h-3.5 w-3.5" />
            Equipe & Permissões
          </button>
          <button
            type="button"
            onClick={() => setTab('audit')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium ${
              tab === 'audit'
                ? 'bg-emerald-600 text-white'
                : 'border border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
            }`}
          >
            <History className="h-3.5 w-3.5" />
            Trilha de Auditoria
          </button>
          {canEdit && tab === 'team' && (
            <button
              type="button"
              onClick={openNew}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 dark:bg-emerald-600"
            >
              <Plus className="h-3.5 w-3.5" />
              Novo Usuário
            </button>
          )}
        </div>
      </div>

      {err && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
          {err}
        </div>
      )}

      {tab === 'team' ? (
        <div className="space-y-5">
          {showForm && (
            <form
              onSubmit={saveUser}
              className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
            >
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                {editingId ? 'Editar Usuário e Matriz RBAC' : 'Cadastrar Novo Usuário'}
              </h3>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                {!editingId && (
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">Usuário (login)</label>
                    <input
                      type="text"
                      required
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                    />
                  </div>
                )}
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">Nome</label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">E-mail</label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                    {editingId ? 'Redefinir senha (opcional)' : 'Senha (mín. 6 caracteres)'}
                  </label>
                  <input
                    type="password"
                    required={!editingId}
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">Cargo Base</label>
                  <select
                    value={role}
                    onChange={(e) => {
                      const nextRole = e.target.value as UserRole;
                      setRole(nextRole);
                      setMatrix(defaultMatrixForRole(nextRole));
                    }}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  >
                    <option value="admin">admin (Administrador)</option>
                    <option value="manager">manager (Gerente)</option>
                    <option value="operator">operator (Operador)</option>
                    <option value="viewer">viewer (Somente Leitura)</option>
                  </select>
                </div>
                <div className="flex items-end pb-1">
                  <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={isActive}
                      onChange={(e) => setIsActive(e.target.checked)}
                    />
                    Usuário ativo
                  </label>
                </div>
              </div>

              {/* Custom RBAC Matrix */}
              <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 text-xs">
                  <span className="font-semibold text-slate-800 dark:text-slate-200">Perfis Permitidos</span>
                  <div className="flex gap-4">
                    <label className="flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={matrix.profiles.business}
                        onChange={(e) =>
                          setMatrix({
                            ...matrix,
                            profiles: {...matrix.profiles, business: e.target.checked},
                          })
                        }
                      />
                      Empresa / MEI
                    </label>
                    <label className="flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={matrix.profiles.personal}
                        onChange={(e) =>
                          setMatrix({
                            ...matrix,
                            profiles: {...matrix.profiles, personal: e.target.checked},
                          })
                        }
                      />
                      Pessoal
                    </label>
                  </div>
                </div>
                <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {ALL_MODULES.map((m) => (
                    <div
                      key={m}
                      className="flex items-center justify-between rounded border border-slate-100 px-2.5 py-1.5 text-xs dark:border-slate-800"
                    >
                      <span className="text-slate-700 dark:text-slate-300">{MODULE_LABELS[m]}</span>
                      <div className="flex items-center gap-2">
                        <label className="flex items-center gap-1 text-[11px] text-slate-500">
                          <input
                            type="checkbox"
                            checked={Boolean(matrix.modules[m]?.view)}
                            onChange={(e) =>
                              setMatrix({
                                ...matrix,
                                modules: {
                                  ...matrix.modules,
                                  [m]: {
                                    view: e.target.checked,
                                    edit: e.target.checked ? Boolean(matrix.modules[m]?.edit) : false,
                                  },
                                },
                              })
                            }
                          />
                          Ver
                        </label>
                        <label className="flex items-center gap-1 text-[11px] text-slate-500">
                          <input
                            type="checkbox"
                            checked={Boolean(matrix.modules[m]?.edit)}
                            onChange={(e) =>
                              setMatrix({
                                ...matrix,
                                modules: {
                                  ...matrix.modules,
                                  [m]: {
                                    view: e.target.checked ? true : Boolean(matrix.modules[m]?.view),
                                    edit: e.target.checked,
                                  },
                                },
                              })
                            }
                          />
                          Editar
                        </label>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowForm(false)}
                  className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 dark:border-slate-700 dark:text-slate-300"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-emerald-700"
                >
                  Salvar Usuário
                </button>
              </div>
            </form>
          )}

          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
                <tr>
                  <th className="px-4 py-2.5">Nome</th>
                  <th className="px-4 py-2.5">Usuário</th>
                  <th className="px-4 py-2.5">Cargo</th>
                  <th className="px-4 py-2.5">Perfis</th>
                  <th className="px-4 py-2.5">Status</th>
                  {canEdit && <th className="px-4 py-2.5 text-right">Ações</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {users.map((u) => (
                  <tr key={u.id}>
                    <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-white">{u.name}</td>
                    <td className="px-4 py-2.5 font-mono text-slate-600 dark:text-slate-300">{u.username}</td>
                    <td className="px-4 py-2.5 font-mono">{u.role}</td>
                    <td className="px-4 py-2.5 text-slate-500">
                      {[u.permissions.profiles.business && 'Empresa', u.permissions.profiles.personal && 'Pessoal']
                        .filter(Boolean)
                        .join(' · ')}
                    </td>
                    <td className="px-4 py-2.5">
                      <span className={u.is_active ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600'}>
                        {u.is_active ? 'Ativo' : 'Inativo'}
                      </span>
                    </td>
                    {canEdit && (
                      <td className="px-4 py-2.5 text-right">
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => openEdit(u)}
                            className="text-xs font-medium text-emerald-700 hover:underline dark:text-emerald-400"
                          >
                            Editar
                          </button>
                          {u.id !== currentUser.id && (
                            <button
                              type="button"
                              onClick={() => deleteUser(u.id)}
                              className="text-slate-400 hover:text-rose-600"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-3 rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
            <input
              type="text"
              value={filterUser}
              onChange={(e) => setFilterUser(e.target.value)}
              placeholder="Filtrar por usuário..."
              className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
            <input
              type="text"
              value={filterAction}
              onChange={(e) => setFilterAction(e.target.value)}
              placeholder="Ação (ex.: create, login, pos_sale)..."
              className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
          </div>

          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
                <tr>
                  <th className="px-4 py-2.5">Data/Hora</th>
                  <th className="px-4 py-2.5">Usuário</th>
                  <th className="px-4 py-2.5">Ação</th>
                  <th className="px-4 py-2.5">Entidade</th>
                  <th className="px-4 py-2.5">Resumo</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {logs.map((l) => (
                  <tr key={l.id}>
                    <td className="px-4 py-2 font-mono text-[11px] text-slate-500">{l.created_at}</td>
                    <td className="px-4 py-2 font-medium text-slate-900 dark:text-white">{l.user_name}</td>
                    <td className="px-4 py-2 font-mono text-emerald-700 dark:text-emerald-400">{l.action}</td>
                    <td className="px-4 py-2 text-slate-500">{l.entity}</td>
                    <td className="px-4 py-2 text-slate-700 dark:text-slate-300">{l.summary}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};

// ---------------- BACKUP AES-256-GCM, SCHEDULER & INSPECT/RESTORE ----------------
interface BackupSettings {
  schedule: 'off' | '6h' | '12h' | 'daily' | 'weekly';
  retention_count: number;
  encrypt_auto: number;
  last_backup_at: string | null;
}

interface BackupFileEntry {
  filename: string;
  sizeBytes: number;
  createdAt: string;
}

interface BackupPreview {
  format: 'zip' | 'encrypted' | 'db';
  users: number;
  accounts: number;
  transactions: number;
  products: number;
  attachmentsCount: number;
}

export const BackupView: React.FC<{canEdit: boolean; onRestored: () => void}> = ({canEdit, onRestored}) => {
  const [settings, setSettings] = useState<BackupSettings>({
    schedule: 'off',
    retention_count: 7,
    encrypt_auto: 0,
    last_backup_at: null,
  });
  const [files, setFiles] = useState<BackupFileEntry[]>([]);
  const [exportPassword, setExportPassword] = useState('');
  const [restoreFile, setRestoreFile] = useState<File | null>(null);
  const [restorePassword, setRestorePassword] = useState('');
  const [preview, setPreview] = useState<BackupPreview | null>(null);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const load = async () => {
    const res = await apiFetch<{settings: BackupSettings; files: BackupFileEntry[]}>('/api/backup/settings');
    if (res.settings) setSettings(res.settings);
    setFiles(res.files || []);
  };

  useEffect(() => {
    void load();
  }, []);

  const exportBackup = async (encrypted: boolean) => {
    setErr('');
    setMsg('');
    if (encrypted && exportPassword.length < 4) {
      setErr('Informe uma senha com ao menos 4 caracteres para gerar o backup criptografado.');
      return;
    }
    const stamp = new Date().toISOString().slice(0, 10);
    const filename = encrypted ? `caixafacil_${stamp}.enc.cfbackup` : `caixafacil_${stamp}.zip`;
    await apiDownload('/api/backup/export', filename, {
      method: 'POST',
      body: JSON.stringify(encrypted ? {password: exportPassword} : {}),
    });
    setMsg(`Backup ${filename} gerado e baixado com segurança (sessões ativas removidas).`);
  };

  const saveSchedule = async () => {
    setErr('');
    setMsg('');
    await apiFetch('/api/backup/settings', {
      method: 'PUT',
      body: JSON.stringify(settings),
    });
    setMsg('Configurações de backup agendado salvas.');
    await load();
  };

  const runSnapshotNow = async () => {
    setErr('');
    setMsg('');
    const res = await apiFetch<{ok: boolean; filename: string}>('/api/backup/run-now', {
      method: 'POST',
      body: JSON.stringify({password: exportPassword || undefined}),
    });
    setMsg(`Snapshot local gerado: ${res.filename}`);
    await load();
  };

  const inspectSelectedFile = async () => {
    if (!restoreFile) return;
    setErr('');
    setMsg('');
    setPreview(null);
    const fd = new FormData();
    fd.append('file', restoreFile);
    if (restorePassword) fd.append('password', restorePassword);
    try {
      const res = await apiFetch<BackupPreview>('/api/backup/inspect', {
        method: 'POST',
        body: fd,
      });
      setPreview(res);
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Não foi possível inspecionar este arquivo.');
    }
  };

  const confirmRestore = async () => {
    if (!restoreFile) return;
    setErr('');
    setMsg('');
    const fd = new FormData();
    fd.append('file', restoreFile);
    if (restorePassword) fd.append('password', restorePassword);
    try {
      await apiFetch('/api/backup/restore', {method: 'POST', body: fd});
      setMsg('Backup restaurado! Faça login novamente para renovar a sessão.');
      setTimeout(() => onRestored(), 1200);
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Falha na restauração.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="border-b border-slate-200 pb-3 dark:border-slate-800">
        <h2 className="text-lg font-semibold text-slate-900 dark:text-white">Backup AES-256 e Segurança</h2>
        <p className="text-xs text-slate-500">
          Backup consistente do SQLite + anexos, criptografia AES-256-GCM e agendamento local com retenção.
        </p>
      </div>

      {err && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
          {err}
        </div>
      )}
      {msg && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300">
          {msg}
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Manual Export */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
            <Shield className="h-4 w-4 text-emerald-600" />
            Exportar Backup Completo
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Inclui banco SQLite consistente e cofres de anexos/logos. Tokens de sessão nunca são exportados.
          </p>

          <div className="mt-4 space-y-3">
            <button
              type="button"
              onClick={() => exportBackup(false)}
              className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-200 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Download className="h-4 w-4" />
              Baixar Backup Padrão (.zip)
            </button>

            <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Senha de criptografia AES-256-GCM (.enc.cfbackup)
              </label>
              <div className="mt-2 flex gap-2">
                <input
                  type="password"
                  value={exportPassword}
                  onChange={(e) => setExportPassword(e.target.value)}
                  placeholder="Digite uma senha forte..."
                  className="flex-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
                <button
                  type="button"
                  onClick={() => exportBackup(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700"
                >
                  <Lock className="h-3.5 w-3.5" />
                  Exportar Criptografado
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Scheduled Backup */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
            <Clock className="h-4 w-4 text-emerald-600" />
            Backup Automático Agendado
          </div>
          <div className="mt-3 grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">Frequência</label>
              <select
                disabled={!canEdit}
                value={settings.schedule}
                onChange={(e) => setSettings({...settings, schedule: e.target.value as BackupSettings['schedule']})}
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              >
                <option value="off">Desativado</option>
                <option value="6h">A cada 6 horas</option>
                <option value="12h">A cada 12 horas</option>
                <option value="daily">Diário</option>
                <option value="weekly">Semanal</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">Reter últimos arquivos</label>
              <input
                type="number"
                min={1}
                max={100}
                disabled={!canEdit}
                value={settings.retention_count}
                onChange={(e) => setSettings({...settings, retention_count: Number(e.target.value)})}
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
            <span>Último backup: {settings.last_backup_at ? formatDateBR(settings.last_backup_at) : 'Nunca'}</span>
            {canEdit && (
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={saveSchedule}
                  className="rounded-lg border border-slate-200 px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
                >
                  Salvar Regra
                </button>
                <button
                  type="button"
                  onClick={runSnapshotNow}
                  className="rounded-lg bg-slate-900 px-3 py-1.5 font-medium text-white hover:bg-slate-800 dark:bg-emerald-600"
                >
                  Executar Snapshot Agora
                </button>
              </div>
            )}
          </div>

          {files.length > 0 && (
            <div className="mt-4 max-h-36 space-y-1.5 overflow-y-auto border-t border-slate-100 pt-3 dark:border-slate-800">
              {files.map((f) => (
                <div key={f.filename} className="flex items-center justify-between text-xs">
                  <span className="truncate font-mono text-slate-700 dark:text-slate-300">{f.filename}</span>
                  <button
                    type="button"
                    onClick={() => apiDownload(`/api/backup/files/${encodeURIComponent(f.filename)}`, f.filename)}
                    className="shrink-0 font-medium text-emerald-700 hover:underline dark:text-emerald-400"
                  >
                    Baixar ({Math.round(f.sizeBytes / 1024)} KB)
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Inspect & Restore */}
      {canEdit && (
        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
            <RotateCcw className="h-4 w-4 text-amber-600" />
            Inspecionar e Restaurar Backup (.zip, .enc.cfbackup ou .db)
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <input
              type="file"
              accept=".zip,.enc.cfbackup,.cfbackup,.db,.sqlite"
              onChange={(e) => {
                setRestoreFile(e.target.files?.[0] || null);
                setPreview(null);
              }}
              className="text-xs text-slate-600 dark:text-slate-300"
            />
            <input
              type="password"
              value={restorePassword}
              onChange={(e) => setRestorePassword(e.target.value)}
              placeholder="Senha (se for .enc.cfbackup)"
              className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
            <button
              type="button"
              disabled={!restoreFile}
              onClick={inspectSelectedFile}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200"
            >
              <Upload className="h-3.5 w-3.5" />
              Inspecionar Conteúdo
            </button>
          </div>

          {preview && (
            <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50/50 p-4 dark:border-emerald-900 dark:bg-emerald-950/20">
              <div className="flex items-center gap-2 text-xs font-semibold text-emerald-800 dark:text-emerald-300">
                <FileCheck2 className="h-4 w-4" />
                Pré-visualização válida ({preview.format})
              </div>
              <div className="mt-2 grid grid-cols-2 gap-3 font-mono text-xs sm:grid-cols-5">
                <div>Usuários: {preview.users}</div>
                <div>Contas: {preview.accounts}</div>
                <div>Lançamentos: {preview.transactions}</div>
                <div>Produtos: {preview.products}</div>
                <div>Anexos: {preview.attachmentsCount}</div>
              </div>
              <button
                type="button"
                onClick={confirmRestore}
                className="mt-3 rounded-lg bg-rose-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-rose-700"
              >
                Confirmar Restauração Completa
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
