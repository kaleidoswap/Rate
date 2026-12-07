import { transformSync } from '@babel/core';

const lucideIcons = require('../scripts/babel-plugin-lucide-icons');

const run = (code: string) =>
  transformSync(code, { plugins: [lucideIcons], babelrc: false, configFile: false })!.code!;

describe('lucide-icons babel plugin', () => {
  it('imports each icon from its own file', () => {
    const out = run(`import { Search, X as Close } from 'lucide-react-native';`);
    expect(out).toContain(`import Search from "lucide-react-native/dist/cjs/icons/search.js";`);
    expect(out).toContain(`import Close from "lucide-react-native/dist/cjs/icons/x.js";`);
    expect(out).not.toMatch(/from 'lucide-react-native'/);
  });

  it('maps alias names to the same file', () => {
    expect(run(`import { SearchIcon } from 'lucide-react-native';`)).toContain('icons/search.js');
  });

  it('leaves imports it cannot map untouched', () => {
    const src = `import { Search, createLucideIcon } from 'lucide-react-native';`;
    expect(run(src)).toContain(`from 'lucide-react-native'`);
    expect(run(`import * as L from 'lucide-react-native';`)).toContain(`from 'lucide-react-native'`);
  });

  it('every mapped file exists', () => {
    const out = run(`import { ArrowDownLeft, ArrowUpRight, Copy, QrCode } from 'lucide-react-native';`);
    for (const [, file] of out.matchAll(/from "([^"]+)"/g)) expect(() => require.resolve(file)).not.toThrow();
  });
});
