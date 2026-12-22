import { prismoItalian } from './prismoItalian';
import { extraLocales, type ExtraAppLanguage } from './locales';
import { NativeModules, Platform } from 'react-native';
import { getStore } from '../store/storeProvider';

export const SUPPORTED_LANGUAGES = ['en', 'it', 'es', 'fr', 'de', 'pt', 'ja', 'ko', 'zh'] as const;
export type AppLanguage = (typeof SUPPORTED_LANGUAGES)[number];
export type LanguagePreference = AppLanguage | 'system';

export const LANGUAGE_LABELS: Record<AppLanguage, string> = {
  en: 'English',
  it: 'Italiano',
  es: 'Español',
  fr: 'Français',
  de: 'Deutsch',
  pt: 'Português',
  ja: '日本語',
  ko: '한국어',
  zh: '中文',
};

export const LANGUAGE_ENGLISH_NAMES: Record<AppLanguage, string> = {
  en: 'English',
  it: 'Italian',
  es: 'Spanish',
  fr: 'French',
  de: 'German',
  pt: 'Portuguese',
  ja: 'Japanese',
  ko: 'Korean',
  zh: 'Chinese',
};

export const LANGUAGE_OPTIONS: Array<{ id: AppLanguage; label: string }> = SUPPORTED_LANGUAGES.map((id) => ({
  id,
  label: LANGUAGE_LABELS[id],
}));

const SUPPORTED_LANGUAGE_SET = new Set<string>(SUPPORTED_LANGUAGES);

export function systemLocale(): string {
  try {
    const settings = NativeModules.SettingsManager?.settings;
    return (Platform.OS === 'ios' ? settings?.AppleLanguages?.[0] || settings?.AppleLocale : NativeModules.I18nManager?.localeIdentifier)
      || Intl.DateTimeFormat().resolvedOptions().locale || 'en';
  } catch { return 'en'; }
}
export function resolveAppLanguage(preference?: string, locale = systemLocale()): AppLanguage {
  const code = (!preference || preference === 'system' ? locale : preference).split(/[-_]/)[0].toLowerCase();
  return SUPPORTED_LANGUAGE_SET.has(code) ? (code as AppLanguage) : 'en';
}
export function getAppLanguage(): AppLanguage {
  try { return resolveAppLanguage(getStore().getState().settings?.language); }
  catch { return resolveAppLanguage('system'); }
}
const italian: Record<string, string> = {
  'Showing metadata from the asset list.': 'Metadati disponibili nell’elenco degli asset.',
  Wallet: 'Portafoglio', Activity: 'Attività', Contacts: 'Contatti', Agent: 'Agent', Scan: 'Scansiona',
  Settings: 'Impostazioni', 'Search settings': 'Cerca nelle impostazioni', Preferences: 'Preferenze',
  'Security & backup': 'Sicurezza e backup', Connections: 'Connessioni', More: 'Altro',
  Language: 'Lingua', 'System language': 'Lingua di sistema', 'App and Prismo voice': 'App e voce di Prismo',
  'Balance unit': 'Unità del saldo', 'Sats, BTC or local currency': 'Sats, BTC o valuta locale',
  'Payment sounds': 'Suoni dei pagamenti', 'Payment notifications': 'Notifiche dei pagamenti',
  Currency: 'Valuta', 'Used for fiat estimates': 'Per le stime in valuta locale',
  'Lightning address': 'Indirizzo Lightning', 'Profile, relays & keys': 'Profilo, relay e chiavi',
  'Models & privacy': 'Modelli e privacy', 'Personalize assistant': 'Personalizza assistente',
  'Agent wallet': 'Portafoglio Agent', 'Wallet connection': 'Connessione portafoglio',
  'Lightning wallet': 'Portafoglio Lightning', Security: 'Sicurezza', 'App lock': 'Blocco app',
  'Change PIN': 'Modifica PIN', 'Turn off PIN': 'Disattiva PIN', 'Set up PIN': 'Imposta PIN',
  'Auto-lock': 'Blocco automatico', 'View recovery phrase': 'Mostra frase di recupero',
  Restore: 'Ripristina', Backup: 'Backup', 'Node backup': 'Backup del nodo', 'Backup & recovery': 'Backup e ripristino', 'Assets & UTXOs': 'Asset e UTXO',
  'Network unavailable': 'Rete non disponibile', 'Managed on the node': 'Gestito sul nodo', 'Backup status unavailable offline': 'Stato non disponibile offline',
  'Checking cloud backup…': 'Verifica del backup cloud…', 'Backup status unavailable': 'Stato del backup non disponibile',
  'No cloud backup yet': 'Nessun backup cloud', 'Last cloud backup · {date}': 'Ultimo backup cloud · {date}',
  'Up to date · {date}': 'Aggiornato · {date}',
  'Connect your RGB wallet to view its assets and UTXOs.': 'Collega il wallet RGB per vedere asset e UTXO.',
  'Restore on a phone without RGB data for this wallet and network.': 'Ripristina su un telefono senza dati RGB per questo wallet e questa rete.',
  'Back up RGB assets and Lightning channels on the machine running your node. Ask its operator for the latest backup.':
    'Esegui il backup degli asset RGB e dei canali Lightning sulla macchina che ospita il nodo. Chiedi a chi lo gestisce quando è stato fatto l’ultimo backup.',
  'When you use an RGB node, its operator manages backups of its assets and Lightning channels.':
    'Se usi un nodo RGB, chi lo gestisce si occupa del backup degli asset e dei canali Lightning.',
  'Cloud backup': 'Backup cloud', 'Back up now': 'Esegui backup', 'Back up RGB data now': 'Esegui ora il backup dei dati RGB',
  'Export backup file': 'Esporta file di backup', 'Encrypted with your recovery phrase': 'Cifrato con la frase di recupero',
  'Restore from cloud': 'Ripristina dal cloud', 'Restore from a backup file': 'Ripristina da un file di backup',
  'A file you exported before': 'Un file che hai già esportato',
  'This wallet’s automatic backup on {network}': 'Backup automatico di questo wallet su {network}',
  'Backing up…': 'Backup in corso…', 'Last backup failed · {reason}': 'Ultimo backup non riuscito · {reason}',
  'Retries after the next change': 'Nuovo tentativo alla prossima modifica',
  'Changed since the last backup · backs up automatically': 'Modifiche dopo l’ultimo backup · backup automatico',
  'Backed up · {date}': 'Ultimo backup · {date}',
  'Backs up after every send and receive': 'Backup automatico dopo ogni invio e ricezione',
  'Connect the wallet on this phone to back up its data on {network}.': 'Collega il wallet su questo telefono per eseguire il backup dei suoi dati su {network}.',
  'RGB on this phone needs a newer app build.': 'Per usare RGB su questo telefono serve una versione più recente dell’app.',
  'RGB data backup': 'Backup dati RGB', 'Accounts & networks': 'Account e reti',
  '{account} account settings': 'Impostazioni account {account}', Advanced: 'Avanzate', 'Wallet tools': 'Strumenti del wallet',
  'Issue an asset': 'Emetti un asset', 'Remove failed transfers': 'Rimuovi trasferimenti falliti', 'Send all bitcoin': 'Invia tutti i bitcoin',
  'Which outputs hold assets, which are free, and creating more': 'Controlla le uscite libere e quelle con asset, oppure creane altre',
  'A new token or collectible': 'Un nuovo token o collezionabile', 'A new token': 'Un nuovo token',
  'Tidy the history: failed and expired transfers moved nothing': 'Rimuovi dalla cronologia i trasferimenti falliti e scaduti',
  'Empty the plain bitcoin to one address; assets stay': 'Invia il saldo bitcoin a un indirizzo. Gli asset RGB restano nel wallet',
  'RGB status': 'Stato RGB', 'Your node': 'Il tuo nodo', 'On your RGB node': 'Sul tuo nodo RGB',
  'Use defaults': 'Usa i valori predefiniti', 'Save and reconnect': 'Salva e riconnetti',
  'Share RGB diagnostics': 'Condividi diagnostica RGB', Diagnostics: 'Diagnostica',
  'Connection steps and errors, to share with support': 'Passaggi di connessione ed errori da condividere con l’assistenza',
  'Separate balances and backups for each network': 'Ogni rete ha saldi e backup separati',
  'Choose RGB network': 'Scegli la rete RGB', Switch: 'Cambia', Disconnect: 'Disconnetti',
  'Your RGB data stays on this phone': 'I dati RGB restano su questo telefono',
  'This phone': 'Questo telefono', 'On this phone': 'Su questo telefono', 'RGB node': 'Nodo RGB', 'RGB assets': 'Asset RGB',
  'This phone is set up for {network} but isn’t connected.': 'Questo telefono è configurato per {network} ed è disconnesso.',
  'Choose where to connect your RGB wallet.': 'Scegli dove collegare il tuo wallet RGB.',
  'Manage RGB node': 'Gestisci nodo RGB', 'Connect an RGB node': 'Collega un nodo RGB',
  'Contract ID': 'ID contratto', 'Copy contract ID': 'Copia ID contratto', Available: 'Disponibile', Total: 'Totale',
  Schema: 'Schema', Decimals: 'Decimali', 'Issued supply': 'Quantità emessa',
  'Reading contract metadata…': 'Lettura dei metadati del contratto…',
  'Couldn’t read additional contract metadata. Reopen the asset to retry.': 'Impossibile leggere i metadati aggiuntivi del contratto. Riapri l’asset per riprovare.',
  'Asset metadata (JSON)': 'Metadati dell’asset (JSON)', 'Copy asset metadata': 'Copia metadati dell’asset',
  'Couldn’t read assets from this wallet.': 'Impossibile leggere gli asset di questo wallet.',
  'Reading wallet assets': 'Lettura degli asset del wallet', 'No RGB assets in this wallet': 'Nessun asset RGB in questo wallet',
  'Refresh assets': 'Aggiorna asset', 'Wallet assets': 'Asset del wallet',
  'Token (NIA)': 'Token (NIA)', 'Collectible (CFA)': 'Collezionabile (CFA)', 'Unique collectible (UDA)': 'Collezionabile unico (UDA)',
  'Inflatable token (IFA)': 'Token con offerta espandibile (IFA)',
  'On-chain Bitcoin and RGB assets': 'Bitcoin e asset RGB on-chain',
  'Connect your RGB Lightning node to view its assets.': 'Collega il tuo nodo RGB Lightning per visualizzarne gli asset.',
  'Account connection': 'Connessione dell’account', 'On-chain assets use the wallet on this phone.': 'Gli asset on-chain usano il wallet su questo telefono.',
  'Connecting a node moves RGB operations to that node. Your on-device assets stay on this phone.':
    'Quando colleghi un nodo, le operazioni RGB passano al nodo. Gli asset del wallet locale restano sul telefono.',
  'Indexer (Esplora)': 'Indicizzatore (Esplora)', 'RGB proxy': 'Proxy RGB',
  'Supplies Bitcoin transactions and confirmations for RGB anchors.': 'Fornisce le transazioni Bitcoin e le conferme degli ancoraggi RGB.',
  'Your RGB invoices include this endpoint so senders can deliver consignments.': 'Le tue fatture RGB includono questo endpoint per la consegna dei consignment da parte del mittente.',
  'Wallet library': 'Libreria del wallet', 'Wallet backend': 'Backend del wallet', 'Wallet schemas': 'Schemi del wallet',
  'Client-side validation': 'Validazione lato client', 'Contract data': 'Dati del contratto',
  'Private app storage on this phone': 'Archivio privato dell’app su questo telefono',
  'rgb-lib · version unavailable': 'rgb-lib · versione non disponibile',
  'This phone checks the contract history in each consignment against its Bitcoin anchors. The RGB proxy delivers consignments between wallets.':
    'Il telefono verifica la cronologia del contratto in ogni consignment rispetto agli ancoraggi su Bitcoin. Il proxy RGB trasmette i consignment tra i wallet.',
  'Your RGB node checks each consignment against the contract rules and Bitcoin anchors, keeps the contract history and reports asset balances to this phone.':
    'Il tuo nodo RGB verifica ogni consignment rispetto alle regole del contratto e agli ancoraggi su Bitcoin, conserva la cronologia del contratto e comunica al telefono i saldi degli asset.',
  Connection: 'Connessione', 'Indexer and RGB proxy': 'Indicizzatore e proxy RGB', 'Configured on your node': 'Configurati sul tuo nodo',
  'Nostr relays': 'Relay Nostr', 'Node public key': 'Chiave pubblica del nodo', 'Media upload limit': 'Limite di caricamento dei media',
  'Node details unavailable. Reopen to retry.': 'Dettagli del nodo non disponibili. Riapri per riprovare.', 'Reading node details…': 'Lettura dei dettagli del nodo…',
  Connected: 'Connesso', 'Not connected': 'Non connesso', 'Connecting...': 'Connessione…', Off: 'Disattivato', Error: 'Errore',
  'Interface detail': 'Dettagli interfaccia', 'Display detail': 'Livello di dettaglio',
  'Remove from this device': 'Rimuovi da questo dispositivo', Cancel: 'Annulla', Save: 'Salva',
  'Export voice diagnostics': 'Esporta diagnostica vocale', 'Voice details & retry': 'Dettagli voce e riprova',
  'Generating voice…': 'Generazione della voce…',
  Labs: 'Labs', 'Experimental features you can turn on': 'Funzioni sperimentali da attivare',
  'Experimental features are still being tested. Turn one on to try it; your funds stay in their accounts whether it is on or off.':
    'Le funzioni sperimentali sono ancora in prova. Attivane una per provarla: i tuoi fondi restano nei loro account, che sia attiva o no.',
  'Development build: every feature starts on.': 'Build di sviluppo: tutte le funzioni partono attive.',
  'Arkade account': 'Account Arkade', 'Low-fee off-chain bitcoin on Ark': 'Bitcoin off-chain a basse commissioni su Ark',
  'On-device assistant for chat and voice': 'Assistente sul dispositivo per chat e voce',
  'Contacts and chat': 'Contatti e chat', 'Pay and message your Nostr contacts': 'Paga e scrivi ai tuoi contatti Nostr',
  'Places to pay': 'Dove pagare', 'Nearby businesses accepting bitcoin': 'Attività vicine che accettano bitcoin',
  'Wallet connections': 'Connessioni portafoglio', 'Connect an NWC wallet to this app': 'Collega un portafoglio NWC a questa app',
  'RGB Lightning node': 'Nodo RGB Lightning', 'Use your own RGB Lightning node': 'Usa il tuo nodo RGB Lightning',
  'Turn on RGB Lightning node in Settings → Labs to connect one.': 'Attiva Nodo RGB Lightning in Impostazioni → Labs per collegarne uno.',
  'Send crash reports': 'Invia report dei crash',
  'Crash details help us fix bugs. Never balances, addresses, keys or your recovery phrase.': 'I dettagli dei crash ci aiutano a correggere i bug. Mai saldi, indirizzi, chiavi o la frase di recupero.',
  'Lightning channels': 'Canali Lightning', 'Open channels with a liquidity provider': 'Apri canali con un fornitore di liquidità',
  'Loading voice · first use may take a few minutes': 'Caricamento voce · il primo avvio può richiedere alcuni minuti',
  'Cloud has a newer backup from another device · choose which to keep': 'Il cloud ha un backup più recente da un altro dispositivo · scegli quale tenere',
  'The cloud holds a newer RGB backup from another device. Choose whether to restore it or overwrite it with this phone.':
    'Il cloud contiene un backup RGB più recente da un altro dispositivo. Scegli se ripristinarlo o sovrascriverlo con questo telefono.',
  'Restore newer cloud backup': 'Ripristina il backup cloud più recente',
  'Restore cloud': 'Ripristina cloud',
  'Overwrite cloud backup with this phone': 'Sovrascrivi il backup cloud con questo telefono',
  'Overwrite cloud': 'Sovrascrivi cloud',
  'Local encrypted copies': 'Copie locali cifrate',
  'RGB wallet repaired and synced.': 'Wallet RGB riparato e sincronizzato.',
  'Repair wallet': 'Ripara wallet',
  'Re-sync UTXOs, transfers and local RGB state': 'Risincronizza UTXO, trasferimenti e stato RGB locale',
  'Repairing…': 'Riparazione…',
  'Advanced mode': 'Modalità avanzata',
  'Show networks, filters, collectibles and extra layers': 'Mostra reti, filtri, collezionabili e layer aggiuntivi',
  'KaleidoSwap maker swaps': 'Swap maker KaleidoSwap',
  'Cross-layer BTC & RGB swaps via Maker v2': 'Swap BTC e RGB tra layer via Maker v2',
  Assets: 'Asset', Collectibles: 'Collezionabili', Simple: 'Semplice',
  'How much detail the app shows': 'Quanto dettaglio mostra l’app', About: 'Informazioni',
  Receive: 'Ricevi', Send: 'Invia', Swap: 'Scambia', Details: 'Dettagli', 'Hide details': 'Nascondi dettagli',
  'View All': 'Vedi tutti', 'No assets yet': 'Nessun asset ancora', Done: 'Fatto', 'Share receipt': 'Condividi ricevuta',
  'Hide balances': 'Nascondi saldi', 'Show balances': 'Mostra saldi',
};
export function translate(language: AppLanguage, text: string): string {
  if (language === 'en') return text;
  if (language === 'it') return prismoItalian[text] ?? italian[text] ?? text;
  return extraLocales[language as ExtraAppLanguage]?.[text] ?? text;
}
