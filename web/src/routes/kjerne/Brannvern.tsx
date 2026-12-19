// Brannvern: status for alle bygg (øvelser, kontroller, avvik) og øvelseslogg.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import { useMemo, useState, type FormEvent } from "react";
import { Ikon } from "../../ikoner";
import { brannoversiktQuery, lagOvelse, ovelseNavn, ovelserQuery, ovelseTyper, slettOvelse, type Byggstatus, type OvelseType } from "../../lib/brannvern";
import { stederQuery } from "../../lib/drift";
import { dato, idag } from "../../lib/kjerne";
import { useSnarvei } from "../../lib/snarvei";
import { Badge, Empty, ErrorText, Field, PageHeader, PrimaryButton, TextArea, TextButton } from "../../ui";
import { Valgknapper, Velger } from "../../Velger";
import { bekreft } from "../../lib/bekreft";
import { SideFilter } from "../Toppmeny";

/** Antall ting som må følges opp i et bygg; de med mest står øverst. */
const problemer = (b: Byggstatus) => (b.drill_overdue ? 1 : 0) + Number(b.open_deviations) + Number(b.overdue_tasks) + (b.responsible_name ? 0 : 1);

export function Brannvern() {
  const { sted: stedFraAdresse } = useSearch({ strict: false }) as { sted?: string };
  const oversikt = useQuery(brannoversiktQuery);
  const ovelser = useQuery(ovelserQuery());
  const [registrerer, setRegistrerer] = useState(!!stedFraAdresse);
  useSnarvei("n", () => setRegistrerer(true));
  useSnarvei("escape", () => setRegistrerer(false));
  const qc = useQueryClient();
  const slett = useMutation({ mutationFn: slettOvelse, onSuccess: () => qc.invalidateQueries({ queryKey: ["brannvern"] }) });

  const bygg = useMemo(() => [...(oversikt.data ?? [])].sort((a, b) => problemer(b) - problemer(a) || a.site_name.localeCompare(b.site_name, "nb")), [oversikt.data]);
  const iOrden = bygg.filter((b) => problemer(b) === 0).length;

  return (
    <div className="space-y-5">
      <PageHeader title="Brannvern">
        <SideFilter />
        {!registrerer && (
          <PrimaryButton className="sm:w-auto" onClick={() => setRegistrerer(true)}>
            <span className="inline-flex items-center gap-2">
              <Ikon navn="pluss" />
              Registrer øvelse
            </span>
          </PrimaryButton>
        )}
      </PageHeader>
      <p className="max-w-2xl text-muted">
        Status for hvert bygg. Kontroller av slukkere, nødlys og alarm ligger i årshjulet med ferdige sjekklister, og avvik følges opp under Avvik.
      </p>

      {registrerer && <OvelseSkjema stedForslag={stedFraAdresse ?? ""} ferdig={() => setRegistrerer(false)} />}

      <ErrorText>{oversikt.error?.message ?? ovelser.error?.message ?? slett.error?.message}</ErrorText>

      {bygg.length > 0 && (
        <section className="space-y-2">
          <h2 className="font-semibold">
            Bygg <span className="font-normal text-muted">· {iOrden} av {bygg.length} i orden</span>
          </h2>
          <ul className="divide-y divide-line overflow-hidden rounded-card bg-surface">
            {bygg.map((b) => (
              <li key={b.site_id}>
                <Link to="/steder/$id" params={{ id: b.site_id }} className="flex min-h-12 flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 hover:bg-raised">
                  <div className="min-w-0 flex-[1_1_200px]">
                    <div className="truncate font-semibold">{b.site_name}</div>
                    <div className="truncate text-sm text-muted">{b.responsible_name ? `Brannansvarlig: ${b.responsible_name}` : "Mangler brannansvarlig"}</div>
                  </div>
                  <div className="text-sm text-muted">
                    <div>Siste øvelse: {b.last_drill ? dato(b.last_drill) : "ingen"}</div>
                    <div>Neste kontroll: {b.next_control ? dato(b.next_control) : "ikke planlagt"}</div>
                  </div>
                  <div className="flex flex-wrap justify-end gap-1">
                    {b.drill_overdue && <Badge tone="crit">Øvelse mangler</Badge>}
                    {Number(b.overdue_tasks) > 0 && <Badge tone="crit">{b.overdue_tasks} forfalt</Badge>}
                    {Number(b.open_deviations) > 0 && <Badge tone="warn">{b.open_deviations} avvik</Badge>}
                    {!b.responsible_name && <Badge tone="warn">Ingen ansvarlig</Badge>}
                    {problemer(b) === 0 && <Badge tone="ok">I orden</Badge>}
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      {oversikt.isSuccess && bygg.length === 0 && <Empty>Ingen steder ennå. Legg inn bygg under Steder.</Empty>}

      <section className="space-y-2">
        <h2 className="font-semibold">Øvelser</h2>
        {ovelser.isSuccess && ovelser.data.length === 0 && <Empty>Ingen øvelser registrert ennå. Det skal holdes minst én øvelse i året.</Empty>}
        {!!ovelser.data?.length && (
          <ul className="divide-y divide-line overflow-hidden rounded-card bg-surface">
            {ovelser.data.map((o) => (
              <li key={o.id} className="flex flex-wrap items-start gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <div className="font-semibold">
                    {ovelseNavn(o.kind)} · {o.site_name}
                  </div>
                  <div className="text-sm text-muted">
                    {[dato(o.held_on), o.participants != null && `${o.participants} deltakere`, o.duration_minutes != null && `${o.duration_minutes} min`, o.created_by_name && `registrert av ${o.created_by_name}`]
                      .filter(Boolean)
                      .join(" · ")}
                  </div>
                  {o.findings && <p className="mt-1 text-sm whitespace-pre-wrap">Funn: {o.findings}</p>}
                  {o.notes && <p className="mt-1 text-sm whitespace-pre-wrap text-muted">{o.notes}</p>}
                </div>
                <TextButton disabled={slett.isPending} onClick={async () => (await bekreft({ tekst: "Slette øvelsen fra loggen?", ja: "Slett" })) && slett.mutate(o.id)} aria-label="Slett øvelsen">
                  <Ikon navn="slett" />
                </TextButton>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function OvelseSkjema({ stedForslag, ferdig }: { stedForslag: string; ferdig: () => void }) {
  const qc = useQueryClient();
  const steder = useQuery(stederQuery);
  const stedvalg = useMemo(() => (steder.data ?? []).filter((s) => !s.archived).map((s) => ({ id: s.id, navn: s.name, detalj: s.address ?? undefined })), [steder.data]);
  const [sted, setSted] = useState(stedForslag);
  const [dag, setDag] = useState(idag());
  const [type, setType] = useState<OvelseType>("evakuering");
  const [deltakere, setDeltakere] = useState("");
  const [minutter, setMinutter] = useState("");
  const [funn, setFunn] = useState("");
  const [notat, setNotat] = useState("");
  const tall = (t: string) => (t.trim() ? Number(t) : null);
  const lagre = useMutation({
    mutationFn: () =>
      lagOvelse({ site_id: sted, held_on: dag, kind: type, participants: tall(deltakere), duration_minutes: tall(minutter), findings: funn.trim() || null, notes: notat.trim() || null }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["brannvern"] });
      ferdig();
    },
  });
  const send = (e: FormEvent) => {
    e.preventDefault();
    if (sted && dag) lagre.mutate();
  };
  return (
    <form onSubmit={send} className="max-w-2xl space-y-4 rounded-card bg-surface p-5">
      <h2 className="text-lg font-semibold">Registrer øvelse</h2>
      <Velger etikett="Bygg" husk="sted" plassholder="Søk sted" valg={stedvalg} verdi={sted} onVelg={setSted} />
      <Valgknapper etikett="Type" valg={ovelseTyper} verdi={type} onVelg={setType} />
      <div className="grid grid-cols-3 gap-3">
        <Field label="Dato" type="date" value={dag} onChange={(e) => setDag(e.target.value)} />
        <Field label="Deltakere" inputMode="numeric" value={deltakere} onChange={(e) => setDeltakere(e.target.value.replace(/\D/g, ""))} />
        <Field label="Minutter" inputMode="numeric" value={minutter} onChange={(e) => setMinutter(e.target.value.replace(/\D/g, ""))} />
      </div>
      <TextArea label="Funn (valgfritt)" rows={2} value={funn} onChange={(e) => setFunn(e.target.value)} placeholder="For eksempel «Brukte 4 min ut, dør i 2. etasje gikk tregt»" />
      <TextArea label="Notat (valgfritt)" rows={2} value={notat} onChange={(e) => setNotat(e.target.value)} />
      <ErrorText>{lagre.error?.message}</ErrorText>
      <div className="flex gap-3">
        <PrimaryButton type="submit" className="px-6 sm:w-auto" disabled={!sted || !dag || lagre.isPending}>
          {lagre.isPending ? "Lagrer …" : "Lagre øvelsen"}
        </PrimaryButton>
        <TextButton onClick={ferdig}>Avbryt</TextButton>
      </div>
    </form>
  );
}
