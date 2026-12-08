# GAMING DAILY – 123edoa
**Your daily gaming intelligence.** È il tuo giornale personale sul mondo videoludico. Ogni giorno alle **15:30 (Europe/Rome)** raccoglie in automatico le novità e dà la priorità ai giochi della tua libreria Steam.

Tutto è gratuito: GitHub Actions esegue la raccolta, GitHub Pages ospita il sito e i dati sono salvati in file JSON nel repository. Il sistema funziona anche a computer spento.

---

## Come funziona

```
GitHub Actions (cron, ogni giorno 15:30 Roma)
   └─ scripts/collect.mjs
        1. Libreria Steam   → API (con chiave) → profilo pubblico → lista manuale → ultima copia salvata
        2. Steam News API   → giochi della libreria (prioritari) + giochi più famosi
        3. Feed RSS         → blog ufficiali (PlayStation, Xbox, Steam) + testate (PC Gamer, Eurogamer, …)
        4. Categoria, deduplica, unione con lo storico (120 giorni)
        5. Scrive data/news.json, data/library.json e data/status.json (esito ed errori)
   └─ commit dei dati nel repository (storico) → pubblicazione su GitHub Pages
index.html (un solo file) legge i JSON e mostra la dashboard
```

- **Niente notizie inventate.** Titolo e descrizione sono estratti dalla fonte originale e nessuna IA li riscrive. Ogni scheda ha il link alla fonte.
- **Niente duplicati.** Una notizia è considerata già vista se ha lo stesso ID Steam, lo stesso URL normalizzato oppure lo stesso titolo per lo stesso gioco. Tra due copie vince la fonte ufficiale.
- **Gestione errori.** Se una fonte non risponde, le altre vengono lette normalmente e il sito mostra l'avviso "aggiornamento parziale". Se tutte le fonti falliscono, le notizie precedenti restano, il sito mostra un banner rosso e GitHub ti manda un'email perché il workflow risulta fallito.
- **Nessuna chiave nel frontend.** La `STEAM_API_KEY` vive solo nei Secrets di GitHub e un test verifica che non finisca nei JSON pubblici.

## Struttura

| Percorso | Contenuto |
|---|---|
| `index.html` | Dashboard completa (HTML + CSS + JS in un solo file) |
| `.github/workflows/daily.yml` | Scheduler (cron), salvataggio dei dati e deploy su Pages |
| `scripts/collect.mjs` | Raccolta notizie |
| `scripts/lib/*.mjs` | Steam, RSS, categorie, storico, utilità |
| `scripts/should-run.mjs` | Gestione dell'ora legale e solare per le 15:30 italiane |
| `config/config.json` | Steam ID, giochi famosi, fonti RSS e limiti |
| `config/library-manual.json` | Lista di giochi di riserva se la libreria Steam non è leggibile |
| `data/*.json` | Notizie, libreria e stato (aggiornati dal bot) |
| `tests/` | Test automatici con dati finti, che non vengono pubblicati |

---

## Pubblicazione (circa 10 minuti)

### 1. Crea il repository
1. Su GitHub fai **New repository** con un nome a scelta, per esempio `gaming-daily`, e imposta la visibilità su **Public**. Con il piano gratuito GitHub Pages richiede un repository pubblico.
2. Carica **tutti** i file di questa cartella, compresa la cartella nascosta `.github`.
   - Da terminale:
     ```bash
     cd gaming-daily
     git init && git add . && git commit -m "Gaming Daily MVP"
     git branch -M main
     git remote add origin https://github.com/TUO-UTENTE/gaming-daily.git
     git push -u origin main
     ```
   - Senza terminale: usa **GitHub Desktop** (*Add local repository* → *Publish*). Il caricamento con trascinamento sul sito web può saltare la cartella `.github`, quindi dopo il caricamento controlla che sia presente.

### 2. Attiva i permessi e Pages
1. **Settings → Actions → General → Workflow permissions**: seleziona **Read and write permissions** e salva.
2. **Settings → Pages → Build and deployment → Source**: seleziona **GitHub Actions**.

### 3. Collega la libreria Steam (consigliato)
Senza questo passaggio il sito funziona lo stesso, ma mostra solo i giochi famosi e le notizie generali.

1. Crea una chiave gratuita su **https://steamcommunity.com/dev/apikey**. Come "Domain name" puoi scrivere `github.io`.
2. Su Steam vai su **Profilo → Modifica profilo → Impostazioni privacy** e imposta **Il mio profilo: Pubblico** e **Dettagli di gioco: Pubblico**. Se i dettagli di gioco sono privati, l'API restituisce una libreria vuota anche con la chiave.
3. Su GitHub vai su **Settings → Secrets and variables → Actions → New repository secret**:
   - Name: `STEAM_API_KEY`
   - Secret: la chiave copiata da Steam

**Alternativa senza chiave:** elenca i tuoi giochi in `config/library-manual.json`. L'appid è il numero nell'URL dello store, per esempio `store.steampowered.com/app/1086940` → `1086940`.
```json
{ "games": [ { "appid": 1086940, "name": "Baldur's Gate 3" }, { "appid": 730, "name": "Counter-Strike 2" } ] }
```

### 4. Prima esecuzione
**Actions → Gaming Daily – aggiornamento → Run workflow**. In 1–3 minuti il sito è online su:

```
https://TUO-UTENTE.github.io/gaming-daily/
```

Da quel momento l'aggiornamento parte da solo ogni giorno alle 15:30.

---

## Note importanti
- **Orario.** GitHub lavora in UTC e avvia i workflow pianificati con qualche minuto di ritardo, di solito tra 5 e 15 minuti e a volte di più nei momenti di carico. Per questo le notizie del giorno arrivano verso le 15:35–15:45. Il workflow ha due cron (13:30 e 14:30 UTC) e `should-run.mjs` fa partire solo quello che corrisponde alle 15:30 italiane, sia con l'ora legale sia con quella solare. Se vuoi le notizie pronte *entro* le 15:30, cambia il cron in `15 13` / `15 14` e `dailyRunTime` di conseguenza (e il controllo in `should-run.mjs` a 15:15).
- **Inattività.** GitHub sospende i workflow pianificati dei repository senza attività per 60 giorni. I commit giornalieri del bot dovrebbero evitarlo. Se dovesse succedere, ti arriva un'email e basta riattivarlo da **Actions**.
- **Quanti giochi della libreria.** Ogni giorno vengono interrogati su Steam News i 40 giochi più giocati o giocati di recente (`limits.maxLibraryGames`). Le notizie degli altri giochi della libreria vengono comunque riconosciute nei feed RSS. Per forzare dei giochi, aggiungi i loro appid a `pinnedAppIds`.
- **Fonti.** Aggiungi o rimuovi i feed in `config/config.json → rssSources`. Usa `type: "official"` per i blog ufficiali e `"press"` per le testate. Le notizie di stampa non collegate a un gioco noto vengono scartate per non riempire il feed di rumore.
- **Nuove notizie.** L'etichetta "Nuova" e il contatore indicano le notizie arrivate con l'ultimo aggiornamento riuscito.

## Uso in locale
```bash
npm install
npm test                                      # 10 test con dati finti
STEAM_API_KEY=xxxx npm run collect            # raccolta reale (serve internet)
npm run serve                                 # apri http://localhost:8080
```
Se apri `index.html` con un doppio clic (file://), il browser blocca la lettura dei JSON. Usa `npm run serve` oppure il sito pubblicato.

## Miglioramenti possibili
1. Notifiche (Telegram o email) con il riepilogo delle 15:30.
2. Riassunti generati da IA, chiaramente etichettati come tali e sempre con il link alla fonte.
3. Pulsanti "segui / nascondi gioco" salvati nel repository.
4. Fonti dedicate per i giochi fuori da Steam (Fortnite, LoL, Valorant) tramite i rispettivi canali ufficiali.
5. Feed RSS personale in uscita, generato da `news.json`.
