// Nytt utkall: hvilke ruter skal kjøres, og av hvem. Ferdig utfylt med rutene og sjåførene som er satt opp den dagen,
// så det vanlige er ett trykk. Ruter noen alt kjører, eller som er i et utkall fra før, er ikke valgt.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import type { Schemas } from "@spjelkdrift/api";
import { Ikon } from "../../ikoner";
import { liveQuery, ruterDatoQuery } from "../../lib/drift";
import { erGlemt } from "../../lib/live";
import { visMinutter } from "../../lib/tekst";
import { isoDato, plussDager } from "../../lib/timer";
import type { Rute } from "../../lib/typer";
import { sendUtkall, type Utkall } from "../../lib/utkall";
import { nyId } from "../../lib/uuid";
import { ErrorText, Laster, PrimaryButton, TextArea, TextButton } from "../../ui";
import { Segmenter, Velger } from "../../Velger";
import { TilgangVarsel, useTilgang } from "../ruter/Tilgang";
import { useSjaforer } from "../oversikt/RuteRad";

type Aktivitet = Schemas["TripActivity"];

/** Neste gang klokka er så mye: i dag, eller i morgen når det alt har passert. */
function nesteGang(kl: string): Date {
  const [t, m] = kl.split(":").map(Number);
  const d = new Date();
  d.setHours(t, m, 0, 0);
  return d.getTime() > Date.now() ? d : plussDager(d, 1);
}

export function NyttUtkall({ pagar, ferdig }: { pagar: Utkall[]; ferdig?: () => void }) {
  const qc = useQueryClient();
  const [aktivitet, setAktivitet] = useState<Aktivitet>("broyting");
  const [naar, setNaar] = useState<"na" | "senere">("na");
  const [kl, setKl] = useState("04:00");
  const start = naar === "senere" && kl ? nesteGang(kl) : null;
  const dato = isoDato(start ?? new Date());
  const ruter = useQuery(ruterDatoQuery(dato));
  const live = useQuery(liveQuery);
  const sjaforer = useSjaforer();
  const tilgang = useTilgang();
  // Bare det lederen har endret. Resten følger oppsettet for dagen.
  const [endret, setEndret] = useState<Record<string, { pa?: boolean; sjafor?: string }>>({});
  const [ekstra, setEkstra] = useState<string[]>([]);
  const [beskjed, setBeskjed] = useState("");
  const [id] = useState(() => nyId());

  const ute = (live.data ?? []).filter((t) => !erGlemt(t));
  const opptatt = new Set(pagar.flatMap((u) => u.routes.map((r) => r.route_id)));
  const rader = (ruter.data ?? [])
    .filter((r) => !r.archived)
    .map((r) => {
      const kjorer = ute.find((t) => t.route_id === r.id);
      const sjafor = endret[r.id]?.sjafor ?? (r.assignment_for_date ?? r.assignment).user_id ?? "";
      const merknad = kjorer ? `${kjorer.user_name.split(" ")[0]} kjører nå` : opptatt.has(r.id) ? "Kalt ut" : null;
      return { r, sjafor, merknad, pa: endret[r.id]?.pa ?? (!!sjafor && !merknad) };
    });
  const valgte = rader.filter((x) => x.pa && x.sjafor);
  const mangler = rader.filter((x) => x.pa && !x.sjafor);
  const antall = new Set([...valgte.map((x) => x.sjafor), ...ekstra]).size;

  const send = useMutation({
    meta: { melding: "Utkallet er sendt" },
    mutationFn: () =>
      sendUtkall({
        id,
        activity: aktivitet,
        message: beskjed.trim(),
        start_at: start?.toISOString() ?? null,
        routes: valgte.map((x) => ({ route_id: x.r.id, user_id: x.sjafor })),
        user_ids: ekstra,
      }),
    onSuccess: async () => {
      await Promise.all([qc.invalidateQueries({ queryKey: ["utkall"] }), qc.invalidateQueries({ queryKey: ["ruter"] })]);
      ferdig?.();
    },
  });
  const sett = (rute: Rute, e: { pa?: boolean; sjafor?: string }) => setEndret((f) => ({ ...f, [rute.id]: { ...f[rute.id], ...e } }));
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (antall > 0 && mangler.length === 0) send.mutate();
  };
  const navn = (bid: string) => sjaforer.find((s) => s.id === bid)?.navn ?? "";

  return (
    <form onSubmit={onSubmit} className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <Segmenter
          etikett="Hva skal gjøres"
          valg={[
            { verdi: "broyting", navn: "Brøyting" },
            { verdi: "stroing", navn: "Strøing" },
            { verdi: "annet", navn: "Annet" },
          ]}
          verdi={aktivitet}
          onVelg={setAktivitet}
        />
        <Segmenter
          etikett="Når"
          valg={[
            { verdi: "na", navn: "Nå" },
            { verdi: "senere", navn: "Senere" },
          ]}
          verdi={naar}
          onVelg={setNaar}
        />
        {naar === "senere" && (
          <label className="flex items-center gap-3">
            <span className="sr-only">Klokkeslett</span>
            <input type="time" required value={kl} onChange={(e) => setKl(e.target.value)} className="tall h-12 rounded-control border border-line bg-bg px-4 outline-none focus:border-text" />
            {start && <span className="text-sm text-muted">{dato === isoDato(new Date()) ? "i dag" : "i morgen"}</span>}
          </label>
        )}
      </div>

      {(ruter.isPending || live.isPending) && <Laster />}
      <ErrorText>{ruter.error?.message}</ErrorText>
      {/* Rutene til venstre, og resten av utkallet ved siden av når det er plass. */}
      <div className={"grid items-start gap-5 " + (rader.length > 0 ? "xl:grid-cols-[minmax(0,1fr)_24rem]" : "max-w-xl")}>
        {rader.length > 0 && !live.isPending && (
          <ul className="divide-y divide-line rounded-card bg-surface">
            {rader.map(({ r, sjafor, merknad, pa }) => (
              <li key={r.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5">
                <label className="flex min-h-12 min-w-0 flex-[1_1_14rem] cursor-pointer items-center gap-3">
                  <input type="checkbox" checked={pa} onChange={(e) => sett(r, { pa: e.target.checked })} className="size-5 shrink-0 accent-action" />
                  <span className="min-w-0">
                    <span className={"block truncate font-semibold " + (pa ? "" : "text-muted")}>{r.name}</span>
                    <span className="tall block truncate text-sm text-muted">{[merknad, omRuten(r)].filter(Boolean).join(" · ")}</span>
                  </span>
                </label>
                <div className="w-full sm:w-64">
                  <Velger etikett={`Sjåfør på ${r.name}`} skjulEtikett plassholder="Velg sjåfør" valg={tilgang.merk(sjaforer, r.site_ids)} verdi={sjafor} onVelg={(s) => sett(r, { sjafor: s, pa: true })} />
                </div>
                {pa && <TilgangVarsel steder={r.site_ids} id={sjafor} navn={navn(sjafor)} className="w-full pb-1 sm:pl-8" />}
              </li>
            ))}
          </ul>
        )}
        <div className="space-y-4 rounded-card bg-surface p-5">
          <div>
            <Velger
              etikett={rader.length > 0 ? "Flere sjåfører, uten rute" : "Hvem skal ut"}
              plassholder="Søk person"
              tomEtterValg
              valg={sjaforer.filter((s) => !ekstra.includes(s.id) && !valgte.some((x) => x.sjafor === s.id))}
              verdi=""
              onVelg={(s) => s && setEkstra((e) => [...e, s])}
            />
            {ekstra.map((bid) => (
              <div key={bid} className="flex items-center justify-between pl-4">
                <span className="truncate">{navn(bid)}</span>
                <TextButton aria-label={`Fjern ${navn(bid)}`} onClick={() => setEkstra((e) => e.filter((x) => x !== bid))}>
                  Fjern
                </TextButton>
              </div>
            ))}
          </div>
          <TextArea label="Beskjed (valgfritt)" rows={1} maxLength={500} value={beskjed} onChange={(e) => setBeskjed(e.target.value)} placeholder="For eksempel: Start med skolen" />
          <ErrorText>{send.error?.message}</ErrorText>
          {mangler.length > 0 && <p className="text-sm text-crit">Velg sjåfør på {mangler.map((x) => x.r.name).join(" og ")}.</p>}
          <PrimaryButton type="submit" className="px-6" disabled={send.isPending || antall === 0 || mangler.length > 0}>
            <span className="inline-flex items-center gap-2">
              <Ikon navn="bjelle" />
              {send.isPending ? "Sender …" : antall ? `Kall ut ${antall} ${antall === 1 ? "sjåfør" : "sjåfører"}` : "Kall ut"}
            </span>
          </PrimaryButton>
        </div>
      </div>
    </form>
  );
}

function omRuten(r: Rute): string {
  const n = r.site_ids.length;
  const tid = r.estimate.sites_with_time > 0 && r.estimate.sites_with_time === r.estimate.sites_total;
  return [`${n} ${n === 1 ? "sted" : "steder"}`, tid && `ca. ${visMinutter(r.estimate.minutes)}`].filter(Boolean).join(" · ");
}
