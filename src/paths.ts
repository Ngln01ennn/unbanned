import { homedir } from 'node:os';
import { join } from 'node:path';

/** All on-disk locations, derived from the home directory (Windows-safe). */
export function unbannedHome(env: NodeJS.ProcessEnv = process.env): string {
  return env.UNBANNED_HOME && env.UNBANNED_HOME.trim() !== '' ? env.UNBANNED_HOME : join(homedir(), '.unbanned');
}

export const paths = {
  home: () => unbannedHome(),
  config: () => join(unbannedHome(), 'config.json'),
  keys: () => join(unbannedHome(), 'keys.json'),
  state: () => join(unbannedHome(), 'state.json'),
  claudeDir: () => process.env.UNBANNED_CLAUDE_DIR ?? process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude'),
  claudeSettings: () => join(paths.claudeDir(), 'settings.json'),
  codexDir: () => process.env.CODEX_HOME ?? join(homedir(), '.codex'),
  codexConfig: () => join(paths.codexDir(), 'config.toml'),
};

/** Replace the home directory with `~` for display (keeps local paths out of logs and screenshots). */
export function displayPath(p: string): string {
  const home = homedir();
  return p.startsWith(home) ? `~${p.slice(home.length).replace(/\\/g, '/')}` : p;
}
