// Menyen i web er «apper i appen»: en fast rad med apper til venstre (Hjem, Brøyting, Bygg, Penger, Mannskap,
// Steder og kunder) og tannhjulet nederst. Hver app har høyst fire valg, som vises i en meny øverst på siden.
// Et valg kan foreløpig dekke flere sider (f.eks. Saker = Oppgaver, Avvik og Hendelser). Da vises sidene som
// små valg under toppmenyen til de er slått sammen til én side. Adressene er de samme som før, så lenker,
// QR-koder og varsler virker. Moduler som er av, gir ingen app og intet valg.
import type { IkonNavn } from "./ikoner";

export interface Side {
  til: string;
  navn: string;
  exact?: boolean;
}

export interface Valg {
  navn: string;
  /** Sidene valget dekker. Den første er der valget åpner. */
  sider: Side[];
  /** Andre adresser som hører til valget uten å vises som egen side, f.eks. /utkall under Live. */
  ogsa?: string[];
}

export interface App {
  id: string;
  navn: string;
  ikon: IkonNavn;
  valg: Valg[];
  /** Tannhjulet står for seg selv nederst i raden. */
  nederst?: boolean;
}

export interface Tilgang {
  moduler: string[];
  rolle?: string;
  admin: boolean;
}

/** «Appene» bedriften kan kjøpe, og modulen som slår hver av dem på. Hjem, Steder og kunder og Innstillinger er felles. */
export const KJOPTE_APPER: Record<string, string> = { broyting: "sesongdrift", bygg: "bygg", penger: "penger", mannskap: "mannskap" };

/** Bare én kjøpt app (eller ingen): da vises ikke app-raden, bare appens egen meny. */
export function erEnkeltApp(liste: App[]): boolean {
  return liste.filter((a) => a.id in KJOPTE_APPER).length <= 1;
}

export function apper({ moduler, rolle, admin }: Tilgang): App[] {
  const har = (m: string) => moduler.includes(m);
  const leder = admin || rolle === "driftsleder";
  const hvis = <T>(betingelse: boolean, ting: T): T[] => (betingelse ? [ting] : []);
  const valg = (navn: string, sider: Side[], ogsa?: string[]): Valg[] => (sider.length > 0 ? [{ navn, sider, ogsa }] : []);

  const alle: App[] = [
    {
      id: "hjem",
      navn: "Hjem",
      ikon: "oversikt",
      valg: valg("I dag", [{ til: "/", navn: "I dag", exact: true }]),
    },
    {
      id: "broyting",
      navn: "Brøyting",
      ikon: "sno",
      valg: har("sesongdrift")
        ? [
            ...valg("Live", [{ til: "/live", navn: "Live" }], ["/utkall"]),
            ...valg("Ruter", [{ til: "/ruter", navn: "Ruter" }]),
            ...valg("Turlogg", [{ til: "/turlogg", navn: "Turlogg" }]),
          ]
        : [],
    },
    {
      id: "bygg",
      navn: "Bygg",
      ikon: "bygg",
      valg: !har("bygg") ? [] : [
        ...valg("Saker", [
          { til: "/saker", navn: "Alle" },
          { til: "/oppgaver", navn: "Oppgaver" },
          { til: "/avvik", navn: "Avvik" },
          ...hvis(har("hms"), { til: "/hms", navn: "Hendelser" }),
        ]),
        ...valg("Byggene", [
          { til: "/kontroll", navn: "Kontroll" },
          ...hvis(har("brannvern"), { til: "/brannvern", navn: "Brannvern" }),
          { til: "/objekter", navn: "Objekter og QR" },
        ]),
        ...valg("Plan", [
          { til: "/arshjul", navn: "Årshjul" },
          ...hvis(har("vedlikehold"), { til: "/vedlikehold", navn: "Vedlikeholdsplan" }),
        ]),
        ...valg("Rapporter", [{ til: "/kontrollrapporter", navn: "Rapporter" }]),
      ],
    },
    {
      id: "penger",
      navn: "Penger",
      ikon: "kort",
      valg: !har("penger") ? [] : [
        ...valg("Måneden", leder && (har("sesongdrift") || har("timer")) ? [{ til: "/maneden", navn: "Måneden" }, ...(har("sesongdrift") ? [{ til: "/fakturagrunnlag", navn: "Fakturagrunnlag" }] : [])] : []),
        ...valg("Timer", har("timer") ? [{ til: "/timer", navn: "Timer" }] : []),
        ...valg("Nøkkeltall", har("rapport") ? [{ til: "/rapport", navn: "Nøkkeltall" }] : []),
      ],
    },
    {
      id: "mannskap",
      navn: "Mannskap",
      ikon: "kunder",
      valg: !har("mannskap") ? [] : [
        ...valg("Folk", leder ? [{ til: "/innstillinger/brukere", navn: "Folk" }] : []),
        ...valg("Maskiner", [{ til: "/maskiner", navn: "Maskiner" }]),
      ],
    },
    {
      id: "steder",
      navn: "Steder og kunder",
      ikon: "punkt",
      valg: har("sesongdrift")
        ? [...valg("Kunder", [{ til: "/kunder", navn: "Kunder" }]), ...valg("Steder", [{ til: "/steder", navn: "Steder" }])]
        : [],
    },
    {
      id: "innstillinger",
      navn: "Innstillinger",
      ikon: "innstillinger",
      nederst: true,
      valg: [
        ...valg("Bedriften", leder ? [{ til: "/innstillinger/bedrift", navn: "Bedriften" }] : []),
        // Maler og Folk hører til appene Bygg og Mannskap, men Folk trengs uansett for å gi folk tilgang.
        ...valg("Maler", leder && har("bygg") ? [{ til: "/sjekklister", navn: "Maler" }] : []),
        ...valg("Folk", leder && !har("mannskap") ? [{ til: "/innstillinger/brukere", navn: "Folk" }] : []),
        ...valg("Min konto", [{ til: "/innstillinger/konto", navn: "Min konto" }]),
      ],
    },
  ];
  const liste = alle.filter((a) => a.valg.length > 0);
  if (!erEnkeltApp(liste)) return liste;
  // Én app: ingen app-rad. Kunder og steder (felles for Brøyting) flyttes inn i appens egen meny, og Hjem
  // utgår, siden appen er hjemmet. Innstillinger nås fra tannhjulet i toppen.
  const enkelt = liste.find((a) => a.id in KJOPTE_APPER);
  if (!enkelt) return liste;
  const steder = liste.find((a) => a.id === "steder");
  const innst = liste.find((a) => a.id === "innstillinger");
  const stedValg: Valg[] = steder ? [{ navn: "Steder og kunder", sider: steder.valg.flatMap((v) => v.sider) }] : [];
  return [{ ...enkelt, valg: [...enkelt.valg, ...stedValg] }, ...(innst ? [innst] : [])];
}

function treffer(til: string, sti: string, exact?: boolean) {
  return exact ? sti === til : sti === til || sti.startsWith(til + "/");
}

export interface Aktiv {
  app: App;
  valg: Valg;
  side: Side | null;
}

// Appen og valget som passer stien best: lengste treff vinner, så /steder/123 hører til «Steder».
export function aktivApp(liste: App[], sti: string): Aktiv | null {
  let best: (Aktiv & { lengde: number }) | null = null;
  for (const app of liste)
    for (const v of app.valg) {
      for (const side of v.sider)
        if (treffer(side.til, sti, side.exact) && (!best || side.til.length > best.lengde)) best = { app, valg: v, side, lengde: side.til.length };
      for (const til of v.ogsa ?? [])
        if (treffer(til, sti) && (!best || til.length > best.lengde)) best = { app, valg: v, side: null, lengde: til.length };
    }
  return best && { app: best.app, valg: best.valg, side: best.side };
}

/** Alle sidene, flatt, for hurtigsøket. */
export function alleSider(liste: App[]): (Side & { app: App })[] {
  return liste.flatMap((app) => app.valg.flatMap((v) => v.sider.map((s) => ({ ...s, app }))));
}
