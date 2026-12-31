// services/DatabaseService.ts
import * as SQLite from 'expo-sqlite';
import * as SecureStore from 'expo-secure-store';
import CryptoJS from 'crypto-js';
import { phoneBrowserStorageKey } from './nwc/connectionStore';
import { SecurityService } from './SecurityService';

/** Wallet layers the app supports. Rows of any other type (e.g. a removed layer) are ignored on read. */
export const NETWORK_TYPES = ['spark', 'arkade', 'rln'] as const;
export type NetworkType = typeof NETWORK_TYPES[number];
export type RlnNodeType = 'local' | 'remote';

export interface NetworkConfig {
  id?: number;
  wallet_id: number;
  type: NetworkType;
  enabled: boolean;
  config: string; // JSON string for specific config (e.g. RLN node type, remote URL)
}

export interface WalletRecord {
  id?: number;
  name: string;
  // network: 'mainnet' | 'testnet' | 'regtest' | 'signet'; // Deprecated in favor of wallet_networks
  derivation_path?: string;
  created_at: number;
  is_active: boolean;
  // node_pubkey?: string; // Moved to network config if specific to network
  encrypted_mnemonic?: string;
  networks?: NetworkConfig[];
}

export interface AssetRecord {
  id?: number;
  wallet_id: number;
  asset_id: string;
  ticker: string;
  name: string;
  precision: number;
  issued_supply: number;
  balance: number;
  last_updated: number;
}

export interface TransactionRecord {
  id?: number;
  wallet_id: number;
  txid: string;
  type: 'send' | 'receive' | 'issue';
  amount: number;
  asset_id?: string;
  address: string;
  status: 'pending' | 'confirmed' | 'failed';
  timestamp: number;
  block_height?: number;
  fee?: number;
}

export interface AppSettings {
  id?: number;
  key: string;
  value: string;
  encrypted: boolean;
}

export class DatabaseService {
  private static instance: DatabaseService;
  private db: SQLite.SQLiteDatabase | null = null;
  private encryptionKey: string | null = null;
  private browserReviewRecovery?: Promise<void>;

  public static getInstance(): DatabaseService {
    if (!DatabaseService.instance) {
      DatabaseService.instance = new DatabaseService();
    }
    return DatabaseService.instance;
  }

  private constructor() { }

  /**
   * Initialize the database with encryption
   */
  async initializeDatabase(userPin?: string): Promise<void> {
    try {
      // Generate or retrieve encryption key
      if (userPin) {
        this.encryptionKey = await this.deriveEncryptionKey(userPin);
      }

      // Open database
      this.db = await SQLite.openDatabaseAsync('rate_wallet.db');

      // Enable WAL mode for better performance
      await this.db.execAsync('PRAGMA journal_mode = WAL');
      await this.db.execAsync('PRAGMA foreign_keys = ON');

      // Create tables
      await this.createTables();

      console.log('Database initialized successfully');
    } catch (error) {
      console.error('Failed to initialize database:', error);
      throw error;
    }
  }

  /**
   * Create database tables
   */
  private async createTables(): Promise<void> {
    if (!this.db) throw new Error('Database not initialized');

    const queries = [
      // Wallets table
      `CREATE TABLE IF NOT EXISTS wallets (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        derivation_path TEXT,
        created_at INTEGER NOT NULL,
        is_active BOOLEAN DEFAULT FALSE,
        encrypted_mnemonic TEXT
      )`,

      // Wallet Networks table. 'liquid' stays in the CHECK so existing databases keep the
      // same schema; Liquid was removed from the app and its rows are ignored on read
      // (getWalletNetworks keeps only NETWORK_TYPES).
      `CREATE TABLE IF NOT EXISTS wallet_networks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        wallet_id INTEGER NOT NULL,
        type TEXT NOT NULL CHECK(type IN ('spark', 'arkade', 'rln', 'liquid')),
        enabled BOOLEAN DEFAULT FALSE,
        config TEXT,
        FOREIGN KEY (wallet_id) REFERENCES wallets(id) ON DELETE CASCADE,
        UNIQUE(wallet_id, type)
      )`,

      // RGB Assets table
      `CREATE TABLE IF NOT EXISTS rgb_assets (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        wallet_id INTEGER NOT NULL,
        asset_id TEXT NOT NULL UNIQUE,
        ticker TEXT NOT NULL,
        name TEXT NOT NULL,
        precision INTEGER NOT NULL DEFAULT 0,
        issued_supply INTEGER NOT NULL DEFAULT 0,
        balance REAL DEFAULT 0,
        last_updated INTEGER NOT NULL,
        FOREIGN KEY (wallet_id) REFERENCES wallets(id) ON DELETE CASCADE
      )`,

      // Transactions table
      `CREATE TABLE IF NOT EXISTS transactions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        wallet_id INTEGER NOT NULL,
        txid TEXT NOT NULL,
        type TEXT NOT NULL CHECK(type IN ('send', 'receive', 'issue')),
        amount REAL NOT NULL,
        asset_id TEXT,
        address TEXT NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('pending', 'confirmed', 'failed')),
        timestamp INTEGER NOT NULL,
        block_height INTEGER,
        fee REAL,
        FOREIGN KEY (wallet_id) REFERENCES wallets(id) ON DELETE CASCADE
      )`,

      // An RGB recipient may only be paid once, including after a restart or re-pair.
      `CREATE TABLE IF NOT EXISTS browser_rgb_payments (
        wallet_id INTEGER NOT NULL REFERENCES wallets(id) ON DELETE CASCADE,
        client TEXT NOT NULL, payment_id TEXT NOT NULL, recipient_hash TEXT NOT NULL, invoice_hash TEXT NOT NULL,
        state TEXT NOT NULL CHECK(state IN ('reviewing','pending','succeeded','failed','unknown')), txid TEXT,
        PRIMARY KEY(wallet_id, client, payment_id)
      )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS browser_rgb_recipient ON browser_rgb_payments
        (wallet_id,recipient_hash) WHERE state != 'failed'`,

      // App settings table
      `CREATE TABLE IF NOT EXISTS app_settings (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        key TEXT NOT NULL UNIQUE,
        value TEXT NOT NULL,
        encrypted BOOLEAN DEFAULT FALSE
      )`,

      // Create indexes for better performance
      `CREATE INDEX IF NOT EXISTS idx_wallets_active ON wallets(is_active)`,
      `CREATE INDEX IF NOT EXISTS idx_wallet_networks_wallet_id ON wallet_networks(wallet_id)`,
      `CREATE INDEX IF NOT EXISTS idx_assets_wallet_id ON rgb_assets(wallet_id)`,
      `CREATE INDEX IF NOT EXISTS idx_assets_asset_id ON rgb_assets(asset_id)`,
      `CREATE INDEX IF NOT EXISTS idx_transactions_wallet_id ON transactions(wallet_id)`,
      `CREATE INDEX IF NOT EXISTS idx_transactions_status ON transactions(status)`,
      `CREATE INDEX IF NOT EXISTS idx_transactions_timestamp ON transactions(timestamp)`,
      `CREATE INDEX IF NOT EXISTS idx_settings_key ON app_settings(key)`
    ];

    for (const query of queries) {
      await this.db.execAsync(query);
    }
  }

  // A process death dismisses every unconfirmed review. A submitted operation's
  // outcome can still be unknown and remains reserved until reconciled.
  private recoverBrowserReviews() {
    if (!this.db) throw new Error('Database not initialized');
    this.browserReviewRecovery ??= this.db.runAsync(
      "UPDATE browser_rgb_payments SET state='failed' WHERE state='reviewing'",
    ).then(() => undefined).catch(error => {
      this.browserReviewRecovery = undefined;
      throw error;
    });
    return this.browserReviewRecovery;
  }

  async browserPayment(walletId: number, client: string, id: string) {
    if (!this.db) throw new Error('Database not initialized');
    await this.recoverBrowserReviews();
    return this.db.getFirstAsync<{ state: 'reviewing' | 'pending' | 'succeeded' | 'failed' | 'unknown'; txid: string | null; recipient_hash: string; invoice_hash: string }>(
      'SELECT state,txid,recipient_hash,invoice_hash FROM browser_rgb_payments WHERE wallet_id=? AND client=? AND payment_id=?', walletId, client, id,
    );
  }

  async claimBrowserPayment(walletId: number, client: string, id: string, recipientHash: string, invoiceHash: string) {
    if (!this.db) throw new Error('Database not initialized');
    await this.recoverBrowserReviews();
    const result = await this.db.runAsync(
      "INSERT OR IGNORE INTO browser_rgb_payments (wallet_id,client,payment_id,recipient_hash,invoice_hash,state) VALUES (?,?,?,?,?,'reviewing')",
      walletId, client, id, recipientHash, invoiceHash,
    );
    return result.changes === 1;
  }

  async beginBrowserSubmission(walletId: number, client: string, id: string) {
    if (!this.db) throw new Error('Database not initialized');
    const result = await this.db.runAsync(
      "UPDATE browser_rgb_payments SET state='pending' WHERE wallet_id=? AND client=? AND payment_id=? AND state='reviewing'",
      walletId, client, id,
    );
    if (result.changes !== 1) throw new Error('Payment claim is no longer available.');
  }

  async finishBrowserPayment(walletId: number, client: string, id: string, state: 'failed' | 'succeeded' | 'unknown', txid: string | null = null) {
    if (!this.db) throw new Error('Database not initialized');
    await this.db.runAsync(
      "UPDATE browser_rgb_payments SET state=?,txid=? WHERE wallet_id=? AND client=? AND payment_id=? AND state IN ('reviewing','pending')",
      state, txid, walletId, client, id,
    );
  }

  // Wallet operations
  async createWallet(wallet: Omit<WalletRecord, 'id' | 'networks'>, initialNetworks: Omit<NetworkConfig, 'id' | 'wallet_id'>[]): Promise<number> {
    if (!this.db) throw new Error('Database not initialized');

    let walletId = 0;
    await this.db.withTransactionAsync(async () => {
      // Deactivate other wallets if this one is active
      if (wallet.is_active) {
        await this.db!.runAsync('UPDATE wallets SET is_active = FALSE');
      }

      const result = await this.db!.runAsync(
        `INSERT INTO wallets (name, derivation_path, created_at, is_active, encrypted_mnemonic)
         VALUES (?, ?, ?, ?, ?)`,
        [
          wallet.name,
          wallet.derivation_path || null,
          wallet.created_at,
          wallet.is_active ? 1 : 0,
          // The seed is NEVER written to the SQLite file — it goes to the OS
          // secure enclave below (keyed by the new wallet id).
          null,
        ]
      );

      walletId = result.lastInsertRowId;

      if (wallet.encrypted_mnemonic) {
        const stored = await SecurityService.getInstance().storeMnemonic(walletId, wallet.encrypted_mnemonic);
        if (!stored) throw new Error('Could not securely save your wallet. Please try again.');
      }

      // Add initial networks
      for (const network of initialNetworks) {
        await this.addNetworkToWallet(walletId, network);
      }
    });

    return walletId;
  }

  /**
   * Fills `encrypted_mnemonic` (in memory only) from the secure enclave so all
   * existing consumers keep working. Legacy rows that still hold a plaintext
   * seed in the DB are migrated into the enclave and then scrubbed from SQLite.
   */
  private async hydrateMnemonic(wallet: WalletRecord): Promise<WalletRecord> {
    if (!wallet.id) return wallet;
    const security = SecurityService.getInstance();
    const legacyMnemonic = wallet.encrypted_mnemonic;
    let mnemonic = await security.getMnemonic(wallet.id);
    if (!mnemonic && legacyMnemonic) {
      mnemonic = legacyMnemonic;
      const stored = await security.storeMnemonic(wallet.id, mnemonic);
      if (!stored) return { ...wallet, encrypted_mnemonic: mnemonic };
    }
    // Retry scrubbing after an interrupted migration. Keep the legacy copy
    // if secure storage holds a different value.
    if (legacyMnemonic && mnemonic === legacyMnemonic) {
      await this.db!.runAsync(
        'UPDATE wallets SET encrypted_mnemonic = NULL WHERE id = ?',
        [wallet.id],
      );
    }
    return { ...wallet, encrypted_mnemonic: mnemonic ?? undefined };
  }

  /** Android's SQLite connection can stop answering while the app is open. Without the wallet no payment is followed, so a failed read gets a new connection once. */
  async getActiveWallet(): Promise<WalletRecord | null> {
    const db = this.db;
    if (!db) throw new Error('Database not initialized');
    const wallet = await this.readActiveWallet().catch(async (error) => {
      console.warn('Reopening the wallet database:', error);
      this.reopening ??= this.reopen(db).finally(() => { this.reopening = null; });
      await this.reopening;
      return this.readActiveWallet();
    });
    return wallet ? this.hydrateMnemonic(wallet) : null;
  }

  private reopening: Promise<void> | null = null;

  private async reopen(broken: SQLite.SQLiteDatabase): Promise<void> {
    if (this.db !== broken) return;
    const db = await SQLite.openDatabaseAsync('rate_wallet.db', { useNewConnection: true });
    await db.execAsync('PRAGMA foreign_keys = ON');
    this.db = db;
  }

  private async readActiveWallet(): Promise<WalletRecord | null> {
    if (!this.db) throw new Error('Database not initialized');
    const wallet = await this.db.getFirstAsync<WalletRecord>(
      'SELECT * FROM wallets WHERE is_active = TRUE'
    );
    if (wallet) wallet.networks = await this.getWalletNetworks(wallet.id!);
    return wallet;
  }

  async getWallet(id: number): Promise<WalletRecord | null> {
    if (!this.db) throw new Error('Database not initialized');

    const wallet = await this.db.getFirstAsync<WalletRecord>(
      'SELECT * FROM wallets WHERE id = ?',
      [id]
    );

    if (wallet) {
      wallet.networks = await this.getWalletNetworks(wallet.id!);
      return this.hydrateMnemonic(wallet);
    }

    return null;
  }

  async getAllWallets(): Promise<WalletRecord[]> {
    if (!this.db) throw new Error('Database not initialized');

    const wallets = await this.db.getAllAsync<WalletRecord>(
      'SELECT * FROM wallets ORDER BY created_at DESC'
    );

    for (const wallet of wallets) {
      wallet.networks = await this.getWalletNetworks(wallet.id!);
      // List views never need the seed — keep it out of memory here.
      wallet.encrypted_mnemonic = undefined;
    }

    return wallets;
  }

  async setActiveWallet(walletId: number): Promise<void> {
    if (!this.db) throw new Error('Database not initialized');

    await this.db.runAsync('BEGIN TRANSACTION');
    try {
      await this.db.runAsync('UPDATE wallets SET is_active = FALSE');
      await this.db.runAsync('UPDATE wallets SET is_active = TRUE WHERE id = ?', [walletId]);
      await this.db.runAsync('COMMIT');
    } catch (error) {
      await this.db.runAsync('ROLLBACK');
      throw error;
    }
  }

  async deleteWallet(walletId: number): Promise<void> {
    if (!this.db) throw new Error('Database not initialized');
    await SecureStore.deleteItemAsync(phoneBrowserStorageKey(walletId));
    await this.db.runAsync('DELETE FROM wallets WHERE id = ?', [walletId]);
    // Also purge the seed from the secure enclave so nothing is left behind.
    await SecurityService.getInstance().deleteMnemonic(walletId);
  }

  // Network operations
  async addNetworkToWallet(walletId: number, network: Omit<NetworkConfig, 'id' | 'wallet_id'>): Promise<void> {
    if (!this.db) throw new Error('Database not initialized');

    await this.db.runAsync(
      `INSERT INTO wallet_networks (wallet_id, type, enabled, config)
       VALUES (?, ?, ?, ?)`,
      [
        walletId,
        network.type,
        network.enabled ? 1 : 0,
        network.config
      ]
    );
  }

  async getWalletNetworks(walletId: number): Promise<NetworkConfig[]> {
    if (!this.db) throw new Error('Database not initialized');

    const results = await this.db.getAllAsync<NetworkConfig>(
      'SELECT * FROM wallet_networks WHERE wallet_id = ?',
      [walletId]
    );

    return results.filter((row) => (NETWORK_TYPES as readonly string[]).includes(row.type));
  }

  async updateNetworkConfig(walletId: number, type: NetworkType, config: Partial<NetworkConfig>): Promise<void> {
    if (!this.db) throw new Error('Database not initialized');

    const updates: string[] = [];
    const values: any[] = [];

    if (config.enabled !== undefined) {
      updates.push('enabled = ?');
      values.push(config.enabled ? 1 : 0);
    }
    if (config.config !== undefined) {
      updates.push('config = ?');
      values.push(config.config);
    }

    if (updates.length === 0) return;

    values.push(walletId);
    values.push(type);

    await this.db.runAsync(
      `UPDATE wallet_networks SET ${updates.join(', ')} WHERE wallet_id = ? AND type = ?`,
      values
    );
  }

  // RGB Asset operations
  async upsertAsset(asset: Omit<AssetRecord, 'id'>): Promise<void> {
    if (!this.db) throw new Error('Database not initialized');

    await this.db.runAsync(
      `INSERT OR REPLACE INTO rgb_assets 
       (wallet_id, asset_id, ticker, name, precision, issued_supply, balance, last_updated)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        asset.wallet_id,
        asset.asset_id,
        asset.ticker,
        asset.name,
        asset.precision,
        asset.issued_supply,
        asset.balance,
        asset.last_updated
      ]
    );
  }

  async getAssetsByWallet(walletId: number): Promise<AssetRecord[]> {
    if (!this.db) throw new Error('Database not initialized');

    const results = await this.db.getAllAsync<AssetRecord>(
      'SELECT * FROM rgb_assets WHERE wallet_id = ? ORDER BY name',
      [walletId]
    );

    return results;
  }

  async updateAssetBalance(assetId: string, balance: number): Promise<void> {
    if (!this.db) throw new Error('Database not initialized');

    await this.db.runAsync(
      'UPDATE rgb_assets SET balance = ?, last_updated = ? WHERE asset_id = ?',
      [balance, Date.now(), assetId]
    );
  }

  // Transaction operations
  async addTransaction(transaction: Omit<TransactionRecord, 'id'>): Promise<number> {
    if (!this.db) throw new Error('Database not initialized');

    const result = await this.db.runAsync(
      `INSERT INTO transactions 
       (wallet_id, txid, type, amount, asset_id, address, status, timestamp, block_height, fee)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        transaction.wallet_id,
        transaction.txid,
        transaction.type,
        transaction.amount,
        transaction.asset_id || null,
        transaction.address,
        transaction.status,
        transaction.timestamp,
        transaction.block_height || null,
        transaction.fee || null
      ]
    );

    return result.lastInsertRowId;
  }

  async getTransactionsByWallet(walletId: number, limit: number = 50): Promise<TransactionRecord[]> {
    if (!this.db) throw new Error('Database not initialized');

    const results = await this.db.getAllAsync<TransactionRecord>(
      'SELECT * FROM transactions WHERE wallet_id = ? ORDER BY timestamp DESC LIMIT ?',
      [walletId, limit]
    );

    return results;
  }

  async updateTransactionStatus(txid: string, status: 'pending' | 'confirmed' | 'failed', blockHeight?: number): Promise<void> {
    if (!this.db) throw new Error('Database not initialized');

    await this.db.runAsync(
      'UPDATE transactions SET status = ?, block_height = ? WHERE txid = ?',
      [status, blockHeight || null, txid]
    );
  }

  async getTransaction(txid: string): Promise<TransactionRecord | null> {
    if (!this.db) throw new Error('Database not initialized');

    const result = await this.db.getFirstAsync<TransactionRecord>(
      'SELECT * FROM transactions WHERE txid = ?',
      [txid]
    );

    return result || null;
  }

  async getTransactionsByStatus(walletId: number, status: 'pending' | 'confirmed' | 'failed'): Promise<TransactionRecord[]> {
    if (!this.db) throw new Error('Database not initialized');

    const results = await this.db.getAllAsync<TransactionRecord>(
      'SELECT * FROM transactions WHERE wallet_id = ? AND status = ? ORDER BY timestamp DESC',
      [walletId, status]
    );

    return results;
  }

  async getTransactionsByAsset(walletId: number, assetId: string): Promise<TransactionRecord[]> {
    if (!this.db) throw new Error('Database not initialized');

    const results = await this.db.getAllAsync<TransactionRecord>(
      'SELECT * FROM transactions WHERE wallet_id = ? AND asset_id = ? ORDER BY timestamp DESC',
      [walletId, assetId]
    );

    return results;
  }

  async deleteTransaction(txid: string): Promise<void> {
    if (!this.db) throw new Error('Database not initialized');

    await this.db.runAsync(
      'DELETE FROM transactions WHERE txid = ?',
      [txid]
    );
  }

  async getRecentTransactions(walletId: number, days: number = 30): Promise<TransactionRecord[]> {
    if (!this.db) throw new Error('Database not initialized');

    const timestampCutoff = Date.now() - (days * 24 * 60 * 60 * 1000);
    
    const results = await this.db.getAllAsync<TransactionRecord>(
      'SELECT * FROM transactions WHERE wallet_id = ? AND timestamp >= ? ORDER BY timestamp DESC',
      [walletId, timestampCutoff]
    );

    return results;
  }

  // Settings operations
  async setSetting(key: string, value: string, encrypted: boolean = false): Promise<void> {
    if (!this.db) throw new Error('Database not initialized');

    // Fail closed: never store plaintext under an `encrypted = 1` flag.
    if (encrypted && !this.encryptionKey) {
      throw new Error(`Cannot store "${key}" encrypted: no encryption key is set`);
    }
    const finalValue = encrypted ? this.encrypt(value) : value;

    await this.db.runAsync(
      'INSERT OR REPLACE INTO app_settings (key, value, encrypted) VALUES (?, ?, ?)',
      [key, finalValue, encrypted ? 1 : 0]
    );
  }

  async getSetting(key: string): Promise<string | null> {
    if (!this.db) throw new Error('Database not initialized');

    const result = await this.db.getFirstAsync<AppSettings>(
      'SELECT * FROM app_settings WHERE key = ?',
      [key]
    );

    if (!result) return null;

    if (result.encrypted) {
      // Never hand ciphertext back as if it were the value.
      if (!this.encryptionKey) {
        throw new Error(`Cannot read "${key}": it is encrypted and no encryption key is set`);
      }
      return this.decrypt(result.value);
    }

    return result.value;
  }

  // Encryption utilities
  private async deriveEncryptionKey(pin: string): Promise<string> {
    // Get or create salt
    let salt = await SecureStore.getItemAsync('db_salt');
    if (!salt) {
      const newSalt = CryptoJS.lib.WordArray.random(16).toString();
      await SecureStore.setItemAsync('db_salt', newSalt);
      salt = newSalt;
    }

    // Derive key using PBKDF2
    const key = CryptoJS.PBKDF2(pin, salt, {
      keySize: 256 / 32,
      iterations: 10000
    });

    return key.toString();
  }

  private encrypt(text: string): string {
    if (!this.encryptionKey) throw new Error('Encryption key not set');

    const encrypted = CryptoJS.AES.encrypt(text, this.encryptionKey);
    return encrypted.toString();
  }

  private decrypt(encryptedText: string): string {
    if (!this.encryptionKey) throw new Error('Encryption key not set');

    const decrypted = CryptoJS.AES.decrypt(encryptedText, this.encryptionKey);
    return decrypted.toString(CryptoJS.enc.Utf8);
  }

  // Cleanup
  async closeDatabase(): Promise<void> {
    if (this.db) {
      await this.db.closeAsync();
      this.db = null;
    }
  }
}

export default DatabaseService;
