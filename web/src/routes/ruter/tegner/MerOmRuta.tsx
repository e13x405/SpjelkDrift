// Det man sjelden trenger når ruta tegnes: maskin, bytte for én natt, kopi, deling, sammenslåing og rapport.
import type { ReactNode } from "react";
import type { Rute } from "../../../lib/typer";
import { Utvid } from "../../../ui";
import { Velger, type Valg } from "../../../Velger";
import { ByttEnNatt } from "../ByttEnNatt";
import { RodeRapport } from "../RodeRapport";

export function MerOmRuta({
  rute,
  andre,
  sjaforer,
  maskiner,
  maskin,
  onMaskin,
  kanDele,
  onDel,
  kopitekst,
  onKopier,
  onSlaSammen,
}: {
  rute: Rute | null;
  /** Rutene som kan slås sammen med denne. */
  andre: Rute[];
  sjaforer: Valg[];
  maskiner: Valg[];
  maskin: string;
  onMaskin: (id: string) => void;
  kanDele: boolean;
  onDel: () => void;
  kopitekst: string;
  /** Null når det ikke er noe å kopiere, eller noe lagres. */
  onKopier: (() => void) | null;
  onSlaSammen: (r: Rute) => void;
}) {
  return (
    <div className="space-y-4 px-1 pt-1 pb-2">
      {(maskiner.length > 0 || maskin) && (
        <Velger etikett="Fast maskin" plassholder="Søk maskin" valg={maskiner} verdi={maskin} onVelg={onMaskin} tomValg="Ingen fast maskin" />
      )}
      {andre.length > 0 && (
        <Velger
          etikett="Slå sammen med en annen rute"
          plassholder="Velg rute"
          valg={andre.map((r) => ({ id: r.id, navn: r.name, detalj: `${r.site_ids.length} ${r.site_ids.length === 1 ? "sted" : "steder"}` }))}
          verdi=""
          onVelg={(id) => {
            const r = andre.find((x) => x.id === id);
            if (r) onSlaSammen(r);
          }}
          tomEtterValg
        />
      )}
      <div className="divide-y divide-line border-y border-line">
        <Rad onClick={onDel} disabled={!kanDele} om="Velg i kartet hva som skal over i en ny rute">
          Del ruta i to
        </Rad>
        {rute && (
          <Rad onClick={onKopier ?? undefined} disabled={!onKopier} om="Med de samme stedene og veiene">
            {kopitekst}
          </Rad>
        )}
        {rute && <ByttEnNatt rute={rute} sjaforer={sjaforer} maskiner={maskiner} className="px-2" />}
        {rute && (
          <Utvid tittel="Rapport og deling" className="px-2">
            <div className="pb-3">
              <RodeRapport ruteId={rute.id} ruteNavn={rute.name} />
            </div>
          </Utvid>
        )}
      </div>
    </div>
  );
}

function Rad({ om, children, ...rest }: { om: string; children: ReactNode } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" {...rest} className="block min-h-14 w-full px-2 py-2 text-left hover:bg-surface disabled:opacity-40">
      <span className="block font-medium">{children}</span>
      <span className="block text-sm text-muted">{om}</span>
    </button>
  );
}
