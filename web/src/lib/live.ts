// Reglene bak «Live»: hva en tur trenger av lederen, og tallene øverst på siden.
import { klokke } from "./tekst";
import type { LiveTur } from "./typer";

/** Appen sender minst ett punkt i minuttet. Eldre enn dette har vi ikke hørt fra telefonen. */
const UTEN_KONTAKT_MS = 3 * 60_000;
/** Så lenge uten kontakt er det verdt å ringe sjåføren. */
const LENGE_BORTE_MS = 15 * 60_000;
const STAR_STILLE_MS = 5 * 60_000;

export type Tone = "ok" | "warn" | "crit";

export const igjen = (t: LiveTur) => Math.max(0, t.total - t.done - t.skipped);

export const visMinutter = (minutter: number) => {
  const min = Math.max(0, Math.round(minutter));
  const t = Math.floor(min / 60);
  return t ? `${t} t ${min % 60} min` : `${min} min`;
};

/** Det lederen bør vite om, eller null når turen går som den skal. Kontakten går foran: uten den vet vi ikke resten. */
export function varsel(t: LiveTur): { tone: "warn" | "crit"; tekst: string } | null {
  if (!t.position_at) return { tone: "warn", tekst: "Venter på GPS" };
  const alder = Date.now() - new Date(t.position_at).getTime();
  // Vi vet ikke om det er dekningen, batteriet eller appen. Punktene lagres på telefonen og kommer etter.
  if (alder > LENGE_BORTE_MS) return { tone: "crit", tekst: `Ingen kontakt siden ${klokke(t.position_at)}` };
  if (t.delayed) return { tone: "warn", tekst: `${visMinutter(t.delay_minutes ?? 0)} forsinket` };
  if (alder > UTEN_KONTAKT_MS) return { tone: "warn", tekst: `Ingen kontakt siden ${klokke(t.position_at)}` };
  return null;
}

const GLEMT_UTEN_KONTAKT_MS = 4 * 60 * 60_000;
const GLEMT_STAR_MS = 3 * 60 * 60_000;

/** Turen er trolig ferdig, men aldri avsluttet: telefonen har vært borte lenge, eller bilen har stått i timevis. */
export function erGlemt(t: LiveTur): boolean {
  const naa = Date.now();
  if (naa - new Date(t.position_at ?? t.started_at).getTime() > GLEMT_UTEN_KONTAKT_MS) return true;
  return !!t.still_since && naa - new Date(t.still_since).getTime() > GLEMT_STAR_MS;
}

/** Går det bra? Én setning om alle som er ute. Kort uten kontakt og GPS som starter opp, er ikke noe å melde. */
export function overskrift(turer: LiveTur[]): string {
  const trenger = turer.filter((t) => t.delayed || (t.position_at && varsel(t)?.tone === "crit"));
  if (trenger.length === 0) return "Alt går som det skal";
  if (trenger.length > 1) return `${trenger.length} av ${turer.length} sjåfører bør du se på`;
  const v = varsel(trenger[0])!.tekst;
  return `${trenger[0].user_name.split(" ")[0]}: ${v.charAt(0).toLowerCase()}${v.slice(1)}`;
}

/** Hvor bilen er i ruta nå, i én kort setning. */
export function hvor(t: LiveTur): string {
  const her = t.stops.find((s) => s.here);
  if (her) return `På ${her.name}`;
  if (t.total > 0 && igjen(t) === 0) return "Alle steder er kjørt";
  // Uten kontakt vet vi ikke om bilen fortsatt står.
  if (t.still_since && !utenKontakt(t) && Date.now() - new Date(t.still_since).getTime() > STAR_STILLE_MS) return `Står stille siden ${klokke(t.still_since)}`;
  const venter = t.stops.filter((s) => s.status === "venter");
  // Den som hjelper en kollega, tar ruta bakfra.
  const neste = t.helps_trip_id ? venter[venter.length - 1] : venter[0];
  return neste ? `Neste: ${neste.name}` : `Kjører siden ${klokke(t.started_at)}`;
}

const utenKontakt = (t: LiveTur) => !t.position_at || Date.now() - new Date(t.position_at).getTime() > UTEN_KONTAKT_MS;

const vekt = { crit: 0, warn: 1 } as const;

/** De som trenger lederen øverst, ellers den som startet først. */
export const sorterTurer = (turer: LiveTur[]) =>
  turer
    .map((t) => ({ t, v: varsel(t) }))
    .sort((a, b) => (a.v ? vekt[a.v.tone] : 2) - (b.v ? vekt[b.v.tone] : 2) || a.t.started_at.localeCompare(b.t.started_at))
    .map((x) => x.t);

/** Steder igjen på rutene som kjøres. To som deler en rute, telles som én. */
export function gjenstar(turer: LiveTur[]) {
  const ruter = new Map<string, { igjen: number; totalt: number }>();
  for (const t of turer) {
    if (t.total === 0) continue;
    const nokkel = t.helps_trip_id ?? t.trip_id;
    const for_ = ruter.get(nokkel);
    ruter.set(nokkel, { igjen: Math.min(for_?.igjen ?? Infinity, igjen(t)), totalt: t.total });
  }
  const alle = [...ruter.values()];
  return { igjen: alle.reduce((s, r) => s + r.igjen, 0), totalt: alle.reduce((s, r) => s + r.totalt, 0) };
}
