import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export function loadTestEnvFile(overrideExisting = true): Record<string, string> {
  const envFilePath = resolve(__dirname, '../../.env.test');
  const loadedValues: Record<string, string> = {};

  if (!existsSync(envFilePath)) {
    return loadedValues;
  }

  const lines = readFileSync(envFilePath, 'utf-8').split(/\r?\n/);
  for (const rawLine of lines) {
    const trimmedLine = rawLine.trim();
    if (trimmedLine.length === 0 || trimmedLine.startsWith('#')) {
      continue;
    }

    const separatorIndex = trimmedLine.indexOf('=');
    if (separatorIndex === -1) {
      continue;
    }

    const key = trimmedLine.slice(0, separatorIndex).trim();
    const value = trimmedLine.slice(separatorIndex + 1).trim();
    loadedValues[key] = value;

    if (overrideExisting || process.env[key] === undefined) {
      process.env[key] = value;
    }
  }

  return loadedValues;
}

loadTestEnvFile(true);
