import { describe, expect, it } from 'vitest';
import { checkPasswordStrength, generateStrongPassword, hashPassword, verifyPassword } from '../src/utils/password';

describe('强密码规则', () => {
  it('接受满足规则的密码', () => {
    expect(checkPasswordStrength('Tangerine-82-river', 'admin')).toEqual([]);
  });
  it('拒绝少于 12 位', () => {
    expect(checkPasswordStrength('Ab1!short', 'admin').join()).toMatch(/长度/);
  });
  it('拒绝类别不足三类', () => {
    expect(checkPasswordStrength('abcdefghijklmnop', 'admin').join()).toMatch(/至少三类/);
  });
  it('拒绝包含用户名（不区分大小写）', () => {
    expect(checkPasswordStrength('MyDanielLau-2026!', 'daniellau').join()).toMatch(/用户名/);
  });
  it('拒绝常见弱密码（去掉末尾数字符号后命中）', () => {
    expect(checkPasswordStrength('Password1234!', 'admin').join()).toMatch(/弱密码/);
    expect(checkPasswordStrength('Qwerty!!!!!!1', 'admin').join()).toMatch(/弱密码/);
    expect(checkPasswordStrength('Melos-2026!!', 'admin').join()).toMatch(/弱密码/);
  });
  it('拒绝连续三个相同字符', () => {
    expect(checkPasswordStrength('Tangerinnn-82!', 'admin').join()).toMatch(/连续/);
  });
  it('生成的强密码必然通过规则', () => {
    for (let i = 0; i < 20; i++) {
      expect(checkPasswordStrength(generateStrongPassword('admin'), 'admin')).toEqual([]);
    }
  });
});

describe('密码哈希', () => {
  it('scrypt 哈希可校验且不保存明文', () => {
    const h = hashPassword('Tangerine-82-river');
    expect(h.startsWith('scrypt$')).toBe(true);
    expect(h).not.toContain('Tangerine');
    expect(verifyPassword('Tangerine-82-river', h)).toBe(true);
    expect(verifyPassword('wrong-Password-1', h)).toBe(false);
  });
});
