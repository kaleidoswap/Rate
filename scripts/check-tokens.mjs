#!/usr/bin/env node
/**
 * Token-discipline check for Rate mobile (parity with rate-extension/scripts/check-tokens.mjs).
 * Scans modernized UI files to prevent raw hex or rgb()/rgba() color literals outside theme tokens.
 *
 * Run: pnpm run check:tokens
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');

const TARGET_FILES = [
  'components/ActionButtons.tsx',
  'components/NetworkFilterStrip.tsx',
  'components/NetworkStatusHeader.tsx',
  'components/WalletTabBar.tsx',
  'components/payments/SwapRouteSummary.tsx',
  'screens/AssetDetailScreen.tsx',
  'screens/DashboardScreen.tsx',
  'screens/SettingsScreen.tsx',
  'screens/SwapScreen.tsx',
];

const RULES = [
  {
    name: 'raw-hex-color',
    pattern: /#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6,8})\b/g,
    message: 'Use a semantic token from useAppTheme() instead of a raw hex color.',
  },
  {
    name: 'rgb-literal',
    pattern: /\brgba?\(\s*\d/g,
    message: 'Use a semantic token from useAppTheme() instead of a raw rgb()/rgba() literal.',
  },
];

let violations = 0;

for (const rel of TARGET_FILES) {
  const abs = path.join(ROOT, rel);
  if (!fs.existsSync(abs)) continue;
  const lines = fs.readFileSync(abs, 'utf8').split('\n');
  lines.forEach((line, idx) => {
    const trimmed = line.trim();
    if (trimmed.startsWith('//') || trimmed.startsWith('*')) return;
    for (const rule of RULES) {
      rule.pattern.lastIndex = 0;
      const match = rule.pattern.exec(line);
      if (match) {
        violations += 1;
        console.error(`${rel}:${idx + 1} [${rule.name}] ${match[0]} — ${rule.message}`);
      }
    }
  });
}

if (violations > 0) {
  console.error(`\ncheck:tokens failed with ${violations} violation(s).`);
  process.exit(1);
}

console.log(`check:tokens passed (${TARGET_FILES.length} files clean).`);
