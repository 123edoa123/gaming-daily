# 🎮 GAMING DAILY
### Your daily gaming intelligence

Questo è il mio giornale personale sul mondo dei videogiochi. Ogni giorno alle **15:30** raccoglie da solo le novità più importanti, come patch, DLC, eventi, hotfix, manutenzioni dei server e nuove uscite. Le prime notizie che vedo sono quelle dei giochi che ho nella mia libreria Steam.

L'ho costruito perché ero stanco di saltare tra Steam, i blog degli sviluppatori e i siti di notizie per capire cosa fosse cambiato nei giochi a cui gioco. Adesso apro una pagina e trovo tutto lì.

---

## ✨ Cosa fa
- **Si aggiorna da solo** ogni giorno alle 15:30, anche quando il mio PC è spento.
- **Parte dalla mia libreria Steam:** le notizie dei miei giochi vengono prima delle altre.
- **Usa solo fonti vere:** Steam News, i blog ufficiali di PlayStation, Xbox e Steam, e testate come PC Gamer, Eurogamer, VGC, GameSpot e Multiplayer.it. Ogni notizia ha il link alla fonte originale.
- **Divide le notizie per categoria:** patch, hotfix e bilanciamenti, DLC, eventi e stagioni, multiplayer, annunci e uscite, server e manutenzioni.
- **Ha filtri e ricerca:** per gioco, per categoria, solo la mia libreria, solo le notizie nuove, solo le fonti ufficiali.
- **Non duplica e non dimentica:** se una notizia arriva da più fonti la tengo una volta sola, e lo storico resta per 120 giorni.
- **Segnala i problemi:** se una fonte non risponde lo vedo subito nella scheda *Stato*.
- **Ha una pagina Offerte Steam:** solo i giochi in sconto, con filtri per sconto e prezzo, ordinamento, scadenza dell'offerta e l'indicazione di quelli che ho già.
- **Ha una pagina TikTok:** tutti i miei video, da guardare lì o su TikTok, e il tasto per seguirmi. I più recenti compaiono da soli nel riquadro ufficiale di TikTok.
- **Funziona ovunque:** PC, tablet e smartphone, in dark mode.

## 🛠️ Come l'ho fatto
| Parte | Tecnologia |
|---|---|
| Sito | Una sola pagina in HTML, CSS e JavaScript |
| Raccolta notizie | Script Node.js con Steam Web API, Steam News API e feed RSS |
| Aggiornamento automatico | GitHub Actions, con un cron che parte alle 15:30 ora italiana sia con l'ora legale sia con quella solare |
| Dati | File JSON salvati nel repository, che fanno anche da storico |
| Hosting | GitHub Pages |

Tutto è gratuito e non serve nessun server.

## 📁 Struttura
```
index.html              → la dashboard
scripts/collect.mjs     → raccoglie e organizza le notizie
scripts/deals.mjs       → raccoglie le offerte di Steam
scripts/tiktok.mjs      → aggiorna l'elenco dei miei video TikTok (solo i link)
offerte.html          → pagina delle offerte Steam
tiktok.html           → pagina dei miei video TikTok
scripts/lib/            → Steam, RSS, categorie, storico
config/config.json      → fonti, giochi seguiti, impostazioni
data/                   → notizie, libreria e stato (aggiornati ogni giorno)
.github/workflows/      → l'aggiornamento automatico
tests/                  → test automatici
```

## 🧪 Provarlo in locale
```bash
npm install
npm test          # esegue i test
npm run collect   # fa una raccolta (serve STEAM_API_KEY per la libreria)
npm run serve     # apre il sito su http://localhost:8080
```

## 🚀 Idee per il futuro
- Notifica su Telegram con il riepilogo delle 15:30
- Pulsanti per seguire o nascondere singoli giochi
- Fonti dedicate per Fortnite, League of Legends e Valorant

---

© 2026 **123edoa** · Tutti i diritti riservati. Vedi [LICENSE](LICENSE).
Le notizie appartengono alle rispettive fonti. Progetto non affiliato a Valve o Steam.
