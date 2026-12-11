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

export interface RolePermissionsMatrix {
  profiles: Record<ProfileType, boolean>;
  modules: Record<ModuleKey, {view: boolean; edit: boolean}>;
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

export interface CompanySettings {
  id?: number;
  profile_type: ProfileType;
  legal_name: string;
  trade_name: string;
  document: string;
  ie: string;
  address: string;
  phone: string;
  email: string;
  pix_key: string;
  footer_text: string;
  logo_path: string;
}

export interface Account {
  id: number;
  profile_type: ProfileType;
  name: string;
  type: 'checking' | 'savings' | 'cash' | 'credit_card';
  institution: string;
  initial_balance: number;
  current_balance?: number;
  open_invoice?: number;
  pix_key: string;
  accounting_code: string;
  credit_limit: number;
  closing_day: number | null;
  due_day: number | null;
  is_active: number;
}

export interface Category {
  id: number;
  profile_type: ProfileType;
  code: string;
  name: string;
  type: 'income' | 'expense';
  dre_group: string;
  keywords: string;
  accounting_code: string;
  is_active: number;
}

export interface CostCenter {
  id: number;
  profile_type: ProfileType;
  code: string;
  name: string;
  is_active: number;
}

export interface Contact {
  id: number;
  profile_type: ProfileType;
  type: 'client' | 'supplier' | 'both';
  name: string;
  document: string;
  phone: string;
  email: string;
  pix_key: string;
  default_category_id: number | null;
  credit_limit: number;
  store_credit_balance: number;
  address: string;
  notes: string;
  is_active: number;
  open_receivables?: number;
  overdue_count?: number;
}

export interface TransactionSplit {
  id?: number;
  category_id: number | null;
  cost_center_id: number | null;
  percentage: number;
  amount?: number;
  category_name?: string;
  cost_center_name?: string;
}

export interface Transaction {
  id: number;
  profile_type: ProfileType;
  type: 'income' | 'expense';
  description: string;
  amount: number;
  paid_amount: number;
  interest: number;
  fine: number;
  discount: number;
  competence_date: string;
  due_date: string;
  paid_date: string | null;
  status: 'pending' | 'paid' | 'overdue' | 'partial' | 'cancelled';
  account_id: number | null;
  category_id: number | null;
  cost_center_id: number | null;
  contact_id: number | null;
  document_number: string;
  payment_method: string;
  notes: string;
  installment_number: number;
  installment_total: number;
  reconciled: number;
  account_name?: string;
  category_name?: string;
  cost_center_name?: string;
  contact_name?: string;
  contact_document?: string;
  attachment_count?: number;
  splits?: TransactionSplit[];
}

export interface Product {
  id: number;
  type: 'product' | 'service';
  sku: string;
  name: string;
  ncm: string;
  unit: string;
  cost_price: number;
  retail_price: number;
  wholesale_price: number;
  current_stock: number;
  min_stock: number;
  batch_code: string;
  expiry_date: string | null;
  default_supplier_id: number | null;
  supplier_name?: string;
  is_active: number;
}

export interface BootstrapData {
  user: AuthUser;
  profileType: ProfileType;
  company: CompanySettings;
  accounts: Account[];
  categories: Category[];
  costCenters: CostCenter[];
  accountingLocks: Array<{id: number; month: string; locked_by: string; locked_at: string}>;
  preferences: Record<string, string>;
}
