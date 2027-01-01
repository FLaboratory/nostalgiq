# NostalgIQ

Musikquiz im Browser: Alle hören gleichzeitig denselben Song und tippen Titel, Interpret und Jahr.

<p align="center">
  <img src="docs/lobby.png" width="230" alt="Lobby mit Jahrzehnten, Schwierigkeit und Songlisten" />
  <img src="docs/runde.png" width="230" alt="Raterunde mit Schallplatte und Eingabefeldern" />
  <img src="docs/aufloesung.png" width="230" alt="Auflösung mit Antworten und Punkten" />
</p>
<p align="center"><img src="docs/fernseher.png" width="700" alt="Ansicht für den Fernseher" /></p>

## Hosten

[compose.yaml](compose.yaml) herunterladen, `HOST_PASSWORD` in eine `.env` daneben schreiben, dann:

```
docker compose up -d
```

Das Spiel lauscht auf `127.0.0.1:3000` und braucht einen Reverse Proxy mit HTTPS:

- WebSockets und `X-Forwarded-For` durchreichen.
- `Referrer-Policy` nicht auf `no-referrer` setzen (YouTube-Fehler 153).
- Über eine Domain öffnen, nicht über eine IP-Adresse (YouTube-Fehler 150).
- Ein Neustart beendet alle Partien.

| Variable | Bedeutung |
| --- | --- |
| `HOST_PASSWORD` | Nötig, um Räume zu erstellen. Ohne Wert darf es jeder |
| `HOST_USERS` | Eigene Zugänge für weitere Hosts: `'Anna:Passwort,Ben:Passwort'`, je mindestens 8 Zeichen ohne Komma. Zum Entziehen den Eintrag löschen und neu starten |
| `GAME_LANGUAGE` | `de` (Standard) oder `en` |
| `MAX_PLAYERS` | Spieler je Raum, 1 bis 100, Standard 12 |
| `TRUST_PROXY` | `1` hinter einem Proxy, sonst weglassen |
| `PUBLIC_URL` | Adresse für Link und QR-Code, falls der Host `localhost` nutzt |
| `PORT` | Standard 3000 |
| `ALLOW_INDEXED` | `1` lässt als indiziert markierte Songs zu, nur für Erwachsene |
| `SUBSONIC_URL`, `SUBSONIC_USER`, `SUBSONIC_PASSWORD` | [Eigene Musik](#eigene-musik) |
| `YEAR_LOOKUP` | `0` schaltet die Jahressuche bei MusicBrainz ab |
| `YEAR_LOOKUP_CONTACT` | Kontakt für MusicBrainz, freiwillig |

## Spielen

1. Der Host erstellt einen Raum und teilt Link oder Raumcode.
2. Alle tippen auf "Bereit", der Host startet.

**Empfohlen: YouTube Premium oder ein Werbeblocker** auf jedem Gerät mit Ton.

- **Fernseher:** dort `/tv` öffnen und den Raumcode eingeben. Er zeigt das Spiel und gibt den Ton aus. Mehrere sind möglich.
- **App:** über "Als App installieren" auf der Startseite, auf dem iPhone über "Teilen" und "Zum Home-Bildschirm".

## Punkte

| Wertung | |
| --- | --- |
| Tempo (Standard) | 100 Punkte je richtigem Feld in den ersten 10 Sekunden (höchstens im ersten Drittel der Zeit), danach fallend bis 50. Jahr: 9 % Abzug je Jahr Abstand, ab 11 Jahren nichts |
| Nur der Beste | 1 Punkt je Feld für die früheste richtige Antwort, 2 für das exakte Jahr |
| Alle richtigen | wie oben, für jeden |

Kleine Tippfehler zählen. Ist die Zeit um, gilt das Getippte als abgegeben. In der Auflösung kann die Mehrheit Antworten umwerten, niemand aber die eigene.

## Songlisten

26 Listen. Quellen und Stände stehen in [lists.json](lists.json):

- [NostalgIQ_playlists](https://github.com/FLaboratory/NostalgIQ_playlists): eigene Listen, Schwierigkeit, Refrains und Korrekturen, im Image enthalten
- [andygruber/songseeker-hitster-playlists](https://github.com/andygruber/songseeker-hitster-playlists): Hitster-Listen, nicht im Image. Der Server lädt sie beim ersten Start von dort

Eigene Korrekturen: Datei nach `/app/overrides.json` einbinden.

```json
{
  "hitster-de.csv#12": { "title": "…", "artist": "…", "year": 1986, "url": "https://youtu.be/…" },
  "hitster-de.csv#13": { "skip": true }
}
```

Indizierte Songs werden mit `1` in der Spalte `Indexed` markiert. Derzeit ist keiner markiert, geprüft wurde das nicht.

## Eigene Musik

Playlisten von einem Subsonic- oder OpenSubsonic-Server, zum Beispiel Navidrome. Nur mit `HOST_PASSWORD`. Gilt auch für die Räume aus `HOST_USERS`. Der Musikserver
muss für alle Spieler per HTTPS erreichbar sein.

> - **Alle Mitspieler bekommen Zugang zum Musikserver** als der eingetragene Benutzer. Dafür einen eigenen Benutzer ohne
>   Adminrechte anlegen.
> - **Für die Inhalte ist der Betreiber verantwortlich.**

## Lizenz

[PolyForm Noncommercial 1.0.0](LICENSE): nur nicht kommerzielle Nutzung. Eigene Listen CC0, Hitster-Listen © 2024 Andreas
Gruber, MIT. Angeregt von [andygruber/songseeker](https://github.com/andygruber/songseeker). Keine Verbindung zu Hitster,
SongSeeker oder YouTube.
