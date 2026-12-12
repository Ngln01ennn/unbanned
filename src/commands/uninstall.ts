import { copyFileSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { displayPath, paths } from '../paths.js';
import { writeFileAtomic } from '../util/fs.js';
import { backupName, removeClaudeEnv } from './clients.js';

export function latestBackup(file: string): string | undefined {
  const dir = dirname(file);
  if (!existsSync(dir)) return undefined;
  const prefix = `${basename(file)}.unbanned-backup-`;
  const backups = readdirSync(dir)
    .filter((f) => f.startsWith(prefix))
    .sort();
  const last = backups[backups.length - 1];
  return last ? join(dir, last) : undefined;
}

export function uninstallCommand(): number {
  const file = paths.claudeSettings();
  if (!existsSync(file)) {
    console.log(`${displayPath(file)} does not exist; nothing to undo.`);
    return 0;
  }
  // Keep a copy of the current file first, so nothing is lost.
  const safety = backupName(file, 'unbanned-uninstall');
  copyFileSync(file, safety);
  const backup = latestBackup(file);
  if (backup) {
    copyFileSync(backup, file);
    console.log(`Restored ${displayPath(file)} from ${displayPath(backup)} (previous version kept at ${displayPath(safety)}).`);
  } else {
    const current = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
    writeFileAtomic(file, `${JSON.stringify(removeClaudeEnv(current), null, 2)}\n`);
    console.log(`Removed the unbanned env keys from ${displayPath(file)} (previous version kept at ${displayPath(safety)}).`);
  }
  console.log('Codex: remove [model_providers.unbanned] from ~/.codex/config.toml, or restore its .unbanned-backup-* copy.');
  console.log('Keys and state stay in ~/.unbanned/ (delete that folder yourself to remove them).');
  return 0;
}
