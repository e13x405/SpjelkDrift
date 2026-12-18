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
  // Andre adresser som hører til fanen (for eksempel byggsiden under et sted).
  ogsa?: RegExp;
}

export interface Omrade {
  id: string;
  navn: string;
  ikon: IkonNavn;
  faner: Fane[];
  // Hvilken arbeidsflate området hører til. «idag» og «innstillinger» står utenfor flatene.
  flate: FlateId;
}

// Appen er delt i tre arbeidsflater etter hva man holder på med. Samme innlogging og samme data, men man ser
// bare menyen til den flaten man jobber i. Byttet ligger øverst i menyen.
export type FlateId = "idag" | "broyting" | "bygg" | "penger" | "innstillinger";

export interface Flate {
  id: Exclude<FlateId, "idag" | "innstillinger">;
  navn: string;
  kort: string;
}

export const FLATER: Flate[] = [
  { id: "broyting", navn: "Brøyting og drift", kort: "Brøyting" },
  { id: "bygg", navn: "Bygg og kontroll", kort: "Bygg" },
  { id: "penger", navn: "Timer og penger", kort: "Penger" },
];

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
      flate: "idag",
      faner: [{ til: "/", navn: "I dag", ikon: "oversikt", exact: true }],
    },
    // Brøyting og drift: kundene, rutene og de som kjører.
    {
      id: "kunder",
      navn: "Kunder og steder",
      ikon: "kunder",
      flate: "broyting",
      faner: har("sesongdrift")
        ? [
            { til: "/kunder", navn: "Kunder", ikon: "kunder" },
            { til: "/steder", navn: "Steder", ikon: "punkt" },
            { til: "/ruter", navn: "Ruter", ikon: "rute" },
            { til: "/turlogg", navn: "Turer", ikon: "rute" },
          ]
        : [],
    },
    {
      id: "mannskap",
      navn: "Mannskap og maskiner",
      ikon: "verktoy",
      flate: "broyting",
      faner: [
        ...vis(har("sesongdrift"), { til: "/utkall", navn: "Kall ut", ikon: "bjelle" }),
        { til: "/maskiner", navn: "Maskiner", ikon: "verktoy" },
      ],
    },
    // Bygg og kontroll: det som skal følges opp, kontrolleres og planlegges.
    {
      id: "oppfolging",
      navn: "Oppfølging",
      ikon: "oppgave",
      flate: "bygg",
      faner: [
        { til: "/oppgaver", navn: "Oppgaver", ikon: "oppgave" },
        { til: "/avvik", navn: "Avvik", ikon: "avvik" },
        ...vis(har("hms"), { til: "/hms", navn: "Uønskede hendelser", ikon: "avvik" }),
      ],
    },
    {
      id: "kontroll",
      navn: "Kontroll av utstyr",
      ikon: "brann",
      flate: "bygg",
      faner: [
        { til: "/kontroll", navn: "Byggene", ikon: "brann", ogsa: /^\/steder\/[^/]+\/bygget/ },
        { til: "/objekter", navn: "Objekter og QR", ikon: "objekt" },
        ...vis(har("brannvern"), { til: "/brannvern", navn: "Brannvern", ikon: "brann" }),
        ...vis(leder, { til: "/sjekklister", navn: "Maler", ikon: "sjekkliste", mer: true }),
      ],
    },
    {
      id: "planlagt",
      navn: "Planlagt",
      ikon: "arshjul",
      flate: "bygg",
      faner: [
        { til: "/arshjul", navn: "Årshjul", ikon: "arshjul" },
        ...vis(har("vedlikehold"), { til: "/vedlikehold", navn: "Vedlikeholdsplan", ikon: "verktoy" }),
      ],
    },
    // Timer og penger.
    {
      id: "penger",
      navn: har("timer") ? "Timer og faktura" : "Faktura",
      ikon: "klokke",
      flate: "penger",
      faner: [
        ...vis(har("timer"), { til: "/timer", navn: "Timer", ikon: "klokke" }),
        ...vis(har("sesongdrift"), { til: "/fakturagrunnlag", navn: "Fakturagrunnlag", ikon: "rapport" }),
        ...vis(har("rapport"), { til: "/rapport", navn: "Nøkkeltall", ikon: "rapport" }),
      ],
    },
    {
      id: "innstillinger",
      navn: "Innstillinger",
      ikon: "innstillinger",
      flate: "innstillinger",
      faner: [
        ...vis(leder, { til: "/innstillinger/bedrift", navn: "Bedriften", ikon: "bygg" }),
        ...vis(leder, { til: "/innstillinger/brukere", navn: "Brukere", ikon: "kunder" }),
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
      if (fane.ogsa?.test(sti)) return { omrade, fane };
      const treff = fane.exact ? sti === fane.til : sti === fane.til || sti.startsWith(fane.til + "/");
      if (treff && (!best || fane.til.length > best.fane.til.length)) best = { omrade, fane };
    }
  return best;
}
