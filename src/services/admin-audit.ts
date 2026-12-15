import type { Runtime } from './runtime';
import type { OperationDetails } from '../store/operations';

const mutations = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const safeRoute = /^\/(?:admin|api\/v1)(?:\/[A-Za-z0-9_.\[\]/-]+)?\/?$/u;
const operationsByPath: Record<string, string[]> = {
  '/admin/content': ['bulk-trash', 'bulk-restore', 'bulk-publish', 'bulk-draft', 'create-about', 'trash', 'restore', 'pin', 'unpin', 'delete'],
  '/admin/edit': ['draft', 'publish', 'schedule', 'unpublish', 'delete', 'save'],
  '/admin/settings': ['token', 'smtp', 'smtp-test', 'attachment', 'settings', 'custom-head'],
  '/admin/profile': ['profile', 'password', 'begin', 'enable', 'disable'],
  '/admin/comments': ['reply', 'reply-and-approve', 'single', 'bulk'],
  '/admin/links': ['save-profile', 'save-link', 'scan', 'scan-access', 'approve', 'approve-manual', 'reject', 'restore', 'mark-abnormal', 'expire',
    'check', 'check-access', 'set-status', 'remove', 'backlink'],
  '/admin/categories': ['save', 'move-up', 'move-down', 'delete', 'sync'],
  '/admin/tags': ['rename', 'delete'],
  '/admin/menus': ['save', 'create', 'default', 'delete'],
  '/admin/theme-library': ['inspect', 'install', 'activate', 'rollback', 'remove'],
  '/admin/access-logs': ['retention'],
};

export function auditCandidate(path: string, method: string, fullExport: boolean) {
  if (path === '/admin' || path.startsWith('/admin/')) {
    return mutations.has(method) || (method === 'GET' && (path !== '/admin/logs.txt' || fullExport));
  }
  return path.startsWith('/api/v1/') && mutations.has(method) && !(method === 'PUT' && path === '/api/v1/cli/session');
}

export async function recordAdminAudit(rt: Runtime, input: {
  path: string; pattern: string; method: string; status: number; address: string;
  actor?: string; action?: 'device-authorization' | 'token-create' | 'token-revoke'; operation?: string;
  detail?: OperationDetails['detail'];
}) {
  const { path, pattern, method, status, address, actor, action, detail } = input;
  const login = path === '/admin/login' && method === 'POST';
  const event = login ? status === 303 ? 'login-success' : status === 429 ? 'login-locked' : 'login-failed'
    : path === '/admin/logout' && method === 'POST' ? 'logout'
    : action ?? (path.startsWith('/api/v1/') ? 'api-change'
      : method === 'GET' ? 'admin-access'
      : path === '/admin/comments' ? 'comment-moderation'
      : path.startsWith('/admin/theme') ? 'theme-change'
      : ['/admin/content', '/admin/edit', '/admin/tags', '/admin/import'].includes(path) ? 'content-save'
      : ['/admin/settings', '/admin/extensions', '/admin/categories', '/admin/brand-upload', '/admin/access-logs'].includes(path) ? 'settings-save'
      : 'admin-change');
  const route = safeRoute.test(pattern) && pattern.length <= 160 ? pattern : path.startsWith('/api/v1/') ? '/api/v1/*' : '/admin/*';
  const normalizedMethod = method === 'GET' || method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE' ? method : 'OTHER';
  const source = address && rt.state.isInstalled() ? rt.state.sessionSignature(`admin-audit|${address}`).slice(0, 16) : undefined;
  const identity = actor ?? (event === 'login-success' ? rt.state.username() ?? undefined : undefined);
  const verifiedActor = identity && /^[A-Za-z0-9_.-]{3,32}$/u.test(identity) ? identity : undefined;
  const operation = input.operation && operationsByPath[path]?.includes(input.operation) ? input.operation : undefined;
  await rt.operations.log(event, status >= 500 ? 'error' : status >= 400 || detail ? 'warn' : 'info', status, {
    route, method: normalizedMethod, actor: verifiedActor, source, operation, detail,
  });
}
