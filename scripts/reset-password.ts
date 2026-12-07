// 本地命令：重置管理员密码（需要服务器 shell 权限）。
// 用法：npm run admin:reset-password
// 重置后会轮换会话密钥，所有已登录会话失效。
import { createInterface } from 'node:readline';
import { resolvePaths } from '../src/config';
import { StateStore } from '../src/store/state';
import { checkPasswordStrength, PASSWORD_MIN } from '../src/utils/password';

function prompt(question: string, muted: boolean): Promise<string> {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (muted) {
      const write = (rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput;
      (rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput = (s: string) => {
        if (s.includes(question)) write.call(rl, s);
      };
    }
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write('\n');
      resolve(answer);
    });
  });
}

async function main(): Promise<void> {
  const paths = resolvePaths();
  const state = new StateStore(paths.stateDir);
  await state.load();
  if (!state.isInstalled()) {
    console.error('尚未安装，请先访问 /admin 完成安装向导。');
    process.exit(1);
  }
  const username = state.username() ?? 'admin';
  const password = await prompt('新密码（输入不回显）: ', true);
  const confirm = await prompt('再次输入: ', true);
  if (password !== confirm) {
    console.error('两次输入不一致。');
    process.exit(1);
  }
  const problems = checkPasswordStrength(password, username);
  if (problems.length > 0) {
    console.error(`密码不符合强密码规则（${PASSWORD_MIN} 位起，四类中至少三类，不含用户名，非常见弱密码）：${problems.join('；')}`);
    process.exit(1);
  }
  await state.resetPassword(password, process.argv.includes('--reset-two-factor'));
  console.log('密码已重置，所有已登录会话已失效。');
}

main().catch((err: unknown) => {
  console.error((err as Error).message);
  process.exit(1);
});
