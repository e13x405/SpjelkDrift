// Utkall: driftsleder kaller ut sjåfører når det må brøytes eller strøs, og ser hvem som har svart.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearch } from "@tanstack/react-router";
import { useMemo, useState, type FormEvent } from "react";
import { Ikon } from "../../ikoner";
import { liveQuery, ruterDatoQuery, stederQuery } from "../../lib/drift";
import { brukereQuery } from "../../lib/kjerne";
import { erGlemt } from "../../lib/live";
import { orgQuery } from "../../lib/queries";
import { sendUtkall, svarUtkall, utkallQuery, type Utkall as UtkallT, type UtkallSvar } from "../../lib/utkall";
import { appRoute } from "../../router";
import { Badge, ErrorText, Laster, PageHeader, PrimaryButton, SecondaryButton, TextArea, TextButton } from "../../ui";
import { Velger } from "../../Velger";
import { nyId } from "../../lib/uuid";

const forslag = ["Brøyting nå", "Strøing nå", "Brøyting og strøing nå", "Gjør klar til brøyting kl. 04"];
const svarTone: Record<UtkallSvar, "ok" | "crit" | "neutral"> = { ja: "ok", nei: "crit", venter: "neutral" };
const svarTekst: Record<UtkallSvar, string> = { ja: "Drar", nei: "Kan ikke", venter: "Venter" };
const tid = (iso: string) => new Date(iso).toLocaleString("nb-NO", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const enUkeSiden = () => new Date(Date.now() - 7 * 864e5).toLocaleDateString("sv-SE");

export function Utkall() {
  const { orgId, me } = appRoute.useRouteContext();
  const org = useQuery({ ...orgQuery(orgId ?? ""), enabled: !!orgId });
  const leder = org.data?.role === "administrator" || org.data?.role === "driftsleder";
  const [fra] = useState(enUkeSiden);
  const liste = useQuery(utkallQuery(fra));
  const nylig = liste.data?.filter((u) => Date.now() - new Date(u.created_at).getTime() < NYLIG_MS).flatMap((u) => u.answers.map((a) => a.user_id));
  const { id: valgtId } = useSearch({ strict: false }) as { id?: string };

  return (
    <div className="max-w-4xl space-y-5">
      <PageHeader title={leder ? "Kall ut sjåfører" : "Utkall"} />
      {leder && (nylig || liste.isError) && <NyttUtkall nylig={nylig ?? []} />}
      <ErrorText>{liste.error?.message}</ErrorText>
      {liste.isPending && <Laster />}
      {!!liste.data?.length && <h2 className="px-4 text-sm font-semibold text-muted">Siste uke</h2>}
      {liste.data?.map((u) => <UtkallKort key={u.id} u={u} megId={me.user.id} valgt={u.id === valgtId} />)}
    </div>
  );
}

/** Så lenge regnes de som alt er kalt ut. */
const NYLIG_MS = 12 * 3600_000;

/**
 * Skjemaet er ferdig utfylt med det vanligste: brøyting nå, til dem som har en rute i dag. De som alt er ute eller
 * nettopp er kalt ut, er ikke valgt, så ingen får to varsler om det samme.
 */
function NyttUtkall({ nylig }: { nylig: string[] }) {
  const qc = useQueryClient();
  const brukere = useQuery(brukereQuery);
  const ruter = useQuery(ruterDatoQuery(new Date().toLocaleDateString("sv-SE")));
  const live = useQuery(liveQuery);
  const steder = useQuery(stederQuery);
  const [melding, setMelding] = useState(forslag[0]);
  const [rute, setRute] = useState("");
  const [sted, setSted] = useState("");
  // null til lederen har valgt selv. Da gjelder forslaget.
  const [egne, setValgte] = useState<Set<string> | null>(null);
  const [id, setId] = useState(() => nyId());
  // Bare de som er ute i felt kan kalles ut.
  const sjaforer = useMemo(() => (brukere.data ?? []).filter((b) => b.role === "feltarbeider" || b.role === "driftsleder" || b.role === "administrator"), [brukere.data]);
  const ruterTil = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const r of ruter.data ?? []) {
      const hvem = (r.assignment_for_date ?? r.assignment).user_id;
      if (hvem && !r.archived) m.set(hvem, [...(m.get(hvem) ?? []), r.name]);
    }
    return m;
  }, [ruter.data]);
  const ute = new Set((live.data ?? []).filter((t) => !erGlemt(t)).map((t) => t.user_id));
  const valgte = egne ?? new Set(sjaforer.filter((b) => ruterTil.has(b.id) && !ute.has(b.id) && !nylig.includes(b.id)).map((b) => b.id));
  const send = useMutation({
    meta: { melding: "Utkallet er sendt" },
    mutationFn: () => sendUtkall({ id, message: melding.trim(), user_ids: [...valgte], route_id: rute || null, site_ids: sted ? [sted] : [] }),
    onSuccess: () => {
      setMelding("");
      setValgte(new Set());
      setId(nyId());
      void qc.invalidateQueries({ queryKey: ["utkall"] });
    },
  });
  const veksle = (bid: string) =>
    setValgte(() => {
      const n = new Set(valgte);
      if (!n.delete(bid)) n.add(bid);
      return n;
    });
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (melding.trim() && valgte.size) send.mutate();
  };
  const alleValgt = sjaforer.length > 0 && sjaforer.every((b) => valgte.has(b.id));

  return (
    <form onSubmit={onSubmit} className="space-y-4 rounded-card bg-surface p-5">
      <div className="flex flex-wrap gap-2">
        {forslag.map((f) => (
          <button key={f} type="button" onClick={() => setMelding(f)} className={"min-h-12 rounded-control border px-4 " + (melding === f ? "border-text bg-bg font-medium" : "border-line bg-bg hover:bg-surface")}>
            {f}
          </button>
        ))}
      </div>
      <TextArea label="Melding" rows={1} value={melding} onChange={(e) => setMelding(e.target.value)} required placeholder="For eksempel: Brøyting nå, start med rute 1" />
      <details>
        <summary className="flex min-h-12 cursor-pointer list-none items-center text-sm font-medium text-muted">Gjelder det én rute eller ett sted?</summary>
      <div className="grid gap-4 pt-2 sm:grid-cols-2">
        <Velger etikett="Rute (valgfritt)" tomValg="Ingen rute" plassholder="Søk rute" valg={(ruter.data ?? []).filter((r) => !r.archived).map((r) => ({ id: r.id, navn: r.name }))} verdi={rute} onVelg={setRute} />
        <Velger etikett="Sted (valgfritt)" husk="sted" tomValg="Intet sted" plassholder="Søk sted" valg={(steder.data ?? []).filter((s) => !s.archived).map((s) => ({ id: s.id, navn: s.name, detalj: s.customer_name ?? undefined }))} verdi={sted} onVelg={setSted} />
      </div>
      </details>
      <fieldset>
        <legend className="mb-1 flex w-full items-center justify-between text-sm text-muted">
          <span>Hvem</span>
          {sjaforer.length > 1 && (
            <TextButton onClick={() => setValgte(alleValgt ? new Set() : new Set(sjaforer.map((b) => b.id)))}>{alleValgt ? "Ingen" : "Velg alle"}</TextButton>
          )}
        </legend>
        {brukere.isPending && <Laster />}
        <div className="flex flex-wrap gap-2">
          {sjaforer.map((b) => {
            const pa = valgte.has(b.id);
            return (
              <button
                key={b.id}
                type="button"
                role="checkbox"
                aria-checked={pa}
                onClick={() => veksle(b.id)}
                className={"min-h-12 rounded-control border px-4 py-2 text-left " + (pa ? "border-text bg-bg font-medium" : "border-line bg-bg hover:bg-surface")}
              >
                {b.name}
                {(ute.has(b.id) || ruterTil.has(b.id)) && <span className="block text-sm font-normal text-muted">{ute.has(b.id) ? "Ute nå" : ruterTil.get(b.id)!.join(", ")}</span>}
              </button>
            );
          })}
        </div>
      </fieldset>
      <ErrorText>{send.error?.message}</ErrorText>
      <PrimaryButton type="submit" className="px-6 sm:w-auto" disabled={send.isPending || !melding.trim() || valgte.size === 0}>
        <span className="inline-flex items-center gap-2">
          <Ikon navn="bjelle" />
          {send.isPending ? "Sender …" : valgte.size ? `Kall ut ${valgte.size} ${valgte.size === 1 ? "sjåfør" : "sjåfører"}` : "Kall ut"}
        </span>
      </PrimaryButton>
    </form>
  );
}

function UtkallKort({ u, megId, valgt }: { u: UtkallT; megId: string; valgt: boolean }) {
  const qc = useQueryClient();
  const mitt = u.answers.find((a) => a.user_id === megId);
  const svar = useMutation({
    meta: { melding: "Svaret er sendt" },
    mutationFn: (a: "ja" | "nei") => svarUtkall(u.id, a),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["utkall"] }),
  });
  const ja = u.answers.filter((a) => a.answer === "ja").length;
  const sted = [u.route_name, ...u.site_names].filter(Boolean).join(" · ");
  return (
    <section className={"overflow-hidden rounded-card border bg-surface " + (valgt ? "border-link" : "border-line")}>
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-4 py-3">
        <div className="min-w-0">
          <h2 className="font-semibold">{u.message}</h2>
          <p className="text-sm text-muted">{[tid(u.created_at), u.created_by_name, sted].filter(Boolean).join(" · ")}</p>
        </div>
        <span className="tall text-sm text-muted">
          {ja} av {u.answers.length} drar
        </span>
      </div>
      <ul className="divide-y divide-line">
        {u.answers.map((a) => (
          <li key={a.user_id} className="flex min-h-12 items-center gap-3 px-4 py-2">
            <span className="min-w-0 flex-1 truncate">{a.name}</span>
            {a.answered_at && <span className="tall text-sm text-muted">{new Date(a.answered_at).toLocaleTimeString("nb-NO", { hour: "2-digit", minute: "2-digit" })}</span>}
            <Badge tone={svarTone[a.answer]}>{svarTekst[a.answer]}</Badge>
          </li>
        ))}
      </ul>
      {mitt && (
        <div className="flex flex-wrap items-center gap-3 border-t border-line px-4 py-3">
          <span className="text-sm text-muted">Ditt svar:</span>
          <PrimaryButton className="px-6 sm:w-auto" disabled={svar.isPending || mitt.answer === "ja"} onClick={() => svar.mutate("ja")}>
            Jeg drar
          </PrimaryButton>
          <SecondaryButton disabled={svar.isPending || mitt.answer === "nei"} onClick={() => svar.mutate("nei")}>
            Kan ikke
          </SecondaryButton>
          <ErrorText>{svar.error?.message}</ErrorText>
        </div>
      )}
    </section>
  );
}
