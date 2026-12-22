// «Tilpass Hjem»: slå kort av og på og flytt dem opp og ned. Valget gjelder bare den som er innlogget.
import { Ikon } from "../../ikoner";
import type { HjemKort } from "../../lib/hjem";
import { Switch } from "../../ui";

interface Props {
  alle: HjemKort[];
  skjult: (id: string) => boolean;
  vis: (id: string, paa: boolean) => void;
  /** Utelatt: rekkefølgen er fast. */
  flytt?: (id: string, retning: -1 | 1) => void;
  tilbakestill: () => void;
  lukk: () => void;
}

export function TilpassHjem({ alle, skjult, vis, flytt, tilbakestill, lukk }: Props) {
  return (
    <section className="rounded-card bg-surface p-6" aria-label="Tilpass Hjem">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Tilpass Hjem</h2>
          <p className="text-sm text-muted">Velg hva du vil se. Gjelder bare deg.</p>
        </div>
        <button type="button" onClick={lukk} className="h-12 rounded-control px-4 font-semibold text-link hover:bg-raised">
          Ferdig
        </button>
      </div>
      <ul className="mt-3">
        {alle.map((k, i) => (
          <li key={k.id} className="flex min-h-12 items-center gap-2 border-t border-line first:border-t-0">
            <span className="flex-1">
              {k.navn}
              {k.app === "sesong" && <span className="ml-2 text-sm text-muted">Sesong</span>}
            </span>
            {flytt && (
              <>
            <button type="button" aria-label={`Flytt ${k.navn} opp`} disabled={i === 0} onClick={() => flytt(k.id, -1)} className="grid size-12 place-items-center rounded-control hover:bg-raised disabled:opacity-30">
              <Ikon navn="opp" />
            </button>
            <button type="button" aria-label={`Flytt ${k.navn} ned`} disabled={i === alle.length - 1} onClick={() => flytt(k.id, 1)} className="grid size-12 place-items-center rounded-control hover:bg-raised disabled:opacity-30">
              <Ikon navn="ned" />
            </button>
              </>
            )}
            <Switch label={`Vis ${k.navn}`} checked={!skjult(k.id)} onChange={(p) => vis(k.id, p)} />
          </li>
        ))}
      </ul>
      <button type="button" onClick={tilbakestill} className="mt-3 h-12 rounded-control bg-raised px-4 font-semibold">
        Tilbakestill til standard
      </button>
    </section>
  );
}
