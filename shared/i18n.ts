export const LANGUAGES = ["de", "en"] as const;
export type Language = (typeof LANGUAGES)[number];

/** Der deutsche Text ist der Schlüssel. Fehlt hier einer, meldet es die Typprüfung, bei index.html der Test. */
export const EN = {
  // index.html
  "Verbindung unterbrochen, verbinde neu …": "Connection lost, reconnecting …",
  Verlassen: "Leave",
  Punktestand: "Scores",
  "Ton einschalten": "Turn on sound",
  Musikquiz: "Music quiz",
  "Alle hören denselben Song. Wer erkennt ihn zuerst?": "Everyone hears the same song. Who gets it first?",
  "Dein Name": "Your name",
  Raumcode: "Room code",
  "nur zum Beitreten": "only to join a room",
  "Host-Passwort": "Host password",
  "Raum erstellen": "Create room",
  "Als App installieren": "Install as an app",
  "QR-Code zum Beitreten": "QR code to join",
  "Mitspieler scannen den Code oder öffnen den Link:": "Other players scan the code or open the link:",
  "Link zum Raum": "Link to the room",
  "Link kopieren": "Copy link",
  Spieler: "Players",
  Bereit: "Ready",
  "Spiel starten": "Start game",
  Einstellungen: "Settings",
  Runden: "Rounds",
  "Antwortzeit (s)": "Answer time (s)",
  "Abgefragte Felder": "What to guess",
  Titel: "Title",
  Interpret: "Artist",
  Jahr: "Year",
  Ton: "Sound",
  "Alle Geräte": "All devices",
  "Nur Fernseher, sonst Host": "TVs only, otherwise host",
  "Nur ein Gerät: erster Fernseher oder Host": "One device only: first TV or host",
  Wertung: "Scoring",
  "Tempo: schneller bringt mehr Punkte": "Speed: faster scores more points",
  "Nur der Beste punktet": "Only the best answer scores",
  "Alle richtigen Antworten punkten": "Every correct answer scores",
  "Startstelle im Song": "Where the song starts",
  Zufällig: "Random",
  "Fest nach 50 Sekunden": "Always at 50 seconds",
  "Refrain, wenn bekannt": "Chorus, if known",
  Songlisten: "Song lists",
  Jahrzehnte: "Decades",
  Schwierigkeit: "Difficulty",
  "Kennt doch jeder": "Everyone knows it",
  Liebhaber: "Music lovers",
  "Genre-Kenner": "Genre experts",
  "bis 1959": "up to 1959",
  "60er": "60s",
  "70er": "70s",
  "80er": "80s",
  "90er": "90s",
  "2000er": "2000s",
  "2010er": "2010s",
  "2020er": "2020s",
  Abgeben: "Submit",
  "Ohne Warten starten": "Start without waiting",
  Antworten: "Answers",
  Siegerehrung: "Final ranking",
  "Nochmal spielen": "Play again",
  Lautstärke: "Volume",
  Quellcode: "Source code",
  Lizenzen: "Licences",
  ", nur für": ", for",
  "nicht kommerzielle Nutzung": "non-commercial use only",

  // client
  Fernseher: "TV",
  "{count} Fernseher": "{count} TVs",
  "Fernseher verbinden": "Connect TV",
  "steht beim Host in der Lobby": "shown in the host's lobby",
  "Mit Fernseher: dort {link} öffnen und den Raumcode eingeben.": "With a TV: open {link} on it and enter the room code.",
  "Gleich geht es los. Der Host startet das Spiel.": "Almost there. The host starts the game.",
  "Es sind schon genug Fernseher verbunden.": "Enough TVs are connected already.",
  "Keine Verbindung zum Server.": "No connection to the server.",
  "Der Server antwortet nicht.": "The server is not responding.",
  "Diesen Raum oder deinen Platz darin gibt es nicht mehr.": "This room or your seat in it no longer exists.",
  "Diese Sitzung läuft jetzt in einem anderen Tab. Zum Zurückholen neu laden.":
    "This session is now running in another tab. Reload to take it back.",
  "YouTube meldet Fehler {code}.": "YouTube reports error {code}.",
  "YouTube ist nicht erreichbar.": "YouTube cannot be reached.",
  "Der YouTube-Player antwortet nicht.": "The YouTube player is not responding.",
  Beitreten: "Join",
  "Über eine IP-Adresse spielt YouTube viele Songs nicht ab. Öffne auf diesem Gerät stattdessen {link}":
    "YouTube refuses to play many songs on an IP address. On this device, open {link} instead",
  "Über eine IP-Adresse spielt YouTube viele Songs nicht ab. Öffne das Spiel über die Domain des Servers.":
    "YouTube refuses to play many songs on an IP address. Open the game using the server's domain.",
  "Link kopiert.": "Link copied.",
  "Wähle mindestens eine Songliste.": "Choose at least one song list.",
  "Wähle mindestens eine Schwierigkeit.": "Choose at least one difficulty.",
  "Wähle mindestens ein Jahrzehnt.": "Choose at least one decade.",
  "{n} Songs zur Auswahl": "{n} songs to choose from",
  "Wähle mindestens ein Feld.": "Choose at least one thing to guess.",
  "Raum verlassen? Deine Punkte gehen verloren.": "Leave the room? You will lose your points.",
  "Runde {number} von {rounds}": "Round {number} of {rounds}",
  "hat abgegeben": "has submitted",
  "Der Host kann eine neue Partie starten.": "The host can start a new game.",
  "{n} Punkt": "{n} point",
  "{n} Punkte": "{n} points",
  getrennt: "disconnected",
  "Doch nicht bereit": "Not ready after all",
  "Player wird geladen …": "Loading player …",
  "Noch nicht bereit: {names}": "Not ready yet: {names}",
  "Alle bereit. Der Host kann starten.": "Everyone is ready. The host can start.",
  "Du kannst allein starten oder auf Mitspieler warten.": "You can start alone or wait for others to join.",
  "Abgegeben ✓": "Submitted ✓",
  "Du spielst ab der nächsten Runde mit.": "You will join in from the next round.",
  "Warte auf die anderen …": "Waiting for the others …",
  "Der Song lädt noch bei: {names}": "The song is still loading for: {names}",
  "{field} von {name}: richtig, {n} Stimme": "{field} by {name}: right, {n} vote",
  "{field} von {name}: richtig, {n} Stimmen": "{field} by {name}: right, {n} votes",
  "{field} von {name}: falsch, {n} Stimme": "{field} by {name}: wrong, {n} vote",
  "{field} von {name}: falsch, {n} Stimmen": "{field} by {name}: wrong, {n} votes",
  "nach {n} s": "after {n} s",
  "{n} Jahr daneben": "{n} year off",
  "{n} Jahre daneben": "{n} years off",
  "Nächste Runde": "Next round",
  "Runde abbrechen": "Cancel round",
  "Runde abbrechen? Alle kommen zurück in die Lobby, die Punkte verfallen.": "Cancel the round? Everyone returns to the lobby and points are lost.",
  "Der Host hat die Runde abgebrochen.": "The host canceled the round.",
  "Zur Siegerehrung": "Final ranking",
  "Stimmt mit ✓ und ✗ über die Antworten der anderen ab. Die Mehrheit entscheidet, bei Gleichstand der Host.":
    "Vote with ✓ and ✗ on the other players' answers. The majority decides, the host breaks ties.",
  "Über deine eigene Antwort entscheiden die anderen.": "The other players decide on your own answer.",
  "Der Host startet die nächste Runde.": "The host starts the next round.",
  "Song wird geladen …": "Loading song …",

  // server
  "Eigene: {name}": "Own: {name}",
  "Ungültige Eingabe.": "Invalid input.",
  "Der Name braucht 1 bis {max} Zeichen.": "The name must have 1 to {max} characters.",
  "Der Server ist voll. Versuche es später noch einmal.": "The server is full. Try again later.",
  "Zu viele Versuche. Warte eine Minute.": "Too many attempts. Wait a minute.",
  "Zu viele Anfragen.": "Too many requests.",
  "Interner Fehler.": "Internal error.",
  "Diesen Raum gibt es nicht.": "This room does not exist.",
  "Du bist schon in einem Raum.": "You are already in a room.",
  "Das Host-Passwort stimmt nicht.": "The host password is wrong.",
  "Der Raum ist voll.": "The room is full.",
  "Dieser Name ist schon vergeben.": "This name is already taken.",
  "{name} ist jetzt Host.": "{name} is now the host.",
  "Das darf nur der Host.": "Only the host can do that.",
  "Das geht gerade nicht.": "That is not possible right now.",
  "Unbekannte Songliste.": "Unknown song list.",
  "Es sind noch nicht alle bereit.": "Not everyone is ready yet.",
  "Nur noch {left} ungespielte Songs. Wähle mehr Listen, Jahrzehnte oder Schwierigkeiten oder weniger Runden.":
    "Only {left} unplayed songs left. Choose more lists, decades or difficulties, or fewer rounds.",
  "Es sind keine ungespielten Songs mehr übrig.": "There are no unplayed songs left.",
  "Noch kein Gerät hat den Song geladen.": "No device has loaded the song yet.",
  "Mehrere Songs ließen sich nicht abspielen. Prüft die Verbindung zu YouTube.":
    "Several songs could not be played. Check your connection to YouTube.",
  "Song nicht abspielbar, es kommt ein anderer.": "This song cannot be played, here comes another one.",
  "Die Runde läuft nicht mehr.": "The round is already over.",
  "Du hast schon abgegeben.": "You have already submitted.",
  "Diese Antwort gibt es nicht.": "This answer does not exist.",
} as const;
export type Text = keyof typeof EN;

let language: Language = "de";
export const setLanguage = (next: Language): void => void (language = next);

/** Übersetzt einen Text in die eingestellte Sprache und füllt {platzhalter}. */
export function t(text: Text, values: Record<string, string | number> = {}): string {
  return (language === "en" ? EN[text] : text).replace(/\{(\w+)\}/g, (_, name: string) => String(values[name]));
}

/** Übersetzt die Texte und Beschriftungen von index.html. */
export function translatePage(html: string): string {
  const swap = (text: string) => (text in EN ? t(text as Text) : text);
  return html
    .replace(/<html lang="\w+">/, `<html lang="${language}">`)
    .replace(/>(\s*)([^<>]*[^<>\s])(\s*)</g, (_, before: string, text: string, after: string) => `>${before}${swap(text)}${after}<`)
    .replace(/(placeholder|aria-label)="([^"]*)"/g, (_, name: string, text: string) => `${name}="${swap(text)}"`);
}

/** Die Namen der Songlisten sind Daten, nur das Land ist deutsch. */
export const listName = (name: string): string => (language === "en" ? name.replace(/^Hitster: Deutschland/, "Hitster: Germany").replace(/^Welthits$/, "World hits") : name);
