// Adressesøk mot Kartverkets åpne adresse-API (gratis, ingen nøkkel).
import { useEffect, useState } from "react";

export interface Adressetreff {
  tekst: string;
  lon: number;
  lat: number;
}

interface GeonorgeSvar {
  adresser: {
    adressetekst: string;
    postnummer: string;
    poststed: string;
    representasjonspunkt: { lat: number; lon: number };
  }[];
}

export async function sok(tekst: string, signal?: AbortSignal): Promise<Adressetreff[]> {
  const url = new URL("https://ws.geonorge.no/adresser/v1/sok");
  url.searchParams.set("sok", tekst);
  url.searchParams.set("fuzzy", "true");
  url.searchParams.set("treffPerSide", signal ? "6" : "1");
  url.searchParams.set("utkoordsys", "4258");
  const svar = await fetch(url, { signal });
  if (!svar.ok) return [];
  const data = (await svar.json()) as GeonorgeSvar;
  return data.adresser.map((a) => ({
    tekst: `${a.adressetekst}, ${a.postnummer} ${a.poststed}`,
    lon: a.representasjonspunkt.lon,
    lat: a.representasjonspunkt.lat,
  }));
}

const likt = (s: string) => s.toLocaleLowerCase("nb").replace(/[\s,]+/g, " ").trim();

/** Finner punktet til en adresse som alt er skrevet. Svarer bare når det ikke er tvil om hvilken som menes. */
export async function finnAdresse(tekst: string, signal: AbortSignal): Promise<Adressetreff | null> {
  const hel = likt(tekst);
  if (!hel) return null;
  const treff = await sok(tekst, signal);
  const helt = treff.find((t) => likt(t.tekst) === hel);
  if (helt) return helt;
  // Uten poststed kan «Storgata 1» ligge i mange kommuner.
  const gate = treff.filter((t) => likt(t.tekst.split(",")[0]) === hel);
  return gate.length === 1 && treff.length === 1 ? gate[0] : null;
}

/** Adressen nærmest et punkt i kartet, som forslag til navn. Null når det ikke er noen i nærheten. */
export async function adresseVed(p: [number, number] | number[], radius = 80): Promise<{ adresse: string; vei: string } | null> {
  const url = new URL("https://ws.geonorge.no/adresser/v1/punktsok");
  url.searchParams.set("lon", p[0].toFixed(6));
  url.searchParams.set("lat", p[1].toFixed(6));
  url.searchParams.set("radius", String(radius));
  url.searchParams.set("treffPerSide", "1");
  url.searchParams.set("utkoordsys", "4258");
  try {
    const svar = await fetch(url, { signal: AbortSignal.timeout(4000) });
    if (!svar.ok) return null;
    const a = ((await svar.json()) as { adresser?: { adressetekst: string; adressenavn?: string }[] }).adresser?.[0];
    return a ? { adresse: a.adressetekst, vei: a.adressenavn ?? "" } : null;
  } catch {
    return null;
  }
}

export function Adressesok({
  etikett = "Adresse",
  verdi,
  onEndre,
  onVelg,
  autoFocus,
}: {
  etikett?: string;
  verdi: string;
  onEndre: (tekst: string) => void;
  onVelg?: (treff: Adressetreff) => void;
  autoFocus?: boolean;
}) {
  const [treff, setTreff] = useState<Adressetreff[]>([]);
  const [apen, setApen] = useState(false);

  useEffect(() => {
    if (!apen || verdi.trim().length < 3) return setTreff([]);
    const avbryt = new AbortController();
    const t = setTimeout(() => {
      sok(verdi.trim(), avbryt.signal).then(setTreff, () => setTreff([]));
    }, 250);
    return () => {
      clearTimeout(t);
      avbryt.abort();
    };
  }, [verdi, apen]);

  return (
    <div className="relative">
      <label className="block">
        <span className="mb-1.5 block text-sm text-muted">{etikett}</span>
        <input
          value={verdi}
          autoFocus={autoFocus}
          onChange={(e) => {
            onEndre(e.target.value);
            setApen(true);
          }}
          onKeyDown={(e) => {
            // Enter velger det øverste treffet i stedet for å lagre skjemaet.
            if (e.key !== "Enter" || !apen || treff.length === 0) return;
            e.preventDefault();
            onEndre(treff[0].tekst);
            onVelg?.(treff[0]);
            setApen(false);
          }}
          onBlur={() => setTimeout(() => setApen(false), 150)}
          autoComplete="off"
          placeholder="Søk opp adresse"
          className="h-12 w-full rounded-control border border-line bg-bg px-4 text-text outline-none focus:border-text"
        />
      </label>
      {apen && treff.length > 0 && (
        <ul className="absolute z-20 mt-1 w-full overflow-hidden rounded-control border border-line bg-bg">
          {treff.map((t) => (
            <li key={t.tekst}>
              <button
                type="button"
                className="block min-h-12 w-full px-4 py-2 text-left hover:bg-raised"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onEndre(t.tekst);
                  onVelg?.(t);
                  setApen(false);
                }}
              >
                {t.tekst}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
