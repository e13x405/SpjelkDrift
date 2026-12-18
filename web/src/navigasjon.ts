// Menyen i web: fem områder, hvert med sine faner. Sidene og adressene er de samme som før; menyen viser bare
// områdene, og fanene øverst på siden viser resten. Faner merket `mer` ligger under «Mer», så det vanlige
// står fremme og det avanserte er ett trykk unna. Moduler som er av, gir ingen fane.
import type { IkonNavn } from "./ikoner";

export interface Fane {
  til: string;
  navn: string;
  ikon: IkonNavn;
  mer?: boolean;
  exact?: boolean;
}

export interface Omrade {
  id: string;
  navn: string;
  ikon: IkonNavn;
  faner: Fane[];
}

export interface Tilgang {
  moduler: string[];
  rolle?: string;
  admin: boolean;
}

export function omrader({ moduler, rolle, admin }: Tilgang): Omrade[] {
  const har = (m: string) => moduler.includes(m);
  const leder = admin || rolle === "driftsleder";
  const vis = (betingelse: boolean, fane: Fane) => (betingelse ? [fane] : []);

  const alle: Omrade[] = [
    {
      id: "idag",
      navn: "I dag",
      ikon: "oversikt",
      faner: [
        { til: "/", navn: "I dag", ikon: "oversikt", exact: true },
        ...vis(har("sesongdrift"), { til: "/utkall", navn: "Kall ut", ikon: "bjelle" }),
        ...vis(har("sesongdrift"), { til: "/turlogg", navn: "Turlogg", ikon: "rute" }),
        ...vis(har("rapport"), { til: "/rapport", navn: "Nøkkeltall", ikon: "rapport" }),
      ],
    },
    {
      id: "oppfolging",
      navn: "Oppfølging",
      ikon: "oppgave",
      faner: [
        { til: "/oppgaver", navn: "Oppgaver", ikon: "oppgave" },
        { til: "/avvik", navn: "Avvik", ikon: "avvik" },
        { til: "/kontrollrapporter", navn: "Kontrollrapporter", ikon: "rapport" },
        ...vis(har("hms"), { til: "/hms", navn: "Uønskede hendelser", ikon: "avvik" }),
        { til: "/kontroll", navn: "Kontroll", ikon: "brann" },
        { til: "/arshjul", navn: "Årshjul", ikon: "arshjul" },
        ...vis(har("vedlikehold"), { til: "/vedlikehold", navn: "Vedlikeholdsplan", ikon: "verktoy", mer: true }),
        ...vis(har("brannvern"), { til: "/brannvern", navn: "Brannvern", ikon: "brann", mer: true }),
        { til: "/maskiner", navn: "Maskiner", ikon: "verktoy", mer: true },
        { til: "/objekter", navn: "Objekter og QR", ikon: "objekt", mer: true },
      ],
    },
    {
      id: "kunder",
      navn: "Kunder og steder",
      ikon: "kunder",
      faner: har("sesongdrift")
        ? [
            { til: "/kunder", navn: "Kunder", ikon: "kunder" },
            { til: "/steder", navn: "Steder", ikon: "punkt" },
            { til: "/ruter", navn: "Ruter", ikon: "rute" },
          ]
        : [],
    },
    {
      id: "timer",
      navn: har("timer") && har("sesongdrift") ? "Timer og faktura" : har("timer") ? "Timer" : "Faktura",
      ikon: "klokke",
      faner: [
        ...vis(har("timer"), { til: "/timer", navn: "Timer", ikon: "klokke" }),
        ...vis(har("sesongdrift"), { til: "/fakturagrunnlag", navn: "Fakturagrunnlag", ikon: "rapport" }),
      ],
    },
    {
      id: "innstillinger",
      navn: "Innstillinger",
      ikon: "innstillinger",
      faner: [
        ...vis(leder, { til: "/innstillinger/bedrift", navn: "Bedriften", ikon: "bygg" }),
        ...vis(leder, { til: "/innstillinger/brukere", navn: "Brukere", ikon: "kunder" }),
        ...vis(leder, { til: "/sjekklister", navn: "Maler", ikon: "sjekkliste" }),
        { til: "/innstillinger/konto", navn: "Min konto", ikon: "innstillinger" },
        ...vis(admin, { til: "/innstillinger/moduler", navn: "Moduler", ikon: "innstillinger", mer: true }),
        ...vis(leder, { til: "/innstillinger/endringslogg", navn: "Endringslogg", ikon: "klokke", mer: true }),
        ...vis(admin, { til: "/innstillinger/support", navn: "Support-tilgang", ikon: "kunder", mer: true }),
      ],
    },
  ];
  return alle.filter((o) => o.faner.length > 0);
}

// Fanen som passer stien best: lengste treff vinner, så /steder/123 hører til «Steder».
export function aktivFane(liste: Omrade[], sti: string): { omrade: Omrade; fane: Fane } | null {
  let best: { omrade: Omrade; fane: Fane } | null = null;
  for (const omrade of liste)
    for (const fane of omrade.faner) {
      const treff = fane.exact ? sti === fane.til : sti === fane.til || sti.startsWith(fane.til + "/");
      if (treff && (!best || fane.til.length > best.fane.til.length)) best = { omrade, fane };
    }
  return best;
}
