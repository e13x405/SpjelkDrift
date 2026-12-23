// Svaret på et utkall, likt enten det gis på kartet eller på skjermen varselet åpner. Kartet må vite det med en gang:
// svaret ligger i køen til det er sendt, og i mellomtiden sier serveren fortsatt «venter».
import type { Schemas } from "@spjelkdrift/api";
import * as Haptics from "expo-haptics";
import { svarUtkall } from "./kjerne";
import { hent, type Aktivitet } from "./sesongdrift";
import { api } from "./session";
import { synkNa } from "./synk";

type Utkall = Schemas["Callout"];
/** Uten dekning vet vi bare id-en fra varselet. */
type Kjent = Pick<Utkall, "id"> & Partial<Utkall>;

/** Når vi sist ble spurt, per utkall vi har svart på. Får sjåføren en rute til, blir hen spurt på nytt. */
const svart = new Map<string, string | null>();
const sett = new Set<string>();
/** Det sjåføren sa ja til. Velges neste gang kartet vises uten tur. */
let valg: { rute: string | null; aktivitet: Aktivitet | null } | null = null;

export const mittSvar = (u: Kjent, meg: string | null | undefined) => u.answers?.find((a) => a.user_id === meg);

/** Har vi svart, også når svaret ennå ligger i køen? */
export function harSvart(u: Utkall, meg: string | null | undefined): boolean {
  const mitt = mittSvar(u, meg);
  if (!mitt || mitt.answer !== "venter") return true;
  const spurt = svart.get(u.id);
  return spurt !== undefined && (spurt === null || spurt === mitt.asked_at);
}

export function taValget() {
  const v = valg;
  valg = null;
  return v;
}

/** `klar`: når sjåføren er klar til å kjøre. */
export async function svarPaaUtkall(u: Kjent, meg: string | null | undefined, svar: "ja" | "nei", klar?: Date) {
  svart.set(u.id, mittSvar(u, meg)?.asked_at ?? null);
  valg = svar === "ja" ? { rute: u.route_id ?? null, aktivitet: u.activity ?? null } : null;
  await svarUtkall(u.id, { answer: svar, ready_at: svar === "ja" ? (klar ?? null)?.toISOString() : null });
  void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
  void synkNa();
}

/** Lederen får se at utkallet er lest. Bare til hjelp, så det prøves én gang og legges ikke i kø. */
export function meldSett(id: string) {
  if (sett.has(id)) return;
  sett.add(id);
  hent(async ({ signal, header }) => {
    const svar = await api.POST("/api/utkall/{id}/sett", { params: { header, path: { id } }, signal });
    return { ...svar, data: svar.response.ok };
  }).catch(() => sett.delete(id));
}

/** De som kan kalles ut, i alfabetisk rekkefølge. */
export async function hentSjaforer() {
  const alle = await hent(({ signal, header }) => api.GET("/api/org/medlemmer", { params: { header }, signal }));
  return alle
    .filter((p) => !p.disabled && ["administrator", "driftsleder", "feltarbeider", "leverandor"].includes(p.role))
    .sort((a, b) => a.name.localeCompare(b.name, "nb"));
}

export const klokke = (t: string | Date) => new Date(t).toLocaleTimeString("nb-NO", { hour: "2-digit", minute: "2-digit" });
