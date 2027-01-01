import { Resolver } from "node:dns/promises";

export type Lookup = Pick<Resolver, "reverse" | "resolve4">;

/**
 * Name, unter dem der Router dieses Gerät kennt. YouTube spielt viele Musikvideos nicht ab,
 * wenn die Seite über eine reine IP-Adresse geöffnet ist (Fehler 150), ein Name genügt.
 */
export async function lanName(address: string, dns: Lookup = new Resolver({ timeout: 1000, tries: 1 })): Promise<string | null> {
  const names = await dns.reverse(address).catch(() => []);
  for (const name of names) {
    // Nur Namen nehmen, die andere Geräte beim selben Router auch wieder auflösen können.
    const addresses: string[] = await dns.resolve4(name).catch(() => []);
    if (addresses.includes(address)) return name.toLowerCase();
  }
  return null;
}
