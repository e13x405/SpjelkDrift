// Det sjåføren trenger å vite om stedet: kummer, fartshumper, kanter og hvor snøen skal. Punktene følger med
// stedene i mellomlageret, så de vises uten dekning. Rene funksjoner uten native moduler.
import type { Schemas } from "@spjelkdrift/api";
import { meter } from "./sporfilter";

export type StedPunkt = Schemas["SitePoint"];
export type PunktType = Schemas["SitePointKind"];
type Sted = Schemas["Site"];
type Pos = { lat: number; lon: number };

/** I den rekkefølgen knappene vises. Samme som på web. */
export const PUNKTTYPER: { verdi: PunktType; navn: string }[] = [
  { verdi: "kum", navn: "Kum" },
  { verdi: "fartshump", navn: "Fartshump" },
  { verdi: "kant", navn: "Kant" },
  { verdi: "hinder", navn: "Annet hinder" },
  { verdi: "snoplass", navn: "Snøen hit" },
];

export const punktType = (k: PunktType) => PUNKTTYPER.find((t) => t.verdi === k) ?? PUNKTTYPER[3];

/** Steder lagret av en eldre utgave av appen mangler feltet. */
export const punkterPaa = (s: Sted | undefined): StedPunkt[] => s?.points ?? [];

/** Steder lagret av en eldre utgave av appen mangler feltet. Da er punktet lagt inn av noen. */
const bekreftet = (p: StedPunkt) => p.confirmed !== false;

/** Så langt unna vises punktene på turkartet. Lenger ut ville de bare ligget oppå hverandre. */
const VIS_PUNKT_M = 400;
/** I fart er det veien dit som teller, så det som ligger inne på stedet, kommer fram først når bilen er nær. */
const VIS_PUNKT_FART_M = 150;
/** Kummene fra Vegvesenet er mange, og mest sluk. De vises bare rett rundt bilen, og ikke i fart. */
const VIS_KUM_M = 60;
const MAKS_KUMMER = 12;
/** Porten kan stå et stykke fra stedet, så koden vises litt før bilen er framme. */
export const VIS_KODE_M = 300;
/** Et nytt punkt må høre til et sted så nær. */
const NAERT_STED_M = 500;

/** Punktene rundt bilen, uansett hvilket sted de er merket på. */
export function punkterRundt(pos: Pos, steder: Sted[], iFart: boolean): StedPunkt[] {
  const grense = (p: StedPunkt) => {
    if (p.kind === "fartshump") return VIS_PUNKT_M;
    if (p.kind === "kum" && !p.confirmed) return iFart ? 0 : VIS_KUM_M;
    return iFart ? VIS_PUNKT_FART_M : VIS_PUNKT_M;
  };
  const sett = new Set<number>();
  const naere = steder
    .flatMap((s) => punkterPaa(s).map((p) => ({ p: { ...p, confirmed: bekreftet(p) }, m: meter(pos, p) })))
    .filter(({ p, m }) => m <= grense(p))
    .sort((a, b) => a.m - b.m)
    // Ligger to steder tett, kan begge ha samme punkt fra Vegvesenet.
    .filter(({ p }) => p.nvdb_id == null || (!sett.has(p.nvdb_id) && !!sett.add(p.nvdb_id)));
  let kummer = 0;
  return naere
    .filter(({ p }) => p.confirmed || p.kind !== "kum" || kummer++ < MAKS_KUMMER)
    .map(({ p }) => p);
}

/** Det nærmeste stedet, til å feste et nytt punkt på. */
export function naermesteSted<T extends Pos>(pos: Pos, steder: T[]): T | undefined {
  return steder
    .map((s) => ({ s, m: meter(pos, s) }))
    .filter((x) => x.m <= NAERT_STED_M)
    .sort((a, b) => a.m - b.m)[0]?.s;
}

const FLERE: Partial<Record<PunktType, string>> = { kum: "kummer", fartshump: "fartshumper", kant: "kanter", hinder: "hindre" };

/** Det sjåføren bør vite på stedet, kort nok til å leses med et blikk. Bare det noen har lagt inn eller sett over. */
export function omStedet(s: Sted | undefined): { sno: string | null; passPaa: string | null } {
  const alle = punkterPaa(s).filter(bekreftet);
  const sno = alle.filter((p) => p.kind === "snoplass");
  const farer = alle.filter((p) => p.kind !== "snoplass");
  const deler = farer.filter((p) => p.note).map((p) => (p.kind === "hinder" ? p.note!.replace(/^./, (b) => b.toLowerCase()) : `${punktType(p.kind).navn.toLowerCase()} ${p.note}`));
  for (const t of PUNKTTYPER) {
    const n = farer.filter((p) => p.kind === t.verdi && !p.note).length;
    if (n > 0) deler.push(n === 1 ? t.navn.toLowerCase() : `${n} ${FLERE[t.verdi]}`);
  }
  return {
    sno: sno.length === 0 ? null : sno.map((p) => p.note).filter(Boolean).join(". ") || "Snøen legges der det er merket",
    passPaa: deler.length === 0 ? null : deler.join(", ").replace(/^./, (b) => b.toUpperCase()),
  };
}
