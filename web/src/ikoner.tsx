// Strekikoner fra designet. Fargen følger teksten (currentColor).
const stier = {
  sjekk: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  oversikt: <path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />,
  rute: (
    <>
      <circle cx="6" cy="19" r="2" />
      <circle cx="18" cy="5" r="2" />
      <path d="M8 19h8a3 3 0 0 0 0-6H8a3 3 0 0 1 0-6h8" />
    </>
  ),
  kunder: (
    <>
      <circle cx="9" cy="8" r="3.5" />
      <path d="M2 20c1-3.5 3.8-5 7-5s6 1.5 7 5" />
      <circle cx="17" cy="9" r="2.5" />
      <path d="M17 14c2.5 0 4.2 1.4 5 4" />
    </>
  ),
  kamera: (
    <>
      <path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z" />
      <circle cx="12" cy="13" r="3.5" />
    </>
  ),
  innstillinger: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1" />
    </>
  ),
  rapport: <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />,
  vei: <path d="M8 3L4 21M16 3l4 18M12 5v3M12 11v3M12 17v3" />,
  omrade: <path d="M4 6l7-3 9 4-2 11-12 2z" />,
  punkt: (
    <>
      <path d="M12 21s7-6.5 7-12a7 7 0 0 0-14 0c0 5.5 7 12 7 12z" />
      <circle cx="12" cy="9" r="2.5" />
    </>
  ),
  angre: (
    <>
      <path d="M9 14L4 9l5-5" />
      <path d="M4 9h10a6 6 0 0 1 0 12h-3" />
    </>
  ),
  gjenta: (
    <>
      <path d="M15 14l5-5-5-5" />
      <path d="M20 9H10a6 6 0 0 0 0 12h3" />
    </>
  ),
  penn: <path d="M4 20l1-5L16.5 3.5a2.1 2.1 0 0 1 3 0l1 1a2.1 2.1 0 0 1 0 3L9 19zM14 6l4 4" />,
  hand: <path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V11V4a1.5 1.5 0 0 1 3 0v7V5.5a1.5 1.5 0 0 1 3 0V12V8.5a1.5 1.5 0 0 1 3 0V15a7 7 0 0 1-7 7h-1c-2.5 0-4-1-5.5-3.5L4 14.5a1.5 1.5 0 0 1 2.600-1.5L8 15" />,
  ramme: <path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M9 12h6M12 9v6" />,
  pluss: <path d="M12 5v14M5 12h14" />,
  lagre: <path d="M5 12l5 5 9-10" />,
  spill: <path d="M8 5l11 7-11 7z" />,
  pause: <path d="M9 5v14M15 5v14" />,
  opp: <path d="M6 15l6-6 6 6" />,
  ned: <path d="M6 9l6 6 6-6" />,
  forrige: <path d="M15 6l-6 6 6 6" />,
  neste: <path d="M9 6l6 6-6 6" />,
  fjern: <path d="M6 6l12 12M18 6L6 18" />,
  dra: <path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01" strokeWidth="3" />,
  sok: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="M20 20l-4-4" />
    </>
  ),
  slett: <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" />,
  oppgave: <path d="M9 11l3 3 8-8M20 12v7a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h11" />,
  avvik: <path d="M12 3l10 18H2zM12 10v5M12 18v.5" />,
  objekt: <path d="M12 3l8 4.5v9L12 21l-8-4.5v-9zM12 12l8-4.5M12 12v9M12 12L4 7.5" />,
  sjekkliste: <path d="M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2" />,
  meny: <path d="M4 6h16M4 12h16M4 18h16" />,
  brann: <path d="M12 3c1 3 5 5 5 10a5 5 0 0 1-10 0c0-2 1-3.5 2-4.5 0 2 1 3 2 3 0-3-1-5 1-8.5z" />,
  verktoy: <path d="M14.5 6.5a4 4 0 0 0 5 5L21 13l-8 8-3-3 8-8M14.5 6.5L13 5l-2 2M3 21l6-6" />,
  klokke: <path d="M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18zM12 7v5l3 2" />,
  arshjul: <path d="M12 3a9 9 0 1 0 9 9M12 3v9l6 3M17 3h4v4" />,
  dokument: <path d="M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6" />,
  signer: <path d="M3 21h18M5 17l10-10 3 3-10 10H5zM13 9l3 3" />,
  passnokkel: (
    <>
      <circle cx="9" cy="8" r="4" />
      <path d="M2 21c.8-4 3.4-6 7-6 1 0 1.9.1 2.8.4" />
      <circle cx="18" cy="12" r="3" />
      <path d="M18 15v7M18 19h2" />
    </>
  ),
  lenke: <path d="M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1" />,
  kopier: <path d="M9 9h11v11H9zM5 15H4V4h11v1" />,
  bjelle: <path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 21h4" />,
  bygg: <path d="M4 21V5l8-2v18M12 9l8 2v10M2 21h20M7 8h2M7 12h2M7 16h2M15 14h2M15 17h2" />,
  sno: <path d="M12 2v20M3.3 7l17.4 10M3.3 17L20.7 7M9 4l3 2 3-2M9 20l3-2 3 2" />,
  kort: <path d="M3 6h18v13H3zM3 10h18M7 15h3" />,
  loggut: <path d="M9 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h4M16 8l4 4-4 4M20 12H9" />,
};

export type IkonNavn = keyof typeof stier;

export function Ikon({ navn, className }: { navn: IkonNavn; className?: string }) {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={"shrink-0 " + (className ?? "")}
    >
      {stier[navn]}
    </svg>
  );
}
