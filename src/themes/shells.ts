import type { ThemeSite } from '../services/theme-view';
import type { ShellProps } from './shell-props';
import JoeShell from './joe/Shell.astro';
import StandardShell from './standard/Shell.astro';

const standard = { Shell: StandardShell, sidebar: () => false };
export const themeShells = {
  ink: standard,
  minimal: standard,
  joe: {
    Shell: JoeShell,
    sidebar: (site, pathname) => site.aside.enable
      && (!pathname.startsWith('/posts/') || site.joe.articleAside)
      && (!pathname.startsWith('/moments') || site.joe.momentsAside),
  },
} satisfies Record<ThemeSite['theme'], {
  Shell: (props: ShellProps) => unknown;
  sidebar: (site: ThemeSite, pathname: string) => boolean;
}>;
