import type { ThemeSite } from '../services/theme-view';
import type { ShellProps } from './shell-props';
import AriaShell from './aria/Shell.astro';
import StandardShell from './standard/Shell.astro';

const standard = { Shell: StandardShell, sidebar: () => false };
export const themeShells = {
  aria: {
    Shell: AriaShell,
    sidebar: (site, pathname) => site.aside.enable
      && (!pathname.startsWith('/posts/') || site.aria.articleAside)
      && (!pathname.startsWith('/moments') || site.aria.momentsAside),
  },
  ink: standard,
  minimal: standard,
} satisfies Record<ThemeSite['theme'], {
  Shell: (props: ShellProps) => unknown;
  sidebar: (site: ThemeSite, pathname: string) => boolean;
}>;
