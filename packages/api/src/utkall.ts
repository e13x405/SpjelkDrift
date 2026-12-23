// Hvordan det går med et utkall, rute for rute. Felles for web og app, så lederen ser det samme begge steder.
import type { components } from "./schema";

type Utkall = components["schemas"]["Callout"];
type Svar = components["schemas"]["CalloutReply"];
type Tur = components["schemas"]["CalloutTrip"];

export type UtkallTilstand = "mangler" | "nei" | "venter" | "kommer" | "ute" | "ferdig";

export interface UtkallRad {
  id: string;
  /** Tom når sjåføren er kalt ut uten en bestemt rute. */
  ruteId: string | null;
  rute: string | null;
  sjaforId: string | null;
  sjafor: string | null;
  tilstand: UtkallTilstand;
  /** Kort setning om hvor det står, f.eks. «Klar 02.40». */
  tekst: string;
  /** Lederen bør ringe eller gi ruten til en annen. */
  haster: boolean;
}

/** Så lenge etter avtalt tid regner vi med at noe er galt. */
const SEN_MS = 20 * 60_000;

const klokke = (iso: string) => new Date(iso).toLocaleTimeString("nb-NO", { hour: "2-digit", minute: "2-digit" }).replace(":", ".");

function status(u: Utkall, svar: Svar | undefined, tur: Tur | null | undefined, sjaforId: string | null, naa: number): Pick<UtkallRad, "tilstand" | "tekst" | "haster"> {
  if (tur) {
    const hvem = tur.user_id === sjaforId ? "" : `${tur.user_name.split(" ")[0]} `;
    if (tur.ended_at) return { tilstand: "ferdig", tekst: `${hvem ? `${hvem}var ferdig` : "Ferdig"} ${klokke(tur.ended_at)}`, haster: false };
    return { tilstand: "ute", tekst: `${hvem ? `${hvem}kjører` : "Kjører"} siden ${klokke(tur.started_at)}`, haster: false };
  }
  if (!svar) return { tilstand: "mangler", tekst: "Mangler sjåfør", haster: true };
  if (svar.answer === "nei") return { tilstand: "nei", tekst: "Kan ikke", haster: true };
  if (svar.answer === "ja") {
    const klar = svar.ready_at ?? u.start_at ?? null;
    if (klar && naa - new Date(klar).getTime() > SEN_MS) return { tilstand: "kommer", tekst: `Skulle vært klar ${klokke(klar)}, men har ikke startet`, haster: true };
    return { tilstand: "kommer", tekst: klar ? `Klar ${klokke(klar)}` : "Kommer", haster: false };
  }
  // Uten varsel på telefonen ligger utkallet usett til appen åpnes. Da nytter det ikke å vente på purringen.
  if (!svar.can_notify && !svar.seen_at) return { tilstand: "venter", tekst: "Får ikke varsel på telefonen", haster: true };
  const deler = [svar.seen_at ? "Sett, men ikke svart" : "Ikke svart", svar.reminded_at ? `purret ${klokke(svar.reminded_at)}` : `spurt ${klokke(svar.asked_at)}`];
  return { tilstand: "venter", tekst: deler.join(" · "), haster: !!svar.reminded_at };
}

const REKKEFOLGE: UtkallTilstand[] = ["mangler", "nei", "venter", "kommer", "ute", "ferdig"];

/** Én rad per rute, og én per sjåfør uten rute. Det som mangler noe, står øverst. */
export function utkallRader(u: Utkall, naa = Date.now()): UtkallRad[] {
  const ruter = u.routes.map((r): UtkallRad => {
    const sjaforId = r.user_id ?? null;
    return { id: r.route_id, ruteId: r.route_id, rute: r.name, sjaforId, sjafor: r.user_name ?? null, ...status(u, u.answers.find((a) => a.user_id === sjaforId), r.trip, sjaforId, naa) };
  });
  // Den som sa nei og ble byttet ut, er ikke noe å vente på.
  const uten = u.answers
    .filter((a) => !u.routes.some((r) => r.user_id === a.user_id) && !(u.routes.length > 0 && a.answer === "nei"))
    .map((a): UtkallRad => {
      const s = status(u, a, a.trip, a.user_id, naa);
      // Uten rute er det ikke noe som blir stående ukjørt.
      return { id: a.user_id, ruteId: null, rute: null, sjaforId: a.user_id, sjafor: a.name, ...s, haster: s.haster && s.tilstand !== "nei" };
    });
  return [...ruter, ...uten].sort((a, b) => Number(b.haster) - Number(a.haster) || REKKEFOLGE.indexOf(a.tilstand) - REKKEFOLGE.indexOf(b.tilstand));
}

/** Lederen bør nå sjåføren på telefon nå: han svarer ikke, eller skulle vært i gang. */
export function boKontaktes(r: UtkallRad): boolean {
  return r.haster && (r.tilstand === "venter" || r.tilstand === "kommer");
}

/** Ferdig tekst når lederen sender utkallet som SMS fra egen telefon. Sjåføren kan svare på meldingen. */
export function utkallSms(u: Utkall, r: UtkallRad): string {
  const mine = u.routes.filter((x) => x.user_id === r.sjaforId).map((x) => x.name);
  const hva = [u.title, mine.join(", ")].filter(Boolean).join(": ");
  const sporsmal = r.tilstand === "venter" ? "Kan du kjøre? Svar i SpjelkDrift eller her." : r.tilstand === "kommer" ? "Er du på vei?" : null;
  return [`${hva}.`, u.note, sporsmal].filter(Boolean).join("\n");
}

/** Rutene ingen kommer til å kjøre slik det står nå, f.eks. «Rute Nord mangler sjåfør». */
export function utkallMangler(rader: UtkallRad[]): string | null {
  const uten = rader.filter((r) => r.ruteId && (r.tilstand === "nei" || r.tilstand === "mangler"));
  if (uten.length === 0) return null;
  return uten.length === 1 ? `${uten[0].rute} mangler sjåfør` : `${uten.length} ruter mangler sjåfør`;
}

/** Går det bra? Én setning om hele utkallet. */
export function utkallOverskrift(rader: UtkallRad[]): string {
  const ruter = rader.some((r) => r.ruteId);
  const telles = ruter ? rader.filter((r) => r.ruteId) : rader;
  const ok = telles.filter((r) => r.tilstand === "kommer" || r.tilstand === "ute" || r.tilstand === "ferdig").length;
  const n = telles.length;
  if (n === 1 && ok === 0) return utkallMangler(rader) ?? "Venter på svar";
  if (ruter) return ok === n ? (n === 1 ? "Ruten er dekket" : `Alle ${n} rutene er dekket`) : `${ok} av ${n} ruter er dekket`;
  return ok === n ? (n === 1 ? "Sjåføren kommer" : `Alle ${n} kommer`) : `${ok} av ${n} kommer`;
}
