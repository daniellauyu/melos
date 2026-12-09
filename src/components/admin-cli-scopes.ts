import { cliScopeLabels, type CliScope } from '../schema/cli';

export const scopeMeta: Record<CliScope, { code: string; label: string; hint: string; cls: string }> = {
  read: {
    code: 'read',
    label: cliScopeLabels.read,
    hint: '读取文章、动态、页面、分类标签、站点资料及统计，不能写入或修改任何内容。',
    cls: 'is-read',
  },
  publish: {
    code: 'publish',
    label: cliScopeLabels.publish,
    hint: '读取内容，创建、更新、发布与撤回文章 / 动态 / 页面，以及上传图床图片。',
    cls: 'is-publish',
  },
  manage: {
    code: 'manage',
    label: cliScopeLabels.manage,
    hint: '包含发布权限，额外允许删除内容、修改站点资料与主题、审核和删除评论。',
    cls: 'is-manage',
  },
};
