const mockDirs = new Map<string, string[]>()
jest.mock('expo-file-system', () => ({
  Paths: { document: { uri: 'file:///data/app/Documents/' } },
  Directory: class {
    uri: string
    constructor(...parts: Array<string | { uri: string }>) {
      this.uri = parts.map(p => (typeof p === 'string' ? p : p.uri.replace(/\/$/, ''))).join('/') + '/'
    }
    get exists() { return mockDirs.has(this.uri) }
    list() { return mockDirs.get(this.uri) ?? [] }
    create() { mockDirs.set(this.uri, []) }
  },
}))

import {
  BARK_ENABLED,
  barkWalletKey,
  buildBarkConfig,
  resolveBarkHostConfig,
  toFilesystemPath,
} from '../services/protocols/bark'

const MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const OTHER = 'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong'
const KEY = barkWalletKey(MNEMONIC)
const DIR_URI = `file:///data/app/Documents/bark/${KEY}-mainnet/`

beforeEach(() => mockDirs.clear())

describe('bark host config', () => {
  it('is disabled on mobile builds', () => {
    expect(BARK_ENABLED).toBe(false)
  })

  it('defaults to Second mainnet endpoints', () => {
    expect(resolveBarkHostConfig({})).toEqual({
      network: 'mainnet',
      arkServerUrl: 'https://ark.second.tech',
      esploraUrl: 'https://mempool.second.tech/api',
    })
  })

  it('uses Second signet endpoints when signet is selected', () => {
    expect(resolveBarkHostConfig({ EXPO_PUBLIC_BARK_NETWORK: 'signet' })).toEqual({
      network: 'signet',
      arkServerUrl: 'https://ark.signet.2nd.dev',
      esploraUrl: 'https://esplora.signet.2nd.dev',
    })
  })

  it('lets explicit endpoints override the defaults', () => {
    expect(resolveBarkHostConfig({
      EXPO_PUBLIC_BARK_NETWORK: 'mainnet',
      EXPO_PUBLIC_BARK_SERVER_URL: 'https://ark.example',
      EXPO_PUBLIC_BARK_ESPLORA_URL: 'https://esplora.example',
    })).toEqual({ network: 'mainnet', arkServerUrl: 'https://ark.example', esploraUrl: 'https://esplora.example' })
  })

  it('stays off for networks the Bark adapter does not support (never guesses mainnet)', () => {
    expect(resolveBarkHostConfig({ EXPO_PUBLIC_BARK_NETWORK: 'regtest' })).toBeNull()
  })

  it('turns file URIs into absolute paths', () => {
    expect(toFilesystemPath('file:///data/My%20App/bark/')).toBe('/data/My App/bark')
    expect(toFilesystemPath('/already/a/path')).toBe('/already/a/path')
  })
})

describe('barkWalletKey', () => {
  it('is stable per seed, distinct across seeds, and does not contain the seed', () => {
    expect(barkWalletKey(MNEMONIC)).toBe(KEY)
    expect(barkWalletKey(`  ${MNEMONIC}\n`)).toBe(KEY)
    expect(barkWalletKey(OTHER)).not.toBe(KEY)
    expect(KEY).toMatch(/^[0-9a-f]{32}$/)
    expect(KEY).not.toContain('abandon')
  })
})

describe('buildBarkConfig', () => {
  it('returns null while Bark native is disabled on mobile', () => {
    expect(buildBarkConfig(MNEMONIC)).toBeNull()
    expect(buildBarkConfig(OTHER)).toBeNull()
  })
})

test('a dev client without Bark native support does not try to load its enforcing module', () => {
  const { isBarkNativeAvailable } = require('../services/protocols/bark');
  const rn = require('react-native');
  const previous = rn.TurboModuleRegistry;
  rn.TurboModuleRegistry = { get: jest.fn(() => null) };
  expect(isBarkNativeAvailable()).toBe(false);
  rn.TurboModuleRegistry.get.mockReturnValue({});
  expect(isBarkNativeAvailable()).toBe(true);
  rn.TurboModuleRegistry = previous;
});

it('stays disabled even with an explicit network override', () => {
  expect(buildBarkConfig(MNEMONIC, { network: 'signet', arkServerUrl: 'https://ark.signet.2nd.dev', esploraUrl: 'https://esplora.signet.2nd.dev' })).toBeNull();
});
