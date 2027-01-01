import QRCode from "qrcode";
import { io } from "socket.io-client";
import { setLanguage, t, type Language } from "../shared/i18n.ts";
import {
  type AwardKind,
  DECADES,
  FIELDS,
  LEVELS,
  hasAudio,
  type Answer,
  type Decade,
  type Level,
  type Field,
  type Reply,
  type RoomState,
  type ServerConfig,
  type Session,
  type Settings,
} from "../shared/protocol.ts";
import { MixedProvider } from "./audio/mixed.ts";
import { Playback } from "./playback.ts";
import { Clock } from "./sync.ts";


const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const input = (id: string) => $<HTMLInputElement>(id);
/** Text landet immer als Textknoten im Dokument, nie als HTML. */
function el(tag: string, text = "", className = ""): HTMLElement {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = className;
  return node;
}
const checkedValues = (id: string) =>
  [...$(id).querySelectorAll<HTMLInputElement>("input:checked")].map((box) => box.value);

// Der Server trägt die eingestellte Sprache in die Seite ein.
setLanguage(document.documentElement.lang as Language);
const LABELS: Record<Field, string> = { title: t("Titel"), artist: t("Interpret"), year: t("Jahr") };
const params = new URLSearchParams(location.search);
/** Diese Seite ist die Anzeige auf dem Fernseher: Sie spielt nicht mit. */
const tv = /^\/tv\/?$/.test(location.pathname);
document.documentElement.classList.toggle("tv", tv);
const socket = io();
const clock = new Clock();
let state: RoomState | null = null;
let session: Session | null = null;
let shownRound = 0;

// --- Verbindung ----------------------------------------------------------------

let seated = false;
let queued: (() => void)[] = [];

async function request<T = object>(event: string, payload: object = {}, timeout = 5000): Promise<T | null> {
  if (!socket.connected) {
    toast(t("Keine Verbindung zum Server."));
    return null;
  }
  const reply = (await socket.timeout(timeout).emitWithAck(event, payload).catch(() => null)) as Reply<T> | null;
  if (reply?.ok) return reply;
  toast(reply?.error ?? t("Der Server antwortet nicht."));
  return null;
}

/** Meldungen des Players: warten nach einem Abbruch, bis der Platz im Raum wieder steht. */
function report(event: string, payload: object): void {
  const send = () => void socket.emit(event, payload);
  if (seated) send();
  else queued.push(send);
}

const syncClock = () =>
  clock
    .sync(async () => ((await socket.timeout(3000).emitWithAck("time")) as { time: number }).time)
    .catch(() => console.warn("Uhrenabgleich fehlgeschlagen"));

const storageKey = (code: string) => `nostalgiq${tv ? "-tv" : ""}:${code}`;

function enter(next: Session): void {
  session = next;
  localStorage.setItem(storageKey(next.code), next.token);
  params.set("raum", next.code);
  history.replaceState(null, "", `?${params}`);
  seated = true;
  for (const send of queued.splice(0)) send();
  renderInvite(next);
  buildLists(next);
  render();
  if (!mounting) {
    mounting = true;
    playback
      .mount($("player"))
      // Das Verbinden war schon ein Klick, der Browser erlaubt danach Ton.
      .then(() => void (tv && playback.unlock()))
      .catch((error: Error) => {
        mountFailed = true;
        toast(error.message);
      })
      .finally(render);
  }
}
let mounting = false;
/** Ohne Player darf man trotzdem mitspielen, etwa mit dem Ton eines anderen Geräts. */
let mountFailed = false;

function goHome(): void {
  if (session) localStorage.removeItem(storageKey(session.code));
  session = null;
  state = null;
  playback.update(null);
  seated = false;
  queued = [];
  params.delete("raum");
  history.replaceState(null, "", params.size ? `?${params}` : location.pathname);
  input("code").value = "";
  labelJoin();
  render();
}

socket.on("connect", async () => {
  $("offline").hidden = true;
  void syncClock();
  if (tv) {
    if (!session) return;
    const next = await request<Session>("watch", { code: session.code, token: session.token });
    if (next) enter(next);
    else goHome();
    return;
  }
  const code = session?.code ?? params.get("raum")?.toUpperCase();
  const token = session?.token ?? (code && localStorage.getItem(storageKey(code)));
  if (!code || !token) return;
  const next = await request<Session | { gone: true }>("rejoin", { code, token });
  if (!next) {
    // Keine Antwort heißt nicht, dass der Platz weg ist.
    setTimeout(() => socket.disconnect().connect(), 2000);
  } else if (!("gone" in next)) {
    enter(next);
    if (state?.phase === "lobby" && !playback.unlocked) void request("ready", { ready: false });
    sendDraft();
  } else {
    toast(t("Diesen Raum oder deinen Platz darin gibt es nicht mehr."));
    localStorage.removeItem(storageKey(code));
    if (session) goHome();
  }
});
socket.on("disconnect", (reason) => {
  seated = false;
  if (reason !== "io server disconnect") $("offline").hidden = false;
});
socket.on("state", (next: RoomState) => {
  state = next;
  playback.update(next.paused || ["lobby", "finished"].includes(next.phase) ? null : next.round, {
    audio: hasAudio(next, next.you),
    reveal: next.phase === "reveal",
  });
  render();
});
socket.on("notice", (text: string) => toast(text));
socket.on("replaced", () => {
  playback.update(null);
  $("offline").textContent = t("Diese Sitzung läuft jetzt in einem anderen Tab. Zum Zurückholen neu laden.");
  $("offline").hidden = false;
});
setInterval(() => document.visibilityState === "visible" && socket.connected && syncClock(), 20_000);
document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && socket.connected && syncClock());

// --- Wiedergabe ------------------------------------------------------------------

const provider = new MixedProvider();
const playback = new Playback(provider, clock, {
  loaded: (roundId, duration) => report("loaded", { roundId, duration }),
  ready: (roundId) => report("mediaReady", { roundId }),
  error: (roundId, code) => {
    // Fehler 5 (Player gestört) ersetzt den Song nur, solange er noch bei niemandem läuft.
    if ([2, 100, 101, 150].includes(code) || (code === 5 && state?.phase === "loading")) report("mediaError", { roundId, code });
    else toast(t("YouTube meldet Fehler {code}.", { code }));
  },
  changed: () => render(),
});
$("unlock").addEventListener("click", () => void playback.unlock());

const volume = input("volume");
volume.value = tv ? "100" : (localStorage.getItem("nostalgiq-volume") ?? volume.value);
const applyVolume = () => {
  playback.setVolume(Number(volume.value) / 100);
  if (!tv) localStorage.setItem("nostalgiq-volume", volume.value);
};
volume.addEventListener("input", applyVolume);
applyVolume();

if ("mediaSession" in navigator && "MediaMetadata" in window)
  navigator.mediaSession.metadata = new MediaMetadata({ title: "NostalgIQ" });

// --- App ----------------------------------------------------------------------------

/** Chrome und Edge melden, wenn sich die Seite installieren lässt. Auf dem iPhone geht es nur über "Teilen". */
interface InstallPrompt extends Event {
  prompt(): Promise<void>;
}
let installPrompt: InstallPrompt | null = null;
window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  installPrompt = event as InstallPrompt;
  $("install").hidden = false;
});
window.addEventListener("appinstalled", () => ($("install").hidden = true));
$("install").addEventListener("click", () => {
  void installPrompt?.prompt();
  $("install").hidden = true;
});

/** Während der Partie bleibt der Bildschirm an, auf dem Fernseher immer. Im Hintergrund gibt der Browser die Sperre selbst frei. */
let wakeLock: Promise<WakeLockSentinel | null> | null = null;
function keepAwake(on: boolean): void {
  if (on && !wakeLock && "wakeLock" in navigator && document.visibilityState === "visible") {
    const lock = navigator.wakeLock.request("screen").catch(() => null);
    wakeLock = lock;
    void lock.then((sentinel) => {
      const gone = () => {
        if (wakeLock === lock) wakeLock = null;
      };
      if (sentinel) sentinel.addEventListener("release", gone);
      else gone();
    });
  } else if (!on && wakeLock) {
    const lock = wakeLock;
    wakeLock = null;
    void lock.then((sentinel) => sentinel?.release());
  }
}
const inGame = () => state !== null && (tv || !["lobby", "finished"].includes(state.phase));
document.addEventListener("visibilitychange", () => keepAwake(inGame()));

// --- Start und Lobby ---------------------------------------------------------------

/** Host und Mitspieler merkt sich das Gerät getrennt: In einem Einladungslink soll nicht der Name des Hosts stehen. */
const nameKey = (joining: boolean) => (joining ? "nostalgiq-guest" : "nostalgiq-name");
input("name").value = localStorage.getItem(nameKey(params.has("raum"))) ?? "";
input("code").value = params.get("raum") ?? "";
let needsPassword = false;
function labelJoin(): void {
  if (tv) {
    $("name-row").hidden = $("host-password-row").hidden = true;
    input("name").required = input("host-password").required = false;
    input("code").required = true;
    input("code").placeholder = t("steht beim Host in der Lobby");
    $("join").textContent = t("Fernseher verbinden");
    return;
  }
  const joining = input("code").value.trim() !== "";
  $("join").textContent = joining ? t("Beitreten") : t("Raum erstellen");
  // Nur der Host braucht das Passwort, Mitspieler kommen mit dem Raumcode herein.
  $("host-password-row").hidden = joining || !needsPassword;
  input("host-password").required = !joining && needsPassword;
}
input("code").addEventListener("input", labelJoin);
labelJoin();
socket.on("config", (config: ServerConfig) => {
  needsPassword = config.hostPassword;
  labelJoin();
});

/** Die Antwort enthält alle Songlisten, das dauert in einem langsamen Netz. */
const JOIN_TIMEOUT = 20_000;
$("home-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  // Ein zweiter Tipp, bevor die Antwort da ist, würde noch einen Raum anlegen.
  const join = $<HTMLButtonElement>("join");
  if (join.disabled) return;
  const name = input("name").value;
  const code = input("code").value.trim();
  if (!tv) localStorage.setItem(nameKey(code !== ""), name);
  join.disabled = true;
  const next = await (tv
    ? request<Session>("watch", { code, token: localStorage.getItem(storageKey(code.toUpperCase())) ?? "" }, JOIN_TIMEOUT)
    : code
    ? request<Session>("join", { name, code }, JOIN_TIMEOUT)
    : request<Session>("create", { name, password: input("host-password").value }, JOIN_TIMEOUT));
  join.disabled = false;
  if (!next) return;
  input("host-password").value = "";
  enter(next);
});

let tvLink = "";
const isIp = (hostname: string) => /^[\d.]+$|^\[/.test(hostname);

function renderInvite({ code, publicUrl }: Session): void {
  const { hostname } = location;
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(hostname) || /^(192\.168|10)\./.test(hostname);
  const base = (local && publicUrl) || location.origin;
  const link = `${base}/?raum=${code}`;
  // YouTube sperrt viele Musikvideos auf Seiten, die über eine reine IP-Adresse geöffnet sind (Fehler 150).
  const linkHasName = !isIp(new URL(base).hostname);
  $("address-hint").hidden = linkHasName && !isIp(hostname);
  $("address-hint").textContent = linkHasName
    ? t("Über eine IP-Adresse spielt YouTube viele Songs nicht ab. Öffne auf diesem Gerät stattdessen {link}", { link })
    : t("Über eine IP-Adresse spielt YouTube viele Songs nicht ab. Öffne das Spiel über die Domain des Servers.");
  input("link").value = link;
  tvLink = `${base.replace(/^https?:\/\//, "")}/tv`;
  void QRCode.toCanvas($<HTMLCanvasElement>("qr"), link, { margin: 2, width: 256 });
}

$("copy").addEventListener("click", async () => {
  const link = input("link");
  link.select();
  try {
    await navigator.clipboard.writeText(link.value);
  } catch {
    // Im WLAN ohne HTTPS gibt es die Clipboard-API nicht.
    document.execCommand("copy");
  }
  toast(t("Link kopiert."));
});

let listCounts = new Map<string, number[][]>();
function buildLists({ lists }: Session): void {
  listCounts = new Map(lists.map((list) => [list.id, list.counts]));
  $("lists").replaceChildren(
    ...lists.map((list) => {
      const label = el("label");
      const box = document.createElement("input");
      box.type = "checkbox";
      box.value = list.id;
      label.append(box, el("span", list.name), el("small"));
      return label;
    }),
  );
}

$("settings").addEventListener("submit", (event) => event.preventDefault());
/** Zuletzt geänderte Einstellungen, bis der Server sie bestätigt. Ein älterer Zustand darf die Auswahl nicht zurücksetzen. */
let unconfirmed: Settings | null = null;
const arrived = (now: Settings) => !unconfirmed || (Object.keys(unconfirmed) as (keyof Settings)[]).every((key) => JSON.stringify(unconfirmed![key]) === JSON.stringify(now[key]));
$("settings").addEventListener("change", async () => {
  const settings: Settings = {
    lists: checkedValues("lists"),
    decades: checkedValues("decades").map(Number) as Decade[],
    levels: checkedValues("levels").map(Number) as Level[],
    rounds: input("rounds").valueAsNumber,
    answerTime: input("answer-time").valueAsNumber,
    fields: checkedValues("fields") as Field[],
    audio: $<HTMLSelectElement>("audio").value as Settings["audio"],
    scoring: $<HTMLSelectElement>("scoring").value as Settings["scoring"],
    start: $<HTMLSelectElement>("song-start").value as Settings["start"],
    awards: input("awards-on").checked,
  };
  if (!settings.lists.length) toast(t("Wähle mindestens eine Songliste."));
  else if (!settings.decades.length) toast(t("Wähle mindestens ein Jahrzehnt."));
  else if (!settings.levels.length) toast(t("Wähle mindestens eine Schwierigkeit."));
  else if (!settings.fields.length) toast(t("Wähle mindestens ein Feld."));
  else {
    unconfirmed = settings;
    const ok = await request("settings", settings);
    // Inzwischen kam eine neuere Änderung, deren Antwort entscheidet.
    if (unconfirmed !== settings && unconfirmed) return;
    unconfirmed = null;
    // Jeder Zustand nach dieser Antwort enthält die Änderung schon.
    if (ok) return;
  }
  unconfirmed = null;
  render();
});

$("ready").addEventListener("click", () => {
  const ready = !isReady();
  // Der Tipp muss den Player direkt erreichen, sonst sperrt der Browser den Ton.
  if (ready && !playback.unlocked && hasAudio(state!, state!.you)) void playback.unlock();
  void request("ready", { ready });
});
$("start").addEventListener("click", () => void request("start"));
$("skip-wait").addEventListener("click", () => void request("skipWait"));
$("abort").addEventListener("click", () => {
  if (confirm(t("Runde abbrechen? Alle kommen zurück in die Lobby, die Punkte verfallen."))) void request("abort");
});
$("pause").addEventListener("click", () => void request("pause"));
$("next").addEventListener("click", () => void request("next"));
$("again").addEventListener("click", () => void request("again"));
$("leave").addEventListener("click", async () => {
  if (confirm(t("Raum verlassen? Deine Punkte gehen verloren.")) && (await request("leave"))) goHome();
});

const isReady = () => state!.players.find((p) => p.id === state!.you)!.ready;

// --- Antwort -------------------------------------------------------------------------

const answerInput = (field: Field) => input(`a-${field}`);
const currentAnswer = () => Object.fromEntries(FIELDS.map((f) => [f, answerInput(f).value])) as Answer;
const canAnswer = () => {
  const me = state?.players.find((p) => p.id === state!.you);
  return state?.phase === "playing" && state.round!.participant && !me?.submitted;
};

function sendDraft(): void {
  if (canAnswer() && socket.connected) socket.emit("draft", { roundId: state!.round!.id, answer: currentAnswer() });
}
$("answer").addEventListener("input", sendDraft);
$("answer").addEventListener("keydown", (event) => {
  if (event.key !== "Enter" || !(event.target instanceof HTMLInputElement)) return;
  const fields = state!.settings.fields.map(answerInput);
  const next = fields[fields.indexOf(event.target) + 1];
  if (!next) return;
  event.preventDefault();
  next.focus();
});
$("answer").addEventListener("submit", (event) => {
  event.preventDefault();
  if (canAnswer()) void request("submit", { roundId: state!.round!.id, answer: currentAnswer() });
});

// --- Darstellung -----------------------------------------------------------------------

let toastTimer = 0;
function toast(text: string): void {
  $("toast").textContent = text;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => ($("toast").textContent = ""), 4000);
}

function render(): void {
  // Der Zustand kann vor der Antwort auf das Erstellen oder Beitreten ankommen, dann fehlen noch die Songlisten.
  const view = !state || !session
    ? "home"
    : state.phase === "lobby" || state.phase === "reveal" || state.phase === "finished"
      ? state.phase
      : "game";
  document.body.dataset.view = view;
  keepAwake(inGame());
  if (!state || !session) return;
  const { round, settings, players, phase } = state;
  const isHost = state.you === state.hostId;
  const audio = hasAudio(state, state.you);

  $("room-code").textContent = state.code;
  $("round-label").textContent = round ? t("Runde {number} von {rounds}", { number: round.number, rounds: settings.rounds }) : "";
  $("unlock").hidden = phase === "lobby" || phase === "finished" || !audio || (playback.unlocked && !playback.blocked);
  $("volume-row").hidden = !audio;
  $("stage").style.setProperty("--start", String(round?.startShare ?? 0));
  const artwork = phase === "reveal" && !state.paused ? state.reveal!.cover : null;
  $("stage").classList.toggle("video", !state.paused && (audio || (phase === "reveal" && (round!.videoId !== null || artwork !== null))));
  $("artwork").hidden = !artwork;
  if (artwork && $<HTMLImageElement>("artwork").src !== artwork) $<HTMLImageElement>("artwork").src = artwork;
  // Auch in der Auflösung läuft die Musik weiter.
  $("stage").classList.toggle("playing", phase === "playing" || (phase === "reveal" && !state.paused));
  // Solange verdeckt, darf auch ein Screenreader den Videotitel nicht vorlesen.
  $("player").inert = phase !== "reveal";
  $("player").ariaHidden = String(phase !== "reveal");

  const ranked = [...players].sort((a, b) => b.score - a.score);
  $("scores").replaceChildren(
    ...ranked.map((p) => {
      const done = p.submitted && phase === "playing";
      const item = el("li", `${done ? "✓ " : ""}${p.name}: ${p.score}`, `${done ? "ok" : ""} ${p.connected ? "" : "off"}`);
      if (done) item.title = t("hat abgegeben");
      return item;
    }),
  );

  $("abort").hidden = !isHost || (view !== "game" && view !== "reveal");
  if (view === "lobby") renderLobby(isHost, audio);
  if (view === "game") renderGame(isHost);
  if (view === "reveal") renderReveal(isHost);
  if (view === "finished") {
    $("ranking").replaceChildren(
      ...ranked.map((p) => {
        const place = 1 + players.filter((other) => other.score > p.score).length;
        const item = el("li", "", place === 1 ? "first" : "");
        item.append(el("span", `${place}.`), el("span", p.name), el("span", points(p.score)));
        return item;
      }),
    );
    $("awards").replaceChildren(
      ...state.awards.map(({ kind, names, value }) => {
        const [icon, name, detail] = AWARDS[kind];
        const item = el("li");
        const text = el("div");
        text.append(el("strong", name), el("span", names.join(", ")), el("small", detail(value)));
        const badge = el("span", icon, "icon");
        badge.ariaHidden = "true";
        item.append(badge, text);
        return item;
      }),
    );
    $("again").hidden = !isHost;
    $("finished-hint").textContent = isHost ? "" : t("Der Host kann eine neue Partie starten.");
  }
}

const decimal = (n: number) => n.toLocaleString(document.documentElement.lang, { maximumFractionDigits: 1 });
const AWARDS: Record<AwardKind, [icon: string, name: string, detail: (value: number) => string]> = {
  fastest: ["⚡", t("Schnellste Finger"), (n) => t("im Schnitt {n} s bis zur richtigen Antwort", { n: decimal(n) })],
  years: ["🕰️", t("Zeitmaschine"), (n) => t(n === 1 ? "im Schnitt {n} Jahr daneben" : "im Schnitt {n} Jahre daneben", { n: decimal(n) })],
  titles: ["🎵", t("Titelheld"), (n) => t("{n} richtige Titel", { n })],
  artists: ["🎤", t("Künstlerkenner"), (n) => t("{n} richtige Interpreten", { n })],
  close: ["🎯", t("Knapp daneben"), (n) => t("{n}-mal nur ein Jahr daneben", { n })],
  comeback: ["🚀", t("Aufholjagd"), (n) => t(n === 1 ? "{n} Platz gutgemacht" : "{n} Plätze gutgemacht", { n })],
};
const points = (n: number) => t(n === 1 ? "{n} Punkt" : "{n} Punkte", { n });

function renderLobby(isHost: boolean, audio: boolean): void {
  const { players, settings, hostId } = state!;
  $("lobby-players").replaceChildren(
    ...players.map((p) =>
      el(
        "li",
        `${p.name}${p.id === hostId ? " (Host)" : ""}${p.connected ? (p.ready ? " ✓" : "") : ` – ${t("getrennt")}`}`,
        `${p.ready ? "ok" : ""} ${p.connected ? "" : "off"}`,
      ),
    ),
  );
  const { screens } = state!;
  if (screens) $("lobby-players").append(el("li", `${screens > 1 ? t("{count} Fernseher", { count: screens }) : t("Fernseher")} ✓`, "ok"));
  $("tv-hint").textContent = isHost && !state!.screens ? t("Mit Fernseher: dort {link} öffnen und den Raumcode eingeben.", { link: tvLink }) : "";
  if (tv) {
    $("lobby-hint").textContent = t("Gleich geht es los. Der Host startet das Spiel.");
    return;
  }
  const ready = isReady();
  const button = $<HTMLButtonElement>("ready");
  button.textContent = ready ? t("Doch nicht bereit") : t("Bereit");
  button.classList.toggle("quiet", ready);
  const playerPending = audio && !playback.mounted && !mountFailed;
  button.disabled = playerPending;

  const present = players.filter((p) => p.connected);
  const waiting = present.filter((p) => !p.ready);
  const start = $<HTMLButtonElement>("start");
  start.hidden = !isHost;
  start.disabled = waiting.length > 0;
  $("lobby-hint").textContent =
    playerPending
      ? t("Player wird geladen …")
      : waiting.length
        ? t("Noch nicht bereit: {names}", { names: waiting.map((p) => p.name).join(", ") })
        : !isHost
          ? t("Alle bereit. Der Host kann starten.")
          : present.length < 2
            ? t("Du kannst allein starten oder auf Mitspieler warten.")
            : "";

  $<HTMLFieldSetElement>("settings-fields").disabled = !isHost;
  if (!arrived(settings)) return;
  unconfirmed = null;
  const active = document.activeElement;
  const set = (id: string, value: string) => {
    if (active !== $(id)) input(id).value = value;
  };
  set("rounds", String(settings.rounds));
  set("answer-time", String(settings.answerTime));
  set("audio", settings.audio);
  set("scoring", settings.scoring);
  set("song-start", settings.start);
  input("awards-on").checked = settings.awards;
  for (const box of $("fields").querySelectorAll("input")) box.checked = settings.fields.includes(box.value as Field);
  for (const box of $("decades").querySelectorAll("input")) box.checked = settings.decades.includes(Number(box.value) as Decade);
  for (const box of $("levels").querySelectorAll("input")) box.checked = settings.levels.includes(Number(box.value) as Level);
  $("available").textContent = t("{n} Songs zur Auswahl", { n: state!.available });
  for (const box of $("lists").querySelectorAll("input")) {
    box.checked = settings.lists.includes(box.value);
    // Die Zahl dahinter zeigt, was nach der Wahl von Jahrzehnten und Schwierigkeit übrig bleibt.
    const counts = listCounts.get(box.value)!;
    let left = 0;
    for (const [d, decade] of DECADES.entries())
      for (const [l, level] of LEVELS.entries()) if (settings.decades.includes(decade) && settings.levels.includes(level)) left += counts[d]![l]!;
    const label = box.closest("label")!;
    label.querySelector("small")!.textContent = String(left);
    label.classList.toggle("empty", left === 0);
  }
}

function renderGame(isHost: boolean): void {
  if (tv) return;
  const { round, settings, players, phase, you } = state!;
  const fresh = round!.id !== shownRound;
  shownRound = round!.id;
  const open = canAnswer();
  for (const field of FIELDS) {
    const box = answerInput(field);
    box.closest("label")!.hidden = !settings.fields.includes(field);
    if (fresh) box.value = round!.answer[field];
    const wasDisabled = box.disabled;
    box.disabled = !open;
    if (open && wasDisabled && field === settings.fields[0]) box.focus({ preventScroll: true });
  }
  $<HTMLButtonElement>("submit").disabled = !open;
  $("submit").textContent = players.find((p) => p.id === you)!.submitted ? t("Abgegeben ✓") : t("Abgeben");
  $("game-hint").textContent = !round!.participant
    ? t("Du spielst ab der nächsten Runde mit.")
    : phase === "playing" && !open
      ? t("Warte auf die anderen …")
      : round!.canSkip && round!.waitingFor.length
        ? t("Der Song lädt noch bei: {names}", { names: round!.waitingFor.join(", ") })
        : "";
  $("skip-wait").hidden = !isHost || !round!.canSkip;
}

/** Zeilen der Auflösung. Sie bleiben stehen, sonst ginge ein Tipp verloren, wenn gerade eine andere Stimme eintrifft. */
let revealKey = "";
let updateAnswers: (() => void)[] = [];

function buildAnswer(playerId: string, fields: Field[]): HTMLElement {
  const entry = () => state!.reveal!.answers.find((a) => a.playerId === playerId)!;
  const item = el("li");
  const head = el("header");
  const total = el("span");
  head.append(el("span", entry().name), total);
  item.append(head);
  updateAnswers.push(() => (total.textContent = points(Object.values(entry().points).reduce((a, b) => a + b, 0))));
  for (const field of fields) {
    const row = el("div");
    const answer = el("span", entry().answer[field] || "–");
    const reason = el("small");
    const cell = el("span");
    cell.append(answer, reason);
    const badge = el("span");
    const voteButton = (correct: boolean) => {
      const button = el("button", "", correct ? "vote right" : "vote wrong") as HTMLButtonElement;
      // Noch einmal auf die eigene Stimme tippen zieht sie zurück.
      button.addEventListener("click", () =>
        void request("vote", { playerId, field, correct: entry().votes[field].mine === correct ? null : correct }),
      );
      updateAnswers.push(() => {
        const votes = entry().votes[field];
        const count = correct ? votes.right : votes.wrong;
        // Die Stimmen der anderen bleiben sichtbar.
        button.disabled = playerId === state!.you && state!.players.length > 1;
        button.textContent = `${correct ? "✓" : "✗"}${count ? ` ${count}` : ""}`;
        const label = correct
          ? (["{field} von {name}: richtig, {n} Stimme", "{field} von {name}: richtig, {n} Stimmen"] as const)
          : (["{field} von {name}: falsch, {n} Stimme", "{field} von {name}: falsch, {n} Stimmen"] as const);
        button.ariaLabel = t(label[count === 1 ? 0 : 1], { field: LABELS[field], name: entry().name, n: count });
        button.ariaPressed = String(votes.mine === correct);
      });
      return button;
    };
    const buttons = el("span", "", "votes");
    if (!tv) buttons.append(voteButton(true), voteButton(false));
    updateAnswers.push(() => {
      const verdict = entry().verdicts[field];
      const value = entry().points[field] ?? 0;
      answer.className = verdict === null || !entry().answer[field] ? "" : verdict ? "right" : "wrong";
      badge.textContent = `+${value}`;
      const off = Math.abs(Number(entry().answer.year) - state!.reveal!.year);
      const seconds = entry().seconds[field];
      reason.textContent = !entry().answer[field]
        ? ""
        : [
            seconds === undefined ? "" : t("nach {n} s", { n: seconds }),
            verdict === null ? t(off === 1 ? "{n} Jahr daneben" : "{n} Jahre daneben", { n: off }) : "",
          ]
            .filter(Boolean)
            .join(", ");
      badge.className = value ? "points won" : "points";
    });
    row.append(el("span", LABELS[field]), cell, buttons, badge);
    item.append(row);
  }
  return item;
}

function renderReveal(isHost: boolean): void {
  const { reveal, settings, round } = state!;
  $("solution").textContent = `${reveal!.title} – ${reveal!.artist} (${reveal!.year})`;
  const key = JSON.stringify([state!.code, round!.id, reveal!.answers.map((a) => a.playerId)]);
  if (key !== revealKey) {
    revealKey = key;
    updateAnswers = [];
    $("answers").replaceChildren(...reveal!.answers.map((a) => buildAnswer(a.playerId, settings.fields)));
  }
  for (const update of updateAnswers) update();
  $("next").hidden = !isHost;
  $("next").classList.toggle("play", state!.paused);
  $("pause").hidden = !isHost || state!.paused;
  $("next").textContent = round!.number < settings.rounds ? t("Nächste Runde") : t("Zur Siegerehrung");
  $("reveal-hint").textContent = [
    t("Stimmt mit ✓ und ✗ über die Antworten der anderen ab. Die Mehrheit entscheidet, bei Gleichstand der Host."),
    isHost ? "" : t("Der Host startet die nächste Runde."),
  ].join(" ");
}

// Restzeit, Countdown und Debug-Anzeige laufen unabhängig vom Zustand.
const debug = params.get("debug") === "1";
$("debug").hidden = !debug;
setInterval(() => {
  const round = state?.round;
  const phase = state?.phase;
  let text = "";
  let share = 0;
  if (state?.paused) text = t("Pause");
  else if (phase === "loading") text = t("Song wird geladen …");
  else if (phase === "countdown") text = String(Math.max(1, Math.ceil((round!.startAt! - clock.now()) / 1000)));
  else if (phase === "playing") {
    const left = Math.max(0, round!.endsAt! - clock.now());
    text = String(Math.ceil(left / 1000));
    share = left / (round!.endsAt! - round!.startAt!);
  }
  if ($("clock").textContent !== text) $("clock").textContent = text;
  $("clock").classList.toggle("text", phase === "loading");
  $("clock").classList.toggle("paused", state?.paused === true);
  $("time-bar").querySelector<HTMLElement>(":scope > *")!.style.width = `${share * 100}%`;
  if (debug) {
    const { drift } = playback;
    $("debug").textContent = [
      `Uhr-Offset ${clock.offset.toFixed(1)} ms`,
      `Laufzeit ${clock.rtt.toFixed(1)} ms`,
      `Abweichung ${drift.drift === null ? "–" : `${Math.round(drift.drift * 1000)} ms`}`,
      `Sprünge ${drift.corrections}, Vorlauf ${Math.round(drift.lead * 1000)} ms`,
      `Player ${playback.status}`,
      `Video ${round?.videoId?.startsWith("http") ? "eigene Musik" : (round?.videoId ?? "–")}`,
    ].join("\n");
  }
}, 100);

// Die Bildschirmtastatur verkleinert den sichtbaren Bereich (iOS) oder das Fenster (Android).
const viewport = window.visualViewport;
let tallest = 0;
function checkKeyboard(): void {
  const height = viewport!.height * viewport!.scale;
  tallest = Math.max(tallest, height);
  document.body.classList.toggle("keyboard", height < tallest * 0.75 && matchMedia("(pointer: coarse)").matches);
  if (document.activeElement instanceof HTMLInputElement) document.activeElement.scrollIntoView({ block: "center" });
}
viewport?.addEventListener("resize", checkKeyboard);
window.addEventListener("orientationchange", () => (tallest = 0));
if (viewport) checkKeyboard();

render();
