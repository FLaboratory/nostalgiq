import { isIPv6 } from "node:net";

/** Was die Seite laden darf: eigene Dateien, den YouTube-Player und, falls eingerichtet, den Musikserver. */
export function contentPolicy(musicUrl = ""): string {
  const music = URL.canParse(musicUrl) ? ` ${new URL(musicUrl).origin}` : "";
  return Object.entries({
    "default-src": "'self'",
    "script-src": "'self' https://www.youtube.com",
    "frame-src": "https://www.youtube.com",
    "img-src": `'self' data:${music}`,
    "media-src": `'self' data:${music}`,
    "object-src": "'none'",
    "base-uri": "'none'",
    "form-action": "'self'",
    "frame-ancestors": "'none'",
  })
    .map(([name, value]) => `${name} ${value}`)
    .join("; ");
}

/** Ein Anschluss bekommt meist ein ganzes /64-Netz an IPv6-Adressen. Alle daraus zählen als eine. */
export function addressGroup(address: string): string {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (mapped) return mapped[1]!;
  if (!isIPv6(address)) return address;
  const [head = "", tail] = address.toLowerCase().split("%")[0]!.split("::");
  const parts = (text = "") => (text ? text.split(":") : []);
  const zeros = tail === undefined ? 0 : Math.max(0, 8 - parts(head).length - parts(tail).length);
  const groups = [...parts(head), ...Array<string>(zeros).fill("0"), ...parts(tail)];
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}
