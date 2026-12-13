import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { friendApplicationCheckSchema, friendApplicationSchema, friendHost, friendLinkEditSchema, friendStatus, friendUrl, validBacklink, type FriendLink } from '../schema/friend-links';
import { atomicWrite, assertNotSymlink } from '../store/fs';
import { etagOf, RepoError, type ContentRepo } from '../store/repo';
import { sha256Hex, WindowLimiter } from '../utils/security';
import { checkFriendLink, type FriendCheckMode } from './friend-link-check';

export const friendActions = ['approve', 'approve-manual', 'reject', 'check', 'check-access', 'set-status', 'restore', 'mark-abnormal', 'expire', 'backlink', 'remove'] as const;
export type FriendAction = (typeof friendActions)[number];
export const friendLabels = { pending: '待审核', approved: '已发布', rejected: '已拒绝', abnormal: '异常', expired: '已失效' };
export const friendId = ({ id, url }: Pick<FriendLink, 'id' | 'url'>) => id ?? sha256Hex(new URL(url).href).slice(0, 24);
export const friendEtag = (link: FriendLink) => etagOf(JSON.stringify(link));

export function defaultFriendProfile(site: { title: string; url: string; description: string }) {
  const baseUrl = site.url.replace(/\/+$/u, '');
  return {
    title: site.title.trim(),
    url: baseUrl,
    avatar: `${baseUrl}/logo`,
    description: site.description.trim(),
  };
}

export function resolveOwnFriendProfile(site: {
  title: string;
  url: string;
  description: string;
  friendLinks: { profile?: { title: string; url: string; avatar: string; description: string } };
}) {
  const saved = site.friendLinks.profile;
  if (!saved) return undefined;
  const defaults = defaultFriendProfile(site);
  return {
    title: saved.title.trim() || defaults.title,
    url: defaults.url,
    avatar: saved.avatar.trim() || defaults.avatar,
    description: saved.description.trim(),
  };
}
type Check = typeof checkFriendLink;
const visitRecord = z.tuple([
  z.string().regex(/^[a-f0-9]{24}$/u),
  z.union([
    z.number().transform((lastAt) => ({ lastAt, count: 0 })),
    z.object({ lastAt: z.number(), count: z.number().int().nonnegative() }),
  ]),
]);

export function friendEditVersion({ checkedAt: _checkedAt, checkedUrl: _checkedUrl, availability: _availability, note: _note, fault: _fault, ...link }: FriendLink) {
  return friendEtag(link);
}

function hasVersion(link: FriendLink, version: string) {
  return friendEditVersion(link) === version || friendEtag(link) === version;
}

export class DuplicateFriendApplication extends RepoError {
  constructor() {
    super('conflict', '这个博客已经申请过或已收录，请勿重复提交。');
  }
}

function applicationHost(site: ReturnType<ContentRepo['site']>, url: string) {
  if (!site.modules.links) throw new RepoError('not_found', '友链模块未启用');
  const host = friendHost(url);
  if ([site.url, site.friendLinks.profile?.url ?? ''].some((address) => friendHost(address) === host)) {
    throw new RepoError('validation_error', '不能申请本站友链');
  }
  return host;
}

function checkReport(link: FriendLink, result: Awaited<ReturnType<Check>>, mode: FriendCheckMode): Partial<FriendLink> {
  const checkedAt = new Date().toISOString();
  if (mode === 'availability') return { availability: {
    checkedAt,
    checkedUrl: result.checkedUrl ?? link.url,
    state: result.ok ? 'reachable' : result.unavailable ? 'unconfirmed' : 'unreachable',
    note: result.ok ? '网站可访问' : result.note,
  } };
  const availabilityOnly = link.group && link.group !== '友情链接' && !link.backlink;
  return {
    checkedAt,
    checkedUrl: result.checkedUrl ?? (result.ok ? result.backlink : undefined) ?? link.backlink ?? link.url,
    note: result.ok ? (availabilityOnly ? '网站可访问' : '已找到本站反链') : result.note,
    fault: result.ok ? undefined : result.fault,
  };
}

interface FriendScanProgress {
  running: boolean;
  total: number;
  completed: number;
  issues: number;
  skipped: number;
  current?: { title: string; url: string };
  error?: string;
}

export class FriendLinks {
  readonly applications = new WindowLimiter(4, 60 * 60_000);
  readonly applicationChecks = new WindowLimiter(8, 60 * 60_000);
  readonly applicationTotal = new WindowLimiter(40, 60 * 60_000);
  private visits = new Map<string, z.output<typeof visitRecord>[1]>();
  private dirty = false;
  private saving?: Promise<void>;
  private checking = new Map<string, ReturnType<Check>>();
  private sweeps = new Map<FriendCheckMode, { progress: FriendScanProgress; finished: Promise<void> }>();

  private readonly visitsPath: string;
  constructor(private readonly repo: ContentRepo, stateDir: string, private readonly check: Check = checkFriendLink) {
    this.visitsPath = path.join(stateDir, 'friend-visits.json');
  }

  async loadVisits() {
    await assertNotSymlink(this.visitsPath);
    const records: unknown = JSON.parse(await readFile(this.visitsPath, 'utf8'));
    if (Array.isArray(records)) {
      this.visits = new Map(records.flatMap((row) => {
        const parsed = visitRecord.safeParse(row);
        return parsed.success ? [parsed.data] : [];
      }));
    }
  }

  recordVisit(referer: string | null, now = Date.now()) {
    if (!referer || !URL.canParse(referer)) return;
    const ref = new URL(referer);
    if (!['http:', 'https:'].includes(ref.protocol)) return;
    const site = this.repo.site();
    const host = friendHost(referer);
    if (host === friendHost(site.url) || host === friendHost(site.friendLinks.profile?.url ?? '')) return;
    const matches = site.links.filter((link) => link.status === 'approved' && friendHost(link.url) === host);
    const link = matches.find((entry) => new URL(entry.url).pathname === ref.pathname) ?? (matches.length === 1 ? matches[0] : undefined);
    if (!link) return;
    const id = friendId(link);
    this.visits.set(id, { lastAt: now, count: this.visitCount(id) + 1 });
    this.dirty = true;
  }

  async flush() {
    if (this.saving) return this.saving;
    if (!this.dirty) return;
    this.dirty = false;
    this.saving = atomicWrite(this.visitsPath, JSON.stringify([...this.visits]), 0o600)
      .catch((error: unknown) => { this.dirty = true; throw error; })
      .finally(() => { this.saving = undefined; });
    return this.saving;
  }

  start() {
    const flush = () => { void this.flush().catch(() => undefined); };
    const scan = () => { void this.scan().catch(() => undefined); };
    setInterval(flush, 2000).unref();
    setTimeout(scan, 120_000).unref();
    setInterval(scan, 6 * 60 * 60_000).unref();
  }

  sorted(links: readonly FriendLink[]) {
    return [...links].sort((a, b) => {
      if (a.placement !== b.placement) return a.placement === 'home' ? -1 : 1;
      return (this.visits.get(friendId(b))?.lastAt ?? 0) - (this.visits.get(friendId(a))?.lastAt ?? 0);
    });
  }

  homePreview(links: readonly FriendLink[], target: number) {
    const friends = this.sorted(links.filter(({ status, group }) =>
      status === 'approved' && (!group || group === '友情链接')));
    return friends.filter(({ placement }, index) => placement === 'home' || index < target);
  }

  visitCount(id: string) {
    return this.visits.get(id)?.count ?? 0;
  }

  async checkApplication(input: unknown) {
    const data = friendApplicationCheckSchema.parse(input);
    const site = this.repo.site();
    applicationHost(site, data.url);
    return this.probe(data, site.friendLinks.profile?.url || site.url);
  }

  async apply(input: unknown) {
    const data = friendApplicationSchema.parse(input);
    const entry: FriendLink = { ...data, id: randomBytes(12).toString('hex'), status: 'pending', submittedAt: new Date().toISOString() };
    const nextSite = await this.repo.updateSite((site) => {
      const host = applicationHost(site, data.url);
      if (site.links.some((link) => friendHost(link.url) === host)) throw new DuplicateFriendApplication();
      if (site.links.length >= 500 || site.links.filter((link) => link.status === 'pending').length >= 50) {
        throw new RepoError('conflict', '当前申请已满，请稍后再试');
      }
      return { links: [entry, ...site.links] };
    });
    const id = friendId(entry);
    const saved = nextSite.links.find((link) => friendId(link) === id)!;
    try {
      return await this.moderate(id, friendEtag(saved), 'approve');
    } catch (error) {
      if (!(error instanceof RepoError) || !['validation_error', 'precondition_failed', 'conflict'].includes(error.code)) throw error;
      return this.repo.site().links.find((link) => friendId(link) === id) ?? saved;
    }
  }

  async save(input: unknown, edit?: { id: string; etag: string }) {
    const value = friendLinkEditSchema.parse(input);
    // An empty or default group is displayed alongside ordinary friends.
    const fields = { ...value, group: value.group === '友情链接' ? undefined : value.group };
    if (fields.placement === 'home' && fields.group) {
      throw new RepoError('validation_error', '首页展示仅适用于友情链接分组');
    }
    return this.repo.updateSite((site) => {
      if (!site.modules.links) throw new RepoError('not_found', '友链模块未启用');
      const existing = edit ? site.links.find((link) => friendId(link) === edit.id) : undefined;
      if (edit && (!existing || !hasVersion(existing, edit.etag))) {
        throw new RepoError('precondition_failed', '友链已更新，请刷新后再保存');
      }
      if (site.links.some((link) => link !== existing && new URL(link.url).href === new URL(fields.url).href)) {
        throw new RepoError('conflict', '已有相同网站地址的记录');
      }
      if (!existing) {
        if (site.links.length >= 500) throw new RepoError('validation_error', '友链数量已达到上限');
        return { links: [{ ...fields, id: randomBytes(12).toString('hex'), status: 'approved' }, ...site.links] };
      }
      const moved = existing.url !== fields.url || existing.backlink !== fields.backlink || existing.placement !== fields.placement;
      const next = {
        ...existing, ...fields, id: friendId(existing),
        ...(moved && { checkedAt: undefined, checkedUrl: undefined, note: undefined, fault: undefined, abnormalSince: existing.status === 'abnormal' ? new Date().toISOString() : undefined }),
        ...(existing.url !== fields.url && { availability: undefined }),
      };
      return { links: site.links.map((link) => link === existing ? next : link) };
    });
  }

  private probe(link: Parameters<Check>[0], own: string, mode: FriendCheckMode = 'backlink') {
    const key = JSON.stringify([link.url, link.backlink, link.placement, link.group, own, mode]);
    const running = this.checking.get(key);
    if (running) return running;
    if (this.checking.size >= 8) throw new RepoError('conflict', '同时检查的友链过多，请稍后重试');
    const check = this.check(link, own, mode).finally(() => { this.checking.delete(key); });
    this.checking.set(key, check);
    return check;
  }

  async moderate(id: string, etag: string, action: FriendAction, value?: string) {
    const site = this.repo.site();
    const current = site.links.find((link) => friendId(link) === id);
    if (!current) throw new RepoError('not_found', '友链不存在');
    if (!hasVersion(current, etag)) throw new RepoError('precondition_failed', '友链已更新，请刷新后重试');
    const allowed: Partial<Record<FriendAction, readonly FriendLink['status'][]>> = {
      approve: ['pending'], 'approve-manual': ['pending'], reject: ['pending'],
      check: ['pending', 'approved', 'abnormal', 'expired'], restore: ['expired', 'abnormal'],
      'mark-abnormal': ['approved'], expire: ['approved', 'abnormal'],
      backlink: ['pending', 'approved', 'abnormal', 'expired'],
    };
    if (allowed[action]?.includes(current.status) === false) throw new RepoError('conflict', '当前状态不能执行此操作');
    let patch: Partial<FriendLink> = {};
    let failed: string | undefined;
    const verifies = action === 'check' || action === 'approve' || action === 'check-access';
    const mode = action === 'check-access' ? 'availability' : 'backlink';
    const own = site.friendLinks.profile?.url || site.url;
    if (action === 'reject') patch = { status: 'rejected' };
    else if (action === 'approve-manual' || action === 'restore') patch = { status: 'approved', abnormalSince: undefined };
    else if (action === 'mark-abnormal') patch = { status: 'abnormal', abnormalSince: new Date().toISOString() };
    else if (action === 'expire') patch = { status: 'expired' };
    else if (action === 'set-status') {
      const status = friendStatus.parse(value);
      patch = {
        status,
        abnormalSince: status === 'abnormal' ? current.abnormalSince ?? new Date().toISOString() : undefined,
      };
    }
    else if (action === 'backlink') {
      const parsed = friendUrl.safeParse(value);
      if (!parsed.success || !validBacklink({ ...current, backlink: parsed.data })) {
        throw new RepoError('validation_error', '请填写同域的互链地址。首页互链须填写对方首页。');
      }
      patch = { backlink: parsed.data, checkedAt: undefined, checkedUrl: undefined, note: undefined, fault: undefined };
    } else if (verifies) {
      const result = await this.probe(current, own, mode);
      patch = checkReport(current, result, mode);
      if (action === 'approve') {
        if (result.ok && (current.backlink || result.backlink)) {
          patch = { ...patch, status: 'approved', backlink: result.backlink ?? current.backlink };
        } else {
          failed = result.ok ? '请先登记对方的互链地址' : result.note;
          patch.note = failed;
        }
      }
    }
    let next = current;
    await this.repo.updateSite((latest) => {
      if (!latest.modules.links) throw new RepoError('not_found', '友链模块未启用');
      const saved = latest.links.find((link) => friendId(link) === id);
      if (!saved || friendEditVersion(saved) !== friendEditVersion(current) || (verifies && (latest.friendLinks.profile?.url || latest.url) !== own)) {
        throw new RepoError('precondition_failed', '友链已更新，请刷新后重试');
      }
      next = { ...saved, ...patch };
      return { links: latest.links.flatMap((link) => link === saved ? action === 'remove' ? [] : [next] : [link]) };
    });
    if (action === 'remove' && this.visits.delete(id)) this.dirty = true;
    if (failed) throw new RepoError('validation_error', failed);
    return next;
  }

  checkProgress(mode: FriendCheckMode = 'backlink') {
    return this.sweeps.get(mode)?.progress;
  }

  scan(mode: FriendCheckMode = 'backlink') {
    const active = this.sweeps.get(mode);
    if (active?.progress.running) return active.finished;
    const progress: FriendScanProgress = { running: true, total: 0, completed: 0, issues: 0, skipped: 0 };
    const finished = Promise.resolve().then(() => this.runScan(mode, progress)).catch((error: unknown) => {
      progress.error = '巡检提前结束，已保存完成的检查结果。';
      throw error;
    }).finally(() => {
      progress.current = undefined;
      progress.running = false;
    });
    this.sweeps.set(mode, { progress, finished });
    return finished;
  }

  private async runScan(mode: FriendCheckMode, progress: FriendScanProgress) {
    const site = this.repo.site();
    if (!site.modules.links) return;
    const own = site.friendLinks.profile?.url || site.url;
    const candidates = site.links.filter((link) => link.status !== 'rejected');
    progress.total = candidates.length;
    for (const link of candidates) {
      if (!this.repo.site().modules.links) throw new RepoError('not_found', '友链模块未启用');
      progress.current = { title: link.title, url: link.url };
      const id = friendId(link);
      const version = friendEditVersion(link);
      const result = await this.probe(link, own, mode);
      const report = checkReport(link, result, mode);
      let saved = false;
      await this.repo.updateSite((latest) => {
        const current = latest.links.find((entry) => friendId(entry) === id);
        if (!current || friendEditVersion(current) !== version || !latest.modules.links || (latest.friendLinks.profile?.url || latest.url) !== own) return {};
        saved = true;
        return { links: latest.links.map((link) => {
          return link === current ? { ...link, ...report } : link;
        }) };
      });
      if (!saved) progress.skipped += 1;
      else if (!result.ok) progress.issues += 1;
      progress.completed += 1;
    }
  }
}
