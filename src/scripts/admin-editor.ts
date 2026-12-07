import '@milkdown/crepe/theme/common/style.css';
import '@milkdown/crepe/theme/frame.css';
import { Crepe } from '@milkdown/crepe';

function slugifyTitle(title: string): string {
  const ascii = title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  if (ascii.length >= 2) return ascii;
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
  const rand = Math.random().toString(36).slice(2, 6);
  return `post-${stamp}-${rand}`;
}

async function initAdminEditor() {
  const form = document.getElementById('editor-form') as HTMLFormElement | null;
  const canvasCol = document.getElementById('editor-canvas-col');
  const editorRoot = document.getElementById('melos-editor-root');
  const sourceWrap = document.getElementById('melos-source-wrap');
  const textarea = document.getElementById('body') as HTMLTextAreaElement | null;
  if (!form || !editorRoot || !sourceWrap || !textarea) return;

  const isMoment = form.dataset.kind === 'moment';
  const isExisting = form.dataset.existing === 'true';

  const titleInput = document.getElementById('title') as HTMLInputElement | null;
  const slugInput = document.getElementById('slug') as HTMLInputElement | null;
  const slugRegenBtn = document.getElementById('slug-regen-btn') as HTMLButtonElement | null;
  const coverInput = document.getElementById('cover') as HTMLInputElement | null;
  const coverPreview = document.getElementById('cover-preview');
  const coverPreviewImg = document.getElementById('cover-preview-img') as HTMLImageElement | null;
  const crumbTitle = document.getElementById('editor-crumb-title');
  const dirtyDot = document.getElementById('editor-dirty-dot');
  const toggleSourceBtn = document.getElementById('toggle-source-btn') as HTMLButtonElement | null;
  const toggleInspectorBtn = document.getElementById('toggle-inspector-btn') as HTMLButtonElement | null;
  const inspector = document.getElementById('editor-inspector');
  const primarySubmitBtn = document.getElementById('editor-primary-submit') as HTMLButtonElement | null;

  let crepe: Crepe | null = null;
  let sourceMode = false;
  let isDirty = false;
  let isSubmitting = false;
  let slugLocked = isExisting || Boolean(slugInput && slugInput.value.trim().length > 0);

  const markDirty = () => {
    if (isDirty) return;
    isDirty = true;
    dirtyDot?.classList.add('visible');
  };

  const updateCoverPreview = () => {
    if (!coverInput || !coverPreview || !coverPreviewImg) return;
    const raw = coverInput.value.trim();
    if (/^https?:\/\/\S+$/i.test(raw)) {
      coverPreviewImg.src = raw;
      coverPreview.classList.add('visible');
    } else {
      coverPreview.classList.remove('visible');
      coverPreviewImg.removeAttribute('src');
    }
  };

  coverPreviewImg?.addEventListener('error', () => {
    coverPreview?.classList.remove('visible');
  });

  const mountCrepe = async (initialMarkdown: string) => {
    editorRoot.innerHTML = '';
    const instance = new Crepe({
      root: editorRoot,
      defaultValue: initialMarkdown,
      features: {
        [Crepe.Feature.TopBar]: true,
        [Crepe.Feature.Toolbar]: true,
        [Crepe.Feature.BlockEdit]: true,
        [Crepe.Feature.Table]: true,
        [Crepe.Feature.CodeMirror]: true,
        [Crepe.Feature.ListItem]: true,
        [Crepe.Feature.LinkTooltip]: true,
        [Crepe.Feature.ImageBlock]: true,
        [Crepe.Feature.Placeholder]: true,
        [Crepe.Feature.Cursor]: true,
        [Crepe.Feature.Latex]: false,
        [Crepe.Feature.AI]: false,
      },
      featureConfigs: {
        [Crepe.Feature.TopBar]: {
          headingOptions: [
            { label: '正文', level: null },
            { label: '一级标题', level: 1 },
            { label: '二级标题', level: 2 },
            { label: '三级标题', level: 3 },
            { label: '四级标题', level: 4 },
          ],
        },
        [Crepe.Feature.Placeholder]: {
          text: isMoment
            ? '记录此刻想法，输入 / 插入格式或图片…'
            : '开始写作，输入 / 插入标题、代码块、表格或图床图片…',
          mode: 'block',
        },
        [Crepe.Feature.ImageBlock]: {
          blockUploadPlaceholderText: '粘贴图床图片链接（https://...）',
          inlineUploadPlaceholderText: '粘贴图床图片链接（https://...）',
          blockConfirmButton: '插入',
          inlineConfirmButton: '插入',
          blockCaptionPlaceholderText: '图片说明（可选）',
        },
      },
    });

    let initialized = false;
    instance.on((listener) => {
      listener.markdownUpdated((_ctx, markdown, prevMarkdown) => {
        if (!initialized) return;
        if (markdown !== prevMarkdown) {
          textarea.value = markdown;
          markDirty();
        }
      });
    });

    await instance.create();
    initialized = true;
    crepe = instance;
    canvasCol?.classList.remove('no-editor-fallback');
  };

  try {
    await mountCrepe(textarea.value);
  } catch (err) {
    console.error('[Melos] Milkdown 初始化失败，已自动降级为 Markdown 源码模式：', err);
    canvasCol?.classList.add('no-editor-fallback');
    sourceMode = true;
  }

  // 富文本 <-> 纯 Markdown 源码模式切换
  toggleSourceBtn?.addEventListener('click', async () => {
    if (!sourceMode) {
      if (crepe) {
        textarea.value = crepe.getMarkdown();
        await crepe.destroy();
        crepe = null;
      }
      sourceMode = true;
      editorRoot.classList.add('source-mode');
      sourceWrap.classList.add('active');
      toggleSourceBtn.classList.add('active');
      toggleSourceBtn.title = '切回所见即所得编辑';
      textarea.focus();
    } else {
      sourceMode = false;
      sourceWrap.classList.remove('active');
      editorRoot.classList.remove('source-mode');
      toggleSourceBtn.classList.remove('active');
      toggleSourceBtn.title = '切换 Markdown 源码';
      try {
        await mountCrepe(textarea.value);
      } catch {
        sourceMode = true;
        editorRoot.classList.add('source-mode');
        sourceWrap.classList.add('active');
      }
    }
  });

  // 右侧属性栏折叠/展开
  const INSPECTOR_KEY = 'melos_admin_inspector_collapsed';
  if (inspector && localStorage.getItem(INSPECTOR_KEY) === '1' && window.innerWidth > 860) {
    inspector.classList.add('collapsed');
    toggleInspectorBtn?.classList.remove('active');
  } else {
    toggleInspectorBtn?.classList.add('active');
  }

  toggleInspectorBtn?.addEventListener('click', () => {
    if (!inspector) return;
    const collapsed = inspector.classList.toggle('collapsed');
    toggleInspectorBtn.classList.toggle('active', !collapsed);
    localStorage.setItem(INSPECTOR_KEY, collapsed ? '1' : '0');
  });

  // 标题 -> 面包屑 + 自动生成 slug
  titleInput?.addEventListener('input', () => {
    markDirty();
    if (crumbTitle) {
      crumbTitle.textContent = titleInput.value.trim() || (isExisting ? '编辑内容' : '新建内容');
    }
    if (slugInput && !slugLocked) {
      slugInput.value = slugifyTitle(titleInput.value);
    }
  });

  slugInput?.addEventListener('input', () => {
    slugLocked = slugInput.value.trim().length > 0;
    markDirty();
  });

  slugRegenBtn?.addEventListener('click', () => {
    if (!slugInput || !titleInput) return;
    slugInput.value = slugifyTitle(titleInput.value);
    slugLocked = true;
    markDirty();
  });

  // 监听右侧其余表单控件变更
  const watchedIds = ['description', 'categories', 'tags', 'cover', 'pinned', 'toc', 'copyright', 'seoTitle', 'seoDescription', 'seoNoindex'];
  for (const id of watchedIds) {
    const el = document.getElementById(id);
    const ev = el instanceof HTMLSelectElement || (el instanceof HTMLInputElement && el.type === 'checkbox') ? 'change' : 'input';
    el?.addEventListener(ev, () => {
      markDirty();
      if (id === 'cover') updateCoverPreview();
    });
  }
  textarea.addEventListener('input', markDirty);
  updateCoverPreview();

  // 表单提交前同步最新 Markdown，防止未保存离开弹窗
  form.addEventListener('submit', () => {
    if (!sourceMode && crepe) {
      textarea.value = crepe.getMarkdown();
    }
    isSubmitting = true;
    isDirty = false;
    dirtyDot?.classList.remove('visible');
  });

  // Cmd/Ctrl + S 快捷保存
  window.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      if (primarySubmitBtn) {
        form.requestSubmit(primarySubmitBtn);
      } else {
        form.requestSubmit();
      }
    }
  });

  // 未保存离开提醒
  window.addEventListener('beforeunload', (e) => {
    if (isDirty && !isSubmitting) {
      e.preventDefault();
    }
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => {
    void initAdminEditor();
  });
} else {
  void initAdminEditor();
}
