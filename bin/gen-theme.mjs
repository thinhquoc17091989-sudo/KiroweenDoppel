#!/usr/bin/env node
/**
 * Writes src/ui/theme-kiroween.css (Kiroween Night) from src/ui/style.css: run after changing style.css
 * (`npm run gen-theme`). A test fails when the file is out of date. Needs `npm run build:node` first.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const { kiroweenCss } = await import('../dist-node/core/theme.js');
const out = kiroweenCss(readFileSync(join(root, 'src', 'ui', 'style.css'), 'utf8'));
writeFileSync(join(root, 'src', 'ui', 'theme-kiroween.css'), out);
console.log(`src/ui/theme-kiroween.css: ${out.split('\n').length} lines`);
