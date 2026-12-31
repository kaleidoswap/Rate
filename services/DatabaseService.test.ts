// services/DatabaseService.test.ts
import * as SQLite from 'expo-sqlite';
import DatabaseService from './DatabaseService';

// DatabaseService imports SecurityService; the settings paths don't use it.
jest.mock('./SecurityService', () => ({ __esModule: true, default: { getInstance: jest.fn() }, SecurityService: { getInstance: jest.fn() } }));

const makeDb = () => ({
  runAsync: jest.fn().mockResolvedValue({ lastInsertRowId: 7, changes: 1 }),
  getFirstAsync: jest.fn(),
  getAllAsync: jest.fn().mockResolvedValue([]),
  execAsync: jest.fn(),
});

describe('DatabaseService', () => {
  const svc = DatabaseService.getInstance() as any;
  let db: ReturnType<typeof makeDb>;

  beforeEach(() => {
    jest.clearAllMocks();
    db = makeDb();
    svc.db = db;
    svc.encryptionKey = null;
  });

  describe('encrypted settings', () => {
    it('refuses to store an "encrypted" setting without a key', async () => {
      await expect(svc.setSetting('k', 'secret', true)).rejects.toThrow(/no encryption key/);
      expect(db.runAsync).not.toHaveBeenCalled();
    });

    it('refuses to return ciphertext as the value without a key', async () => {
      db.getFirstAsync.mockResolvedValue({ key: 'k', value: 'U2FsdGVk...', encrypted: 1 });
      await expect(svc.getSetting('k')).rejects.toThrow(/no encryption key/);
    });

    it('round-trips encrypted settings when a key is set', async () => {
      svc.encryptionKey = 'test-key';
      await svc.setSetting('k', 'secret', true);
      const stored = db.runAsync.mock.calls[0][1][1];
      expect(stored).not.toBe('secret');

      db.getFirstAsync.mockResolvedValue({ key: 'k', value: stored, encrypted: 1 });
      await expect(svc.getSetting('k')).resolves.toBe('secret');
    });
  });

  describe('the active wallet', () => {
    const open = SQLite.openDatabaseAsync as jest.Mock;

    it('is read again on a new connection when the open one stopped answering', async () => {
      const fresh = makeDb();
      fresh.getFirstAsync.mockResolvedValue({ id: null, name: 'Mine' });
      db.getFirstAsync.mockRejectedValue(new Error('prepareAsync was rejected'));
      open.mockResolvedValue(fresh);
      const both = await Promise.all([svc.getActiveWallet(), svc.getActiveWallet()]);
      expect(both.map((w: any) => w.name)).toEqual(['Mine', 'Mine']);
      expect(open).toHaveBeenCalledTimes(1);
      expect(open).toHaveBeenCalledWith('rate_wallet.db', { useNewConnection: true });
    });

    it('is an error, not a missing wallet, when the new connection fails too', async () => {
      db.getFirstAsync.mockRejectedValue(new Error('prepareAsync was rejected'));
      open.mockRejectedValue(new Error('no database'));
      await expect(svc.getActiveWallet()).rejects.toThrow('no database');
    });
  });
});
