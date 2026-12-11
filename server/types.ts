export type ProfileType = 'business' | 'personal';

export type UserRole = 'admin' | 'manager' | 'operator' | 'viewer';

export type ModuleKey =
  | 'overview'
  | 'pos'
  | 'commercial'
  | 'transactions'
  | 'accounts'
  | 'transfers'
  | 'reconciliation'
  | 'analytics'
  | 'reports'
  | 'contacts'
  | 'categories'
  | 'cost_centers'
  | 'users'
  | 'backup';

export interface ModulePermission {
  view: boolean;
  edit: boolean;
}

export interface RolePermissionsMatrix {
  profiles: Record<ProfileType, boolean>;
  modules: Record<ModuleKey, ModulePermission>;
}

export interface AuthUser {
  id: number;
  username: string;
  name: string;
  email: string;
  role: UserRole;
  permissions: RolePermissionsMatrix;
  is_active: number;
}

export const ALL_MODULES: ModuleKey[] = [
  'overview',
  'pos',
  'commercial',
  'transactions',
  'accounts',
  'transfers',
  'reconciliation',
  'analytics',
  'reports',
  'contacts',
  'categories',
  'cost_centers',
  'users',
  'backup',
];

export function getDefaultPermissions(role: UserRole): RolePermissionsMatrix {
  const fullModules = {} as Record<ModuleKey, ModulePermission>;
  for (const mod of ALL_MODULES) {
    if (role === 'admin') {
      fullModules[mod] = {view: true, edit: true};
    } else if (role === 'manager') {
      fullModules[mod] = {
        view: mod !== 'users' && mod !== 'backup',
        edit: mod !== 'users' && mod !== 'backup',
      };
    } else if (role === 'operator') {
      const canView = mod !== 'users' && mod !== 'backup' && mod !== 'reports';
      const canEdit =
        mod === 'pos' ||
        mod === 'commercial' ||
        mod === 'transactions' ||
        mod === 'contacts';
      fullModules[mod] = {view: canView, edit: canEdit};
    } else {
      const canView = mod !== 'users' && mod !== 'backup';
      fullModules[mod] = {view: canView, edit: false};
    }
  }

  return {
    profiles: {
      business: true,
      personal: role === 'admin' || role === 'manager' || role === 'viewer',
    },
    modules: fullModules,
  };
}
