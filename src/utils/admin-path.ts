export const adminEntryPattern = /^\/admin-[a-f0-9]{36}$/u;

export function isAdminPath(pathname: string, base = '/admin'): boolean {
  return pathname === base || pathname.startsWith(base + '/');
}

export function adminHref({ adminBase }: { adminBase?: string }, path = '/admin'): string {
  if (!adminBase || !/^\/admin(?:[/?#]|$)/u.test(path)) return path;
  return adminBase + path.slice('/admin'.length);
}
