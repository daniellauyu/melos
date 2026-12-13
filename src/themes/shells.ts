import type { ThemeSite } from '../services/theme-view';
import type { ShellProps } from './shell-props';
import StandardShell from './standard/Shell.astro';
import { presentationFor } from './presentation';
import { themeDirectory } from './registry';

const shells = import.meta.glob<(props: ShellProps) => unknown>('./*/Shell.astro', {
  eager: true, import: 'default',
});

export function shellFor(id: ThemeSite['theme']) {
  return {
    Shell: shells[`${themeDirectory(id)}/Shell.astro`] ?? StandardShell,
    presentation: presentationFor(id),
  };
}
