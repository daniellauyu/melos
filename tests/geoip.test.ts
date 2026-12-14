import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { formatGeoLabel, lookupGeo, lookupGeoInBuffer } from '../src/utils/geoip';
import { resolveCommentRegion } from '../src/utils/comment-env';
import { isRegionBlocked, resolveInitialCommentStatus } from '../src/utils/comment-regions';

describe('离线 ip2region_v4.xdb 内存 IP 归属地查询', () => {
  it('准确解析已知中国与海外公网 IPv4 并格式化展示文案', () => {
    const shanghai = lookupGeo('116.228.12.34');
    expect(shanghai).toMatchObject({ cc: 'CN', prov: '上海市', city: '上海市', country: '中国' });
    expect(formatGeoLabel(shanghai)).toBe('上海 · 电信');

    const hangzhou = lookupGeo('223.5.5.5');
    expect(hangzhou).toMatchObject({ cc: 'CN', prov: '浙江省', city: '杭州市', country: '中国' });
    expect(formatGeoLabel(hangzhou)).toBe('杭州 · 阿里');

    const google = lookupGeo('8.8.8.8');
    expect(google).not.toBeNull();
    expect(google?.cc).not.toBe('CN');
    expect(google?.cc).toBe('US');
    expect(formatGeoLabel(google)).toBe('United States');
  });

  it('正确识别私网、环回、链路本地与 IPv4-mapped IPv6', () => {
    for (const lanIp of ['10.8.0.3', '172.16.0.1', '192.168.1.10', '127.0.0.1', '169.254.1.2', '::1', 'fc00::1', 'fd12::1', 'fe80::1']) {
      const geo = lookupGeo(lanIp);
      expect(geo, lanIp).toEqual({ cc: 'LAN' });
      expect(formatGeoLabel(geo)).toBe('内网');
    }

    const mapped = lookupGeo('  ::ffff:116.228.12.34  ');
    expect(mapped).toMatchObject({ cc: 'CN', city: '上海市' });
    expect(formatGeoLabel(mapped)).toBe('上海 · 电信');
  });

  it('对非法输入和纯 IPv6 安全返回 null', () => {
    for (const invalid of ['', '   ', 'not-an-ip', '2001:db8::1', '999.1.1.1', '01.2.3.4', '1.2.3']) {
      expect(lookupGeo(invalid), invalid).toBeNull();
    }
    expect(formatGeoLabel(null)).toBe('');
  });

  it('对截断或损坏的 xdb buffer 安全返回 null 不抛越界异常', () => {
    expect(lookupGeoInBuffer(null, '116.228.12.34')).toBeNull();
    expect(lookupGeoInBuffer(new Uint8Array(0), '116.228.12.34')).toBeNull();
    expect(lookupGeoInBuffer(new Uint8Array(1024), '116.228.12.34')).toBeNull();

    // 构造一个长度足够但向量索引指针越界的损坏 buffer
    const corrupted = new Uint8Array(256 + 256 * 256 * 8 + 32);
    const view = new DataView(corrupted.buffer);
    const vOffset = 256 + (116 * 256 + 228) * 8;
    view.setUint32(vOffset, 0xfffffff0, true);
    view.setUint32(vOffset + 4, 0xffffffff, true);
    expect(lookupGeoInBuffer(corrupted, '116.228.12.34')).toBeNull();
  });

  it('无 CDN 地理头时，评论地区屏蔽与先审后发可通过离线 IP 库精准生效', () => {
    const plainReq = new Request('https://blog.example/comments/submit');

    const shRegion = resolveCommentRegion(plainReq, '116.228.12.34', true);
    const hzRegion = resolveCommentRegion(plainReq, '223.5.5.5', true);
    const usRegion = resolveCommentRegion(plainReq, '8.8.8.8', true);
    const hkRegion = resolveCommentRegion(plainReq, '203.198.7.66', true);

    expect(shRegion.countryCode).toBe('CN');
    expect(hkRegion.countryCode).toBe('HK');
    expect(usRegion.countryCode).toBe('US');

    const blockRules = [
      { country: 'CN', city: '上海' },
      { country: 'US', city: '' },
      { country: 'HK', city: '' },
    ];
    expect(isRegionBlocked(shRegion, blockRules)).toBe(true);
    expect(isRegionBlocked(hzRegion, blockRules)).toBe(false);
    expect(isRegionBlocked(usRegion, blockRules)).toBe(true);
    expect(isRegionBlocked(hkRegion, blockRules)).toBe(true);

    expect(resolveInitialCommentStatus(false, false, hzRegion, [{ country: 'CN', city: '杭州' }])).toBe('pending');
    expect(resolveInitialCommentStatus(false, false, shRegion, [{ country: 'CN', city: '杭州' }])).toBe('approved');
  });

  it('update-geoip.sh 通过 POSIX sh 语法校验', () => {
    const script = resolve(import.meta.dirname, '../scripts/update-geoip.sh');
    const res = spawnSync('sh', ['-n', script], { encoding: 'utf8' });
    expect(res.status, res.stderr).toBe(0);
  });
});
