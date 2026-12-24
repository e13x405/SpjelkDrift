// Bildene sjåføren har tatt på turen, med sted og klokkeslett. Lederen kan slette et bilde som ikke skulle vært der.
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { Visning } from "../../Bildevindu";
import { Ikon } from "../../ikoner";
import { Markor } from "../../kart/Markor";
import { api } from "../../lib/api";
import { useRolle } from "../../lib/apper";
import { bekreft } from "../../lib/bekreft";
import { sammeAvvik, settOrdnet, turAvvikQuery } from "../../lib/drift";
import { avvikNavn, datoOgKlokke, klokke } from "../../lib/tekst";
import type { Tur } from "../../lib/typer";
import { ErrorText, TextButton } from "../../ui";
import { Bilde } from "../kjerne/Bilder";

export type Turbilde = Tur["photos"][number];

/** Stedet bildet hører til, eller «Underveis». */
export const bildeSted = (tur: Tur, b: Turbilde) => tur.stops.find((s) => s.site_id === b.site_id)?.name ?? "Underveis";

const nar = (iso: string) => datoOgKlokke(iso, { weekday: "long", day: "numeric", month: "long" });

/** Alt vi vet om et bilde fra turen, til den store visningen. */
function turVisning(tur: Tur, b: Turbilde): Visning {
  const sted = tur.stops.find((s) => s.site_id === b.site_id);
  return {
    id: b.id,
    tittel: b.kind ? avvikNavn[b.kind] : "Bilde",
    fakta: [
      ["Sted", bildeSted(tur, b)],
      ["Adresse", sted?.address],
      ["Tatt", nar(b.taken_at)],
      ["Sjåfør", tur.user_name],
      ["Rute", tur.route_name],
      ["Oppfølging", b.handled ? "Ordnet" : "Ikke ordnet"],
    ],
    punkt:
      b.lat != null && b.lon != null
        ? { lat: b.lat, lon: b.lon, forklaring: "Der sjåføren satte nålen." }
        : sted && { lat: sted.lat, lon: sted.lon, forklaring: "Bildet har ikke eget punkt. Kartet viser stedet." },
  };
}

const bildeKort = (id: string) => `turbilde-${id}`;

/** Avvikene i kartet, der sjåføren satte nålen. Et trykk går til bildet i listen under. */
export function BildeMerker({ tur }: { tur: Tur }) {
  // Flere bilder av samme avvik har samme punkt, og får ett merke.
  return tur.photos.map(
    (b, i) =>
      tur.photos.findIndex((x) => sammeAvvik(x, b)) === i &&
      b.lat != null &&
      b.lon != null && (
        <Markor key={b.id} lon={b.lon} lat={b.lat}>
          <button
            type="button"
            title={`${b.kind ? avvikNavn[b.kind] : "Bilde"}, ${bildeSted(tur, b)} ${klokke(b.taken_at)}`}
            aria-label={`Vis bildet: ${b.kind ? avvikNavn[b.kind] : "Bilde"}, ${bildeSted(tur, b)} ${klokke(b.taken_at)}`}
            onClick={(e) => {
              e.stopPropagation();
              const kort = document.getElementById(bildeKort(b.id));
              kort?.scrollIntoView({ block: "center", behavior: "smooth" });
              kort?.querySelector("button")?.focus({ preventScroll: true });
            }}
            className="grid size-12 place-items-center"
          >
            <span className="grid size-7 place-items-center rounded-full border-2 border-bg bg-crit text-bg [&_svg]:size-4">
              <Ikon navn="kamera" />
            </span>
          </button>
        </Markor>
      ),
  );
}

export function TurBilder({ tur }: { tur: Tur }) {
  const qc = useQueryClient();
  const { leder } = useRolle();
  const slett = useMutation({
    meta: { melding: "Bildet er slettet" },
    mutationFn: async (id: string) => {
      const { error, response } = await api.DELETE("/api/sesongdrift/bilder/{id}", { params: { path: { id } } });
      if (!response.ok) throw new Error(error?.message ?? "Kunne ikke slette bildet");
    },
    onSuccess: () => oppdater(),
  });
  const apne = useMutation({
    meta: { melding: "Avviket står på Hjem igjen" },
    mutationFn: (b: Turbilde) => settOrdnet(tur.photos.filter((x) => x.handled && (x.id === b.id || sammeAvvik(x, b))).map((x) => x.id), false),
    onSettled: () => oppdater(),
  });
  const oppdater = () => Promise.all([qc.invalidateQueries({ queryKey: ["tur", tur.id] }), qc.invalidateQueries({ queryKey: turAvvikQuery.queryKey })]);
  if (tur.photos.length === 0) return null;
  const visning = tur.photos.map((b) => turVisning(tur, b));
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-semibold text-muted">Bilder</h3>
      <ul className="flex flex-wrap gap-4">
        {tur.photos.map((b) => (
          <li key={b.id} id={bildeKort(b.id)} className="w-32">
            <Bilde id={b.id} className="h-24 w-32" blant={visning} />
            {b.kind && <p className="mt-1 text-sm font-semibold">{avvikNavn[b.kind]}</p>}
            <p className={"truncate text-sm " + (b.kind ? "text-muted" : "mt-1 font-semibold")} title={bildeSted(tur, b)}>
              {bildeSted(tur, b)}
            </p>
            <div className="flex items-center justify-between">
              <span className="tall text-sm text-muted">{klokke(b.taken_at)}</span>
              <TextButton
                disabled={slett.isPending}
                onClick={async () => {
                  if (await bekreft({ tekst: "Slette bildet?", detalj: "Det kan ikke hentes tilbake.", ja: "Slett" })) slett.mutate(b.id);
                }}
              >
                Slett
              </TextButton>
            </div>
            {b.handled && (
              <div className="flex items-center justify-between">
                <span className="text-sm text-muted">Ordnet</span>
                {leder && (
                  <TextButton disabled={apne.isPending} onClick={() => apne.mutate(b)}>
                    Åpne igjen
                  </TextButton>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
      <ErrorText>{slett.error?.message ?? apne.error?.message}</ErrorText>
    </section>
  );
}
