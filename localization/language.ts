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
  'Browser connection': 'Collegamento al browser',
  'Pair a browser': 'Collega un browser',
  'Approve RGB payments on this phone': 'Autorizza i pagamenti RGB da questo telefono',
  "Paired browser": "Browser collegato",
  "Disconnect browser": "Scollega il browser",
  "Keep the app open to review RGB payments. Each payment requires your passkey.": "Tieni aperta l’app per verificare i pagamenti RGB. Ogni pagamento richiede la tua passkey.",
  "In the KaleidoSwap extension, choose the phone wallet and scan its QR code. Your RGB wallet stays on this phone.": "Nell’estensione KaleidoSwap scegli il wallet sul telefono e scansiona il codice QR. Il wallet RGB resta su questo telefono.",
  "Browser requesting access": "Browser che richiede l’accesso",
  "Pair only a code shown by your own browser. This allows it to request RGB payments for you to review.": "Verifica che il codice sia quello mostrato nel tuo browser. Il browser potrà inviarti pagamenti RGB da autorizzare.",
  "Pair with passkey": "Collega con la passkey",
  "Scan another code": "Scansiona un altro codice",
  "Scan browser QR code": "Scansiona il QR del browser",
  "Open Scan from the wallet to pair your browser.": "Apri lo scanner dal wallet per collegare il browser.",
  "Scan the QR code shown by your KaleidoSwap browser extension.": "Scansiona il codice QR mostrato dall’estensione KaleidoSwap.",
  "Approve RGB payment": "Autorizza il pagamento RGB",
  "Site reported by your paired browser": "Sito indicato dal browser collegato",
  "Requested by": "Richiesto da",
  "KaleidoSwap browser extension": "Estensione KaleidoSwap",
  "Asset contract": "Contratto dell’asset",
  "Recipient": "Destinatario",
  "Amount": "Importo",
  "base units": "unità minime",
  "Bitcoin miner fee rate": "Commissione Bitcoin per vbyte",
  "Bitcoin sent with the asset": "Bitcoin inviati insieme all’asset",
  "Confirm with passkey": "Conferma con la passkey",
  "Decline payment": "Rifiuta il pagamento",
  "Scan a KaleidoSwap browser pairing code.": "Scansiona un codice di collegamento dell’estensione KaleidoSwap.",
  "Invalid browser pairing code.": "Il codice di collegamento del browser non è valido.",
  "Request expired or invalid. Create a new request.": "La richiesta è scaduta o non è valida. Creane una nuova.",
  "Open and unlock the paired wallet on the phone.": "Apri e sblocca il wallet sul telefono.",
  "Enable RGB on this phone for the active wallet.": "Attiva RGB su questo telefono per il wallet selezionato.",
  "Disconnect the current browser before pairing another one.": "Scollega il browser attuale prima di collegarne un altro.",
  "Disconnect the saved browser before pairing another one.": "Scollega il browser salvato prima di collegarne un altro.",
  "Browser connection failed.": "Collegamento al browser non riuscito.",
  "Invalid pairing invitation.": "Invito di collegamento non valido.",
  "Payment declined or expired on the phone.": "Pagamento rifiutato o scaduto sul telefono.",
  "Another passkey request is in progress.": "È già in corso una richiesta passkey.",
  "Enroll a wallet passkey before connecting the browser.": "Registra una passkey del wallet prima di collegare il browser.",
  "The wallet could not verify the passkey.": "Il wallet non è riuscito a verificare la passkey.",
  "Passkeys for browser payments are unavailable in this build.": "Questa versione dell’app non supporta le passkey per i pagamenti dal browser.",
  "Missing payment details.": "Mancano i dettagli del pagamento.",
  Wallet: 'Portafoglio', Activity: 'Attività', Contacts: 'Contatti', Agent: 'Agent', Scan: 'Scansiona',
  Settings: 'Impostazioni', 'Search settings': 'Cerca nelle impostazioni', Preferences: 'Preferenze',
  'Asset list settings': 'Impostazioni lista asset', 'Search assets': 'Cerca asset',
  'Visible assets': 'Asset visibili', 'Show asset': 'Mostra asset', 'All networks': 'Tutte le reti', Network: 'Rete',
  'No matching assets': 'Nessun asset corrispondente', 'No assets yet': 'Nessun asset', Done: 'Fatto',
  'Security & backup': 'Sicurezza e backup', Connections: 'Connessioni', More: 'Altro',
  Language: 'Lingua', 'System language': 'Lingua di sistema', 'App and Prismo voice': 'App e voce di Prismo',
  'Balance unit': 'Unità del saldo', 'Sats, BTC or local currency': 'Sats, BTC o valuta locale',
  'Payment sounds': 'Suoni dei pagamenti', 'Payment notifications': 'Notifiche dei pagamenti',
  Currency: 'Valuta', 'Used for fiat estimates': 'Per le stime in valuta locale',
  'Lightning address': 'Indirizzo Lightning', 'Profile, relays & keys': 'Profilo, relay e chiavi',
  'Models & privacy': 'Modelli e privacy', 'Personalize assistant': 'Personalizza assistente',
  'Agent wallet': 'Portafoglio Agent', 'Wallet connection': 'Connessione portafoglio',
  'Connected apps': 'App collegate', 'Manage WebRGB connections': 'Gestisci le connessioni WebRGB',
  'Create Utexo Mint invoice': 'Crea fattura per Utexo Mint',
  'Choose “Paste invoice” in Utexo Mint to receive on public Signet.': 'Scegli “Paste invoice” su Utexo Mint per ricevere su Signet pubblica.',
  'Select Signet in Settings → Advanced → RGB → This phone to receive from Utexo Mint.': 'Seleziona Signet in Impostazioni → Avanzate → RGB → Questo telefono per ricevere da Utexo Mint.',
  'Connect this app?': 'Collegare questa app?', 'Approve this request?': 'Approvare questa richiesta?',
  Approve: 'Approva', Decline: 'Rifiuta', Connect: 'Collega', Disconnect: 'Disconnetti',
  'The app supplies its own name. Check the Nostr public key before connecting.': 'Il nome è fornito dall’app. Verifica la chiave pubblica Nostr prima di collegarti.',
  'Scan NWC authorization QR': 'Scansiona QR di autorizzazione NWC', 'No WebRGB apps connected.': 'Nessuna app WebRGB collegata.',
  'Could not restore NWC connections.': 'Impossibile ripristinare le connessioni NWC.',
  'Could not disconnect this app. Try again.': 'Impossibile disconnettere questa app. Riprova.',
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
  'Choose RGB network': 'Scegli la rete RGB', Switch: 'Cambia',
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
  Build: 'Build', Copy: 'Copia', OK: 'OK',
  'Updates disabled (dev)': 'Aggiornamenti disattivati (dev)',
  'Updates disabled': 'Aggiornamenti disattivati',
  Embedded: 'Integrato',
  'Long-press to copy update details': 'Tieni premuto per copiare i dettagli dell’aggiornamento',
  'Update details copied': 'Dettagli aggiornamento copiati',
  'KaleidoSwap Wallet': 'KaleidoSwap Wallet',
  'A non-custodial Bitcoin & RGB wallet.': 'Un wallet Bitcoin e RGB non custodial.',
  Receive: 'Ricevi', Send: 'Invia', Swap: 'Scambia', Details: 'Dettagli', 'Hide details': 'Nascondi dettagli',
  'View All': 'Vedi tutti', 'Share receipt': 'Condividi ricevuta',
  'Hide balances': 'Nascondi saldi', 'Show balances': 'Mostra saldi',
};
export function translate(language: AppLanguage, text: string): string {
  if (language === 'en') return text;
  if (language === 'it') return prismoItalian[text] ?? italian[text] ?? text;
  return extraLocales[language as ExtraAppLanguage]?.[text] ?? text;
}
