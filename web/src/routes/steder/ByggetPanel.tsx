// Kort om bygget på stedssiden: hvor mye utstyr som er registrert, med lenke til «Bygget».
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { Ikon } from "../../ikoner";
import { byggetQuery, lagreBygget, type Bygget } from "../../lib/bygget";
import { ErrorText } from "../../ui";

/** Raskt: velg type, etasje og antall, og trykk «Legg til». Resten av bygget røres ikke. */
function RaskLeggTil({ stedId, bygget }: { stedId: string; bygget: Bygget }) {
  const qc = useQueryClient();
  const valg = [
    ...bygget.types.map((t) => ({ nokkel: t.id, navn: t.name, typeId: t.id as string | null, bibliotek: null as string | null })),
    ...bygget.suggestions
      .filter((x) => !bygget.types.some((t) => t.name === x.name))
      .map((x) => ({ nokkel: `b:${x.key}`, navn: x.name, typeId: null, bibliotek: x.key as string | null })),
  ];
  const [nokkel, setNokkel] = useState(valg[0]?.nokkel ?? "");
  const [etasje, setEtasje] = useState(bygget.floors[0]?.id ?? "");
  const [antall, setAntall] = useState(1);
  const [nye, setNye] = useState<string[]>([]);
  const lagre = useMutation({
    meta: { melding: "Utstyret er lagt til" },
    mutationFn: () => {
      const v = valg.find((x) => x.nokkel === nokkel)!;
      const gulv = bygget.floors.length
        ? bygget.floors
        : [{ id: "", name: "1. etg.", counts: [] as { type_id: string; count: number }[] }];
      const floors = gulv.map((f) => {
        const counts: { type_id: string | null; library_key: string | null; count: number }[] = f.counts.map((c) => ({
          type_id: c.type_id,
          library_key: null,
          count: c.count,
        }));
        if (f.id === (etasje || "")) {
          const i = counts.findIndex((c) => (v.typeId ? c.type_id === v.typeId : false));
          if (i >= 0) counts[i].count += antall;
          else counts.push({ type_id: v.typeId, library_key: v.bibliotek, count: antall });
        }
        return { id: f.id || null, name: f.name, counts };
      });
      return lagreBygget(stedId, { floors });
    },
    onSuccess: (nytt) => {
      // Enhetene som ikke fantes før, med ID-en serveren foreslo (BS201).
      const for_ = new Set(bygget.units.map((u) => u.id));
      setNye(nytt.units.filter((u) => !for_.has(u.id)).map((u) => u.asset_code ?? u.name));
      void qc.invalidateQueries({ queryKey: ["bygget", stedId] });
      setAntall(1);
    },
  });
  if (valg.length === 0) return null;
  return (
    <div className="space-y-2 border-t border-line pt-3">
      <div className="text-sm font-medium">Legg til raskt</div>
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Type utstyr">
        {valg.map((v) => (
          <button
            key={v.nokkel}
            type="button"
            role="radio"
            aria-checked={nokkel === v.nokkel}
            onClick={() => setNokkel(v.nokkel)}
            className={"h-12 rounded-full border px-3 text-sm " + (nokkel === v.nokkel ? "border-text bg-bg font-medium" : "border-line hover:bg-raised")}
          >
            {v.navn}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {bygget.floors.length > 1 && (
          <select
            aria-label="Etasje"
            value={etasje}
            onChange={(e) => setEtasje(e.target.value)}
            className="h-12 rounded-control border border-line bg-bg px-2"
          >
            {bygget.floors.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        )}
        <div className="flex items-center">
          <button type="button" aria-label="Færre" onClick={() => setAntall(Math.max(1, antall - 1))} className="size-12 rounded-control border border-line text-lg hover:bg-raised">
            −
          </button>
          <span className="tall w-10 text-center font-semibold">{antall}</span>
          <button type="button" aria-label="Flere" onClick={() => setAntall(Math.min(500, antall + 1))} className="size-12 rounded-control border border-line text-lg hover:bg-raised">
            +
          </button>
        </div>
        <button
          type="button"
          disabled={lagre.isPending || !nokkel}
          onClick={() => lagre.mutate()}
          className="inline-flex h-12 items-center rounded-control bg-action px-4 font-semibold text-on-action disabled:opacity-40"
        >
          Legg til
        </button>
      </div>
      <ErrorText>{lagre.error?.message}</ErrorText>
      {nye.length > 0 && (
        <p className="text-sm" aria-live="polite">
          Lagt til: <span className="tall font-mono font-semibold">{nye.join(", ")}</span>
        </p>
      )}
    </div>
  );
}

export function ByggetPanel({ stedId }: { stedId: string }) {
  const bygget = useQuery(byggetQuery(stedId));
  const b = bygget.data;
  return (
    <div className="space-y-2 rounded-control border border-line p-3">
      <div className="font-semibold">Bygget</div>
      <p className="text-sm text-muted">
        {!b
          ? " "
          : b.total
            ? `${b.total} enheter i ${b.floors.length} ${b.floors.length === 1 ? "etasje" : "etasjer"}. Kontrollene følger av typen.`
            : "Skriv hvor mange slanger, dører, nødlys og slukkere hver etasje har, så følger kontrollene av seg selv."}
      </p>
      <Link
        to="/steder/$id/bygget"
        params={{ id: stedId }}
        className="inline-flex min-h-12 items-center gap-2 rounded-control px-3 font-semibold text-link hover:bg-raised"
      >
        <Ikon navn="bygg" />
        {b?.total ? "Åpne bygget" : "Registrer utstyret"}
      </Link>
      {b && <RaskLeggTil key={stedId} stedId={stedId} bygget={b} />}
    </div>
  );
}
