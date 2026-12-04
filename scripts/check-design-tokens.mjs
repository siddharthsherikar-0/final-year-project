#!/usr/bin/env node
/**
 * Design-token guard.
 *
 * Fails when a source file reintroduces a pattern the design system replaced:
 *   1. Raw hex colors (must use a semantic token from src/index.css).
 *   2. Tailwind's default palette (must use Obsidian semantic colors).
 *   3. In-app anchors (must use <Link> so navigation stays client-side).
 *
 * Allowlisted files are documented with the reason they are exempt. Test files
 * are skipped: they assert on markup rather than ship UI.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const ROOT = process.cwd();
const SRC = join(ROOT, 'src');

/** Three.js scene configuration legitimately needs literal color values. */
const HEX_ALLOW = new Set([
  'src/components/viewer/viewerUtils.ts',
  'src/components/viewer/ModelScene.tsx',
  'src/components/viewer/EditorLayer.tsx',
  // The material color input defaults to a literal and validates user hex.
  'src/components/editor/MaterialPrimitives.tsx',
  // 3D material defaults are scene data, not UI chrome. These files are not
  // edited by the design-system stages; they are listed so the guard stays
  // meaningful everywhere else.
  'src/editor/history/operations.ts',
  'src/editor/materialOperations.ts',
  'src/editor/materials.ts',
]);

/**
 * A hard navigation to "/" is the deliberate recovery path when the WebGL
 * context fails: a full reload is the only reliable way to rebuild it.
 */
const ANCHOR_ALLOW = new Set(['src/components/viewer/ModelViewer.tsx']);

const PALETTE =
  /\b(?:bg|text|border|ring|from|to|via|divide|outline|decoration|shadow|fill|stroke)-(?:white|black|slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)(?:-\d{2,3})?\b/g;
const HEX = /#[0-9a-fA-F]{3,8}\b/g;
const ANCHOR = /<a\s[^>]*?href=(?:"\/|\{'\/|\{`\/)/g;

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '__tests__' || entry.name === 'node_modules') continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

function lineAt(text, index) {
  return text.slice(0, index).split('\n').length;
}

/**
 * Blank out comments while preserving length and newlines, so a rule name
 * mentioned in prose ("not text-white") is not reported as a real violation
 * and line numbers stay accurate.
 */
function withoutComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/(?<!:)\/\/[^\n]*/g, (m) => ' '.repeat(m.length));
}

const files = walk(SRC);
const violations = [];

for (const file of files) {
  const rel = relative(ROOT, file).split(sep).join('/');
  const raw = readFileSync(file, 'utf8');
  const text = withoutComments(raw);

  if (!HEX_ALLOW.has(rel)) {
    for (const match of text.matchAll(HEX)) {
      violations.push({
        rel,
        line: lineAt(text, match.index ?? 0),
        message: `raw hex "${match[0]}" — use a semantic color token`,
      });
    }
  }

  for (const match of text.matchAll(PALETTE)) {
    violations.push({
      rel,
      line: lineAt(text, match.index ?? 0),
      message: `default palette "${match[0]}" — use an Obsidian semantic token`,
    });
  }

  if (!ANCHOR_ALLOW.has(rel)) {
    for (const match of text.matchAll(ANCHOR)) {
      violations.push({
        rel,
        line: lineAt(text, match.index ?? 0),
        message: 'in-app <a href="/…"> — use <Link> to keep navigation client-side',
      });
    }
  }
}

console.log(`Design token guard: scanned ${files.length} files.`);

if (violations.length === 0) {
  console.log('PASS — no token drift detected.');
  process.exit(0);
}

for (const v of violations) {
  console.log(`  ${v.rel}:${v.line}  ${v.message}`);
}
console.log(`\nFAIL — ${violations.length} violation(s).`);
process.exit(1);
