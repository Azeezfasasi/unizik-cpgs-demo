export const ROLES = [
  'SUPER_ADMIN', 'PROVOST', 'HEAD_RECORDS', 'TASKFORCE_LEAD', 'INDEXER',
  'QA_REVIEWER', 'DEPT_OFFICER', 'HOD', 'FACULTY_PG', 'AUDITOR',
  'RECORDS_OFFICER', 'REQUEST_PORTAL',
] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  SUPER_ADMIN: 'System Administrator',
  PROVOST: 'Provost, CPGS',
  HEAD_RECORDS: 'Head, Records',
  TASKFORCE_LEAD: 'Taskforce Lead',
  INDEXER: 'Indexer',
  QA_REVIEWER: 'QA Reviewer',
  DEPT_OFFICER: 'Department PG Coordinator',
  HOD: 'Head of Department',
  FACULTY_PG: 'Faculty PG Sub-Dean',
  AUDITOR: 'Internal Auditor',
  RECORDS_OFFICER: 'Exams & Records Officer',
  REQUEST_PORTAL: 'Student request site (API only)',
};

export const PERMISSIONS = {
  'user:manage':        ['SUPER_ADMIN'],
  'structure:manage':   ['SUPER_ADMIN'],
  /** Add (never change) departments and programmes found in PG Board lists during import. */
  'structure:extend':   ['SUPER_ADMIN', 'HEAD_RECORDS', 'TASKFORCE_LEAD'],
  'record:read':        ['SUPER_ADMIN', 'PROVOST', 'HEAD_RECORDS', 'TASKFORCE_LEAD', 'AUDITOR', 'DEPT_OFFICER', 'HOD', 'FACULTY_PG', 'RECORDS_OFFICER'],
  'record:read:all':    ['SUPER_ADMIN', 'PROVOST', 'HEAD_RECORDS', 'TASKFORCE_LEAD', 'AUDITOR', 'RECORDS_OFFICER'],
  'record:export':      ['SUPER_ADMIN', 'PROVOST', 'HEAD_RECORDS'],
  'record:lock':        ['HEAD_RECORDS'],
  'legacy:upload':      ['INDEXER', 'TASKFORCE_LEAD'],
  'legacy:qa':          ['QA_REVIEWER', 'HEAD_RECORDS'],
  'batch:assign':       ['SUPER_ADMIN', 'TASKFORCE_LEAD', 'HEAD_RECORDS'],
  'digitization:view':  ['SUPER_ADMIN', 'TASKFORCE_LEAD', 'HEAD_RECORDS', 'INDEXER', 'QA_REVIEWER', 'PROVOST'],
  'submission:create':  ['DEPT_OFFICER'],
  'submission:approve': ['HOD', 'FACULTY_PG', 'HEAD_RECORDS', 'PROVOST'],
  'amendment:request':  ['HEAD_RECORDS'],
  'amendment:approve':  ['PROVOST'],
  'transcript:issue':   ['SUPER_ADMIN', 'HEAD_RECORDS', 'RECORDS_OFFICER'],
  /** Students' document requests and their payments. */
  'request:read':       ['SUPER_ADMIN', 'HEAD_RECORDS', 'RECORDS_OFFICER', 'PROVOST', 'AUDITOR'],
  /** Confirm payment, decline, and mark as sent. */
  'request:process':    ['SUPER_ADMIN', 'HEAD_RECORDS', 'RECORDS_OFFICER'],
  'payment:export':     ['SUPER_ADMIN', 'HEAD_RECORDS', 'RECORDS_OFFICER', 'AUDITOR'],
  /** What each document costs and whether it can be requested. */
  'request:fees':       ['SUPER_ADMIN', 'HEAD_RECORDS'],
  /** Gateway keys and charges: whoever holds this decides where the money goes. */
  'request:gateways':   ['SUPER_ADMIN'],
  /** The public request site's API key, and nothing else: it can never read results. */
  'request:submit':     ['REQUEST_PORTAL'],
  /** Letterhead officers, signatory and reference numbers printed on issued documents. */
  'documents:settings': ['SUPER_ADMIN', 'HEAD_RECORDS'],
  'audit:read':         ['SUPER_ADMIN', 'AUDITOR', 'PROVOST'],
  'files:read':         ['SUPER_ADMIN', 'HEAD_RECORDS', 'PROVOST', 'AUDITOR'],
  'files:manage':       ['SUPER_ADMIN', 'HEAD_RECORDS'],
  'files:delete':       ['SUPER_ADMIN'],
  'apikeys:manage':     ['SUPER_ADMIN'],
} as const satisfies Record<string, readonly Role[]>;

export type Permission = keyof typeof PERMISSIONS;

export const can = (role: Role, p: Permission) =>
  (PERMISSIONS[p] as readonly Role[]).includes(role);

/**
 * Page visibility. SUPER_ADMIN, the highest privilege, can open every page and see every
 * department, but approval-chain actions (submit, approve, QA, lock, amend) still require
 * the named officer role through `can()`, so maker-checker separation is preserved.
 */
export const canSee = (role: Role, p: Permission) => role === 'SUPER_ADMIN' || can(role, p);

/** Roles that only ever see their own department or faculty. */
export const DEPARTMENT_ROLES: readonly Role[] = ['DEPT_OFFICER', 'HOD'];
export const FACULTY_ROLES: readonly Role[] = ['FACULTY_PG'];
