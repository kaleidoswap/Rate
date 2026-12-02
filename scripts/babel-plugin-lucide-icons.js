// scripts/babel-plugin-lucide-icons.js
//
// Rewrites `import { Search, X } from 'lucide-react-native'` into one default
// import per icon file. Metro doesn't tree-shake, so a named import from the
// barrel ships all ~1,600 icons (about 1.3 MB); the app only gets the barrel
// through kaleido-ui's WDK UI kit, which uses a handful. The CJS icon files are
// used because Jest doesn't transform lucide's ESM build. Inline (no dependency)
// on purpose. Names the barrel doesn't map to an icon file are left alone.
// Jest and Metro cache transforms by Babel config, not by this file's contents:
// after editing it, run `jest --clearCache` and start Metro with `--clear`.
const fs = require('fs');
const path = require('path');

const PACKAGE = 'lucide-react-native';
let iconFiles = null;

/** `export { default as A, default as AIcon } from './icons/a.js'` → { A: 'a', AIcon: 'a' } */
function loadIconFiles() {
  if (iconFiles) return iconFiles;
  iconFiles = new Map();
  let barrel;
  try {
    barrel = fs.readFileSync(require.resolve(`${PACKAGE}/dist/esm/lucide-react-native.js`), 'utf8');
  } catch {
    return iconFiles;
  }
  const line = /export \{([^}]+)\} from '\.\/icons\/([^']+)\.js';/g;
  for (const [, names, file] of barrel.matchAll(line)) {
    for (const spec of names.split(',')) {
      const name = /default as (\w+)/.exec(spec.trim())?.[1];
      if (name) iconFiles.set(name, file);
    }
  }
  return iconFiles;
}

module.exports = function lucideIcons({ types: t }) {
  return {
    name: 'lucide-icons',
    visitor: {
      ImportDeclaration(p) {
        const { node } = p;
        if (node.source.value !== PACKAGE || node.importKind === 'type') return;
        const files = loadIconFiles();
        const specs = node.specifiers;
        if (!specs.length || !specs.every((s) => t.isImportSpecifier(s) && s.importKind !== 'type'
          && files.has(s.imported.name ?? s.imported.value))) return;
        p.replaceWithMultiple(specs.map((s) => t.importDeclaration(
          [t.importDefaultSpecifier(t.identifier(s.local.name))],
          t.stringLiteral(path.posix.join(PACKAGE, 'dist/cjs/icons', `${files.get(s.imported.name ?? s.imported.value)}.js`)),
        )));
      },
    },
  };
};
