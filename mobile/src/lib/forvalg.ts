// Smarte forvalg i skjemaene: det de fleste velger skal være valgt fra start, så feltarbeideren bare
// sjekker og retter det som ikke stemmer. Brukes av «Ny oppgave» og «Før timer».
import * as Location from "expo-location";
import * as lager from "./lager";
import { meter } from "./kartposisjon";

/** Står du nærmere et sted enn dette, er det trolig der du jobber. */
export const NAER_METER = 250;

type MedPosisjon = { id: string; lat: number | null; lon: number | null };

/**
 * Stedet du står på, ut fra siste kjente posisjon. Spør aldri om tillatelse og venter ikke på GPS:
 * uten posisjon eller uten sted i nærheten blir det ingen forvalg.
 */
export async function naermesteSted<T extends MedPosisjon>(steder: T[], maks = NAER_METER): Promise<T | null> {
  try {
    if (!(await Location.getForegroundPermissionsAsync()).granted) return null;
    const p = await Location.getLastKnownPositionAsync({ maxAge: 10 * 60_000 });
    if (!p) return null;
    const her = { lat: p.coords.latitude, lon: p.coords.longitude };
    let best: { s: T; m: number } | null = null;
    for (const s of steder) {
      if (s.lat == null || s.lon == null) continue;
      const m = meter(her, { lat: s.lat, lon: s.lon });
      if (m <= maks && (!best || m < best.m)) best = { s, m };
    }
    return best?.s ?? null;
  } catch {
    return null;
  }
}

/** Klokka nå rundet ned til nærmeste kvarter, som «15:45». */
export function naKvarter(na = new Date()): string {
  const min = Math.floor(na.getMinutes() / 15) * 15;
  return `${na.getHours()}:${String(min).padStart(2, "0")}`;
}

/** Det brukeren valgte sist i et skjema, så neste gang starter der. */
export async function sist<T>(skjema: string): Promise<Partial<T>> {
  return (await lager.lesNokkel<Partial<T>>(`forvalg_${skjema}`)) ?? {};
}

export async function huskSist<T>(skjema: string, verdi: Partial<T>) {
  await lager.skrivMellomlager(`forvalg_${skjema}`, verdi);
}
