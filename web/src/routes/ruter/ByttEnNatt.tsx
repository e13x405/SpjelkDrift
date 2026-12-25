// Bytte av sjåfør eller maskin for én natt. Lagres med en gang og endrer ikke den faste tildelingen.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Ikon } from "../../ikoner";
import { leggIListe, ruterQuery, settNatt, slettNatt } from "../../lib/drift";
import type { Rute } from "../../lib/typer";
import { ErrorText, Field, SecondaryButton, Utvid } from "../../ui";
import { Velger, type Valg } from "../../Velger";
import { TilgangVarsel } from "./Tilgang";

export function ByttEnNatt({ rute, sjaforer, maskiner, className }: { rute: Rute; sjaforer: Valg[]; maskiner: Valg[]; className?: string }) {
  const qc = useQueryClient();
  // Ruta kan være eldre enn lista, som får byttene fra serveren etter hver lagring.
  const na = useQuery(ruterQuery).data?.find((r) => r.id === rute.id) ?? rute;
  const [dato, setDato] = useState(() => new Date().toLocaleDateString("sv-SE"));
  // Til man velger noe, vises de som er satt opp den natten.
  const [valgt, setValgt] = useState<{ sjafor?: string; maskin?: string }>({});
  const satt = na.nights.find((n) => n.date === dato)?.assignment ?? na.assignment;
  const sjafor = valgt.sjafor ?? satt.user_id ?? "";
  const maskin = valgt.maskin ?? satt.equipment_id ?? "";
  const bytt = useMutation({
    meta: { melding: () => "Byttet er lagret" },
    mutationFn: () => settNatt(rute.id, dato, { user_id: sjafor || null, equipment_id: maskin || null }),
    onSuccess: (r) => (leggIListe(qc, "ruter", r), setValgt({})),
  });
  const fjern = useMutation({
    meta: { melding: () => "Byttet er fjernet" },
    mutationFn: (d: string) => slettNatt(rute.id, d),
    onSuccess: (r) => leggIListe(qc, "ruter", r),
  });
  return (
    <Utvid className={className} open={na.nights.length > 0} tittel={`Bytt for én natt${na.nights.length ? ` (${na.nights.length})` : ""}`}>
      <div className="space-y-3 pb-3">
        {na.nights.length > 0 && (
          <ul className="divide-y divide-line">
            {na.nights.map((b) => (
              <li key={b.date} className="flex items-center gap-2 py-1">
                <div className="min-w-0 flex-1">
                  <div className="font-semibold">{new Date(b.date + "T12:00:00").toLocaleDateString("nb-NO", { weekday: "short", day: "numeric", month: "short" })}</div>
                  <div className="truncate text-sm text-muted">{[b.assignment.user_name ?? "Ingen sjåfør", b.assignment.equipment_name ?? "ingen maskin"].join(" · ")}</div>
                </div>
                <button
                  type="button"
                  aria-label={`Fjern bytte ${b.date}`}
                  title="Fjern byttet"
                  onClick={() => fjern.mutate(b.date)}
                  disabled={fjern.isPending}
                  className="grid size-12 place-items-center rounded-control text-muted hover:bg-raised disabled:opacity-30"
                >
                  <Ikon navn="fjern" />
                </button>
              </li>
            ))}
          </ul>
        )}
        <Field label="Natt" type="date" value={dato} onChange={(e) => (setDato(e.target.value), setValgt({}))} />
        <Velger etikett="Sjåfør denne natten" plassholder="Ingen" valg={sjaforer} verdi={sjafor} onVelg={(id) => setValgt((v) => ({ ...v, sjafor: id }))} tomValg="Ingen sjåfør" />
        {(maskiner.length > 0 || maskin) && (
          <Velger etikett="Maskin denne natten" plassholder="Ingen" valg={maskiner} verdi={maskin} onVelg={(id) => setValgt((v) => ({ ...v, maskin: id }))} tomValg="Ingen maskin" />
        )}
        <TilgangVarsel steder={na.site_ids} id={sjafor} navn={sjaforer.find((s) => s.id === sjafor)?.navn} />
        <ErrorText>{bytt.error?.message ?? fjern.error?.message}</ErrorText>
        <SecondaryButton
          onClick={() => bytt.mutate()}
          disabled={!dato || bytt.isPending || (sjafor === (satt.user_id ?? "") && maskin === (satt.equipment_id ?? ""))}
        >
          Lagre bytte
        </SecondaryButton>
      </div>
    </Utvid>
  );
}
