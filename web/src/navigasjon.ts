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
  /** Andre adresser som hører til valget uten å vises som egen side, f.eks. /steder under Steder og kunder. */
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

export function apper({ moduler, rolle, admin }: Tilgang): App[] {
  const har = (m: string) => moduler.includes(m);
  const leder = admin || rolle === "driftsleder";
  // Live er midlertidig skjult når bedriften bare har Sesong, for da viser Hjem det samme mens det brøytes. Siden
  // ligger fortsatt på /live. Sett `visLive` til `leder` for å få den tilbake i menyen. Bare ledere får se hvor bilene er.
  const visLive = leder && (har("bygg") || har("penger") || har("mannskap"));
  const hvis = <T>(betingelse: boolean, ting: T): T[] => (betingelse ? [ting] : []);
  const valg = (navn: string, sider: Side[], ogsa?: string[]): Valg[] => (sider.length > 0 ? [{ navn, sider, ogsa }] : []);

  const alle: App[] = [
    {
      id: "hjem",
      navn: "Hjem",
      ikon: "oversikt",
      valg: valg("I dag", [{ til: "/", navn: visLive ? "I dag" : "Hjem", exact: true }], visLive ? [] : ["/live", "/utkall"]),
    },
    {
      id: "broyting",
      navn: "Sesong",
      ikon: "sno",
      valg: har("sesongdrift")
        ? [
            ...valg("Live", visLive ? [{ til: "/live", navn: "Live" }] : [], ["/utkall"]),
            ...valg("Ruter", [{ til: "/ruter", navn: "Ruter" }]),
            ...valg("Turlogg", [{ til: "/turlogg", navn: "Turlogg" }]),
            ...valg("Å fakturere", leder ? [{ til: "/a-fakturere", navn: "Å fakturere" }] : []),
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
      navn: leder ? "Steder og kunder" : "Steder",
      ikon: "punkt",
      valg: har("sesongdrift")
        ? // Én liste: kundene, med stedene sine under seg. Bare ledere ser kundene.
          valg(leder ? "Steder og kunder" : "Steder", [{ til: "/kunder", navn: leder ? "Steder og kunder" : "Steder" }], ["/steder"])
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
  return alle.filter((a) => a.valg.length > 0);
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
