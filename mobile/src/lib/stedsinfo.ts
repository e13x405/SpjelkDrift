// Det sjåføren trenger å vite om stedet: kummer, fartshumper, kanter og hvor snøen skal. Punktene følger med
// stedene i mellomlageret, så de vises uten dekning. Rene funksjoner uten native moduler.
import type { Schemas } from "@spjelkdrift/api";
import type { IkonNavn } from "../components/Ikon";
import { meter } from "./sporfilter";

export type StedPunkt = Schemas["SitePoint"];
export type PunktType = Schemas["SitePointKind"];
type Sted = Schemas["Site"];
type Pos = { lat: number; lon: number };

/** I den rekkefølgen knappene vises. Samme som på web. */
export const PUNKTTYPER: { verdi: PunktType; navn: string; ikon: IkonNavn }[] = [
  { verdi: "kum", navn: "Kum", ikon: "kum" },
  { verdi: "fartshump", navn: "Fartshump", ikon: "fartshump" },
  { verdi: "kant", navn: "Kant", ikon: "kant" },
  { verdi: "hinder", navn: "Annet hinder", ikon: "avvik" },
  { verdi: "snoplass", navn: "Snøen hit", ikon: "sno" },
];

export const punktType = (k: PunktType) => PUNKTTYPER.find((t) => t.verdi === k) ?? PUNKTTYPER[3];

/** Steder lagret av en eldre utgave av appen mangler feltet. */
export const punkterPaa = (s: Sted | undefined): StedPunkt[] => s?.points ?? [];

/** Så langt unna vises punktene på turkartet. Lenger ut ville de bare ligget oppå hverandre. */
const VIS_PUNKT_M = 400;
/** Porten kan stå et stykke fra stedet, så koden vises litt før bilen er framme. */
export const VIS_KODE_M = 300;
/** Et nytt punkt må høre til et sted så nær. */
const NAERT_STED_M = 500;

/** Punktene rundt bilen, uansett hvilket sted de er merket på. */
export const punkterRundt = (pos: Pos, steder: Sted[]) =>
  steder.flatMap((s) => punkterPaa(s).filter((p) => meter(pos, p) <= VIS_PUNKT_M));

/** Det nærmeste stedet, til å feste et nytt punkt på. */
export function naermesteSted<T extends Pos>(pos: Pos, steder: T[]): T | undefined {
  return steder
    .map((s) => ({ s, m: meter(pos, s) }))
    .filter((x) => x.m <= NAERT_STED_M)
    .sort((a, b) => a.m - b.m)[0]?.s;
}

/** Forklaringene på stedet på én linje. Punkter uten forklaring sier nok selv, i kartet. */
export const forklaringer = (s: Sted | undefined) =>
  punkterPaa(s)
    .filter((p) => p.note)
    .map((p) => `${punktType(p.kind).navn}: ${p.note}`)
    .join(" · ");
