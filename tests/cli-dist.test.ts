import { describe, expect, it } from 'vitest';
import { CORE_PATHS, moduleForPath } from '../src/modules/registry';
import { pageSlugSchema, RESERVED_SLUGS } from '../src/schema';
import { renderInstallPs1, renderInstallSh, resolveCliOrigin, safeCliOrigin } from '../src/services/cli-dist';

describe('Melos 自托管 CLI 分发与一键安装脚本', () => {
  it('将 /install.sh、/install.ps1 与 /cli 纳入核心路径与保留 slug，不受页面模块开关影响', () => {
    expect(CORE_PATHS).toEqual(expect.arrayContaining(['/install.sh', '/install.ps1', '/cli']));
    expect(moduleForPath('/install.sh')).toBeNull();
    expect(moduleForPath('/install.ps1')).toBeNull();
    expect(moduleForPath('/cli/melos.mjs')).toBeNull();
    expect(moduleForPath('/cli/SKILL.md')).toBeNull();

    for (const slug of ['install.sh', 'install.ps1', 'cli']) {
      expect(RESERVED_SLUGS.has(slug)).toBe(true);
      expect(pageSlugSchema.safeParse(slug).success).toBe(false);
    }
  });

  it('严格校验站点源地址，阻断凭据与命令注入字符', () => {
    expect(safeCliOrigin('https://blog.example.com/posts')).toBe('https://blog.example.com');
    expect(safeCliOrigin('http://127.0.0.1:3000/')).toBe('http://127.0.0.1:3000');
    expect(() => safeCliOrigin('https://user:pass@blog.example.com')).toThrow();
    expect(() => safeCliOrigin('javascript:alert(1)')).toThrow();
    expect(() => safeCliOrigin('https://blog.example.com$(id)')).toThrow();

    const req = new Request('https://blog.example.com/install.sh', {
      headers: { host: 'blog.example.com' },
    });
    expect(resolveCliOrigin(req, 'http://localhost:3000', false)).toBe('https://blog.example.com');
  });

  it('生成带 SHA-256 校验与下一步登录提示的 POSIX 与 PowerShell 安装脚本', () => {
    const sha = 'a'.repeat(64);
    const sh = renderInstallSh('https://blog.example.com', '0.1.10', sha);
    expect(sh).toContain('#!/bin/sh');
    expect(sh).toContain('MELOS_SERVER_URL="https://blog.example.com"');
    expect(sh).toContain(`MELOS_SHA256="${sha}"`);
    expect(sh).toContain('/cli/melos.mjs');
    expect(sh).toContain('melos login $MELOS_SERVER_URL');

    const ps1 = renderInstallPs1('https://blog.example.com', '0.1.10', sha);
    expect(ps1).toContain("$ServerUrl = 'https://blog.example.com'");
    expect(ps1).toContain(`$ExpectedHash = '${sha}'`);
    expect(ps1).toContain('Get-FileHash');
    expect(ps1).toContain('melos login $ServerUrl');
  });
});
