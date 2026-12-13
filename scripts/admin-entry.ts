import { resolvePaths } from '../src/config';
import { StateStore } from '../src/store/state';

const state = new StateStore(resolvePaths().stateDir);
await state.load();
const entry = state.adminBase();
if (!entry) {
  console.error('请先完成 Melos 安装。');
  process.exitCode = 1;
} else {
  console.log(entry);
}
