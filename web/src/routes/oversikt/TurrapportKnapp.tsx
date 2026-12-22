// Turrapport som PDF. Lederen velger hvem den er til, så en kunde aldri får se de andre kundenes steder.
import { useMutation, useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Ikon } from "../../ikoner";
import { api } from "../../lib/api";
import { stederQuery } from "../../lib/drift";
import { lagreFil } from "../../lib/nedlasting";
import type { Tur } from "../../lib/typer";
import { Skjemaark } from "../../Skjemaark";
import { SecondaryButton } from "../../ui";

const HELE = "hele";

interface Valg {
  id: string;
  navn: string;
  detalj: string;
}

async function lastNed(tur: Tur, valg: string, navn: string) {
  const [type, id] = valg.split(":");
  const query = type === "kunde" ? { customer_id: id } : type === "sted" ? { site_id: id } : {};
  const { data, response } = await api.GET("/api/sesongdrift/turer/{id}/rapport", { params: { path: { id: tur.id }, query }, parseAs: "blob" });
  if (!response.ok || !data) throw new Error(`Kunne ikke lage rapporten (${response.status})`);
  const dag = new Date(tur.started_at).toLocaleDateString("sv-SE");
  lagreFil(data as Blob, `turrapport-${navn.replace(/[^\p{L}\p{N}]+/gu, "-").toLowerCase()}-${dag}.pdf`);
}

/** `sted`: stedet Turlogg er filtrert på, som forslag. */
export function TurrapportKnapp({ tur, sted }: { tur: Tur; sted?: string }) {
  const [apen, setApen] = useState(false);
  const [valgt, setValgt] = useState("");
  const steder = useQuery(stederQuery);

  const valg = useMemo(() => {
    const alle = new Map((steder.data ?? []).map((s) => [s.id, s]));
    const kunder = new Map<string, { navn: string; steder: string[] }>();
    for (const stopp of tur.stops) {
      const s = alle.get(stopp.site_id);
      if (!s?.customer_id) continue;
      const k = kunder.get(s.customer_id) ?? { navn: s.customer_name ?? "Kunde", steder: [] };
      k.steder.push(stopp.name);
      kunder.set(s.customer_id, k);
    }
    const ut: Valg[] = [...kunder].map(([id, k]) => ({ id: `kunde:${id}`, navn: k.navn, detalj: `Kunde · ${k.steder.join(", ")}` }));
    ut.push(...tur.stops.map((s) => ({ id: `sted:${s.site_id}`, navn: s.name, detalj: ["Bare dette stedet", s.address].filter(Boolean).join(" · ") })));
    ut.push({ id: HELE, navn: "Hele turen", detalj: "Til internt bruk, viser alle kundene" });
    return ut;
  }, [tur, steder.data]);

  const pdf = useMutation({
    mutationFn: () => lastNed(tur, valgt, valgt === HELE ? (tur.route_name ?? "hele-turen") : (valg.find((v) => v.id === valgt)?.navn ?? "tur")),
    onSuccess: () => setApen(false),
  });

  function apne() {
    pdf.reset();
    setValgt(sted && tur.stops.some((s) => s.site_id === sted) ? `sted:${sted}` : "");
    setApen(true);
  }

  return (
    <>
      <SecondaryButton type="button" onClick={apne}>
        <Ikon navn="dokument" />
        Turrapport (PDF)
      </SecondaryButton>
      <Skjemaark
        apen={apen}
        onLukk={() => setApen(false)}
        tittel="Turrapport"
        beskrivelse="Når bilen var på stedet, med kart. Kunden ser bare sine egne steder."
        lagreTekst="Last ned"
        ventetekst="Lager rapport …"
        onLagre={() => pdf.mutate()}
        kanLagre={!!valgt}
        pending={pdf.isPending}
        feil={pdf.error?.message}
      >
        <fieldset>
          <legend className="mb-2 text-sm font-semibold">Hvem er rapporten til?</legend>
          <div className="divide-y divide-line overflow-hidden rounded-card bg-surface">
            {valg.map((v) => (
              <label key={v.id} className="flex min-h-14 cursor-pointer items-center gap-3 px-4 py-2 hover:bg-raised has-checked:bg-accent-bg">
                <input type="radio" name="turrapport" value={v.id} checked={v.id === valgt} onChange={() => setValgt(v.id)} className="size-5 shrink-0 accent-link" />
                <span className="min-w-0">
                  <span className="block truncate font-semibold">{v.navn}</span>
                  <span className="block truncate text-sm text-muted">{v.detalj}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      </Skjemaark>
    </>
  );
}
