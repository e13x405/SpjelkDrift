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

export function Adressesok({
  verdi,
  onEndre,
  onVelg,
}: {
  verdi: string;
  onEndre: (tekst: string) => void;
  onVelg: (treff: Adressetreff) => void;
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
        <span className="mb-1 block text-sm text-muted">Adresse</span>
        <input
          value={verdi}
          onChange={(e) => {
            onEndre(e.target.value);
            setApen(true);
          }}
          onBlur={() => setTimeout(() => setApen(false), 150)}
          autoComplete="off"
          placeholder="Søk opp adresse"
          className="h-12 w-full rounded-control border border-line bg-surface px-4 text-text outline-none focus:border-link"
        />
      </label>
      {apen && treff.length > 0 && (
        <ul className="absolute z-20 mt-1 w-full overflow-hidden rounded-control border border-line bg-surface">
          {treff.map((t) => (
            <li key={t.tekst}>
              <button
                type="button"
                className="block min-h-12 w-full px-4 py-2 text-left hover:bg-raised"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onEndre(t.tekst);
                  onVelg(t);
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
