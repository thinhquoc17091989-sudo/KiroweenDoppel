/**
 * Third-party notices for what Doppel actually ships.
 *
 * The extension bundles other people's code — Mermaid and everything it pulls in on the
 * review page, the MCP SDK and zod in the MCP server — and their licences ask for their
 * notices to travel with it. Listing every package in node_modules would be wrong in the
 * other direction: Vite and the test tools are there too and ship nothing. So the two
 * bundlers report which packages they actually put in, and only those are listed.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** The npm package a bundled module came from, or null for Doppel's own files. */
export function packageOf(id) {
  const norm = id.replace(/\\/g, '/').replace(/^\0/, '');
  const at = norm.lastIndexOf('/node_modules/');
  if (at < 0) return null;
  const rest = norm.slice(at + '/node_modules/'.length).split('/');
  return rest[0]?.startsWith('@') ? `${rest[0]}/${rest[1]}` : rest[0] || null;
}

/** A Vite / Rolldown plugin that records the packages in the bundle as `<fileName>`. */
export function recordPackages(fileName) {
  return {
    name: 'doppel-record-packages',
    generateBundle(_options, bundle) {
      const names = new Set();
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== 'chunk') continue;
        for (const id of Object.keys(chunk.modules ?? {})) {
          const name = packageOf(id);
          if (name) names.add(name);
        }
      }
      this.emitFile({ type: 'asset', fileName, source: `${JSON.stringify([...names].sort(), null, 2)}\n` });
    },
  };
}

const LICENCE_FILE = /^(licen[cs]e|copying|notice)(\..*)?$/i;

/** The notices document for these packages, read from their own folders. */
export function noticesFor(names, root) {
  const sections = [];
  for (const name of [...new Set(names)].sort()) {
    const dir = join(root, 'node_modules', ...name.split('/'));
    const pkgFile = join(dir, 'package.json');
    if (!existsSync(pkgFile)) throw new Error(`${name} is bundled but not installed at ${dir}`);
    const pkg = JSON.parse(readFileSync(pkgFile, 'utf8'));
    const licence = typeof pkg.license === 'string' ? pkg.license : pkg.license?.type ?? 'see licence text';
    const repo = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url ?? pkg.homepage ?? '';
    const texts = readdirSync(dir).filter((f) => LICENCE_FILE.test(f))
      .map((f) => readFileSync(join(dir, f), 'utf8').trim());
    sections.push([
      `## ${name} ${pkg.version}`,
      '',
      `License: ${licence}`,
      repo ? `Source: ${repo.replace(/^git\+/, '')}` : `Source: https://www.npmjs.com/package/${name}`,
      '',
      texts.length ? texts.map((t) => '```\n' + t + '\n```').join('\n\n') : `(No licence file in the package; its package.json declares ${licence}.)`,
    ].join('\n'));
  }
  return [
    '# Third-party notices',
    '',
    'Doppel itself is MIT licensed (see LICENSE). This package also contains the following',
    'third-party software, bundled unmodified. Each is listed with its licence and where its',
    'source code can be obtained.',
    '',
    sections.join('\n\n'),
    '',
  ].join('\n');
}

