// Oppgaver for driftsleder: lag, fordel på sted og objekt med sjekkliste, og følg med på status og bilder.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Ikon } from "../../ikoner";
import { stederQuery } from "../../lib/drift";
import {
  avbrytOppgave,
  brukereQuery,
  brukerValg,
  dato,
  forfalt,
  lagreOppgave,
  leggBildePaOppgave,
  objekterQuery,
  oppgaveRapport,
  oppgaveQuery,
  oppgaverQuery,
  oppgaveStatusTekst,
  sjekklisterQuery,
  svarKunde,
  type Oppgave,
  type OppgaveStatus,
} from "../../lib/kjerne";
import { Badge, Empty, ErrorText, Field, Laster, PageHeader, PrimaryButton, SecondaryButton, TextArea, TextButton, Tom } from "../../ui";
import { passer, Segmenter, Velger } from "../../Velger";
import { useRullTilValgt } from "../../lib/rull";
import { Bilder } from "./Bilder";
import { Historikk } from "../Historikk";
import { Kommentarer } from "./Kommentarer";
import { useSnarvei } from "../../lib/snarvei";
import { bekreft } from "../../lib/bekreft";
import { SideFilter } from "../Toppmeny";

type Fane = "aktive" | "utfort" | "avbrutt";
const faner: { verdi: Fane; navn: string }[] = [
  { verdi: "aktive", navn: "Åpne" },
  { verdi: "utfort", navn: "Utført" },
  { verdi: "avbrutt", navn: "Avbrutt" },
];

const statusTone = (s: OppgaveStatus) => (s === "pagar" ? "info" : s === "utfort" ? "ok" : "neutral");

export function Oppgaver() {
  const [fane, setFane] = useState<Fane>("aktive");
  const [sok, setSok] = useState("");
  // Valgt element står i adressen (?id=…), så lenker fra oversikten og søket åpner det direkte.
  const { id: valgtId } = useSearch({ strict: false }) as { id?: string };
  const navigate = useNavigate();
  const [valgt, settValgt] = useState<string | "ny" | null>(valgtId ?? null);
  const detaljRef = useRullTilValgt<HTMLDivElement>(valgt);
  useEffect(() => {
    if (valgtId) settValgt(valgtId);
  }, [valgtId]);
  const setValgt = (v: string | "ny" | null) => {
    settValgt(v);
    if (valgtId && v !== valgtId) navigate({ to: ".", search: {}, replace: true });
  };
  useSnarvei("n", () => setValgt("ny"));
  useSnarvei("escape", () => setValgt(null));
  const oppgaver = useQuery(oppgaverQuery(fane === "aktive" ? undefined : fane));
  // Fordeling: alle, bare ufordelte eller én person. Huskes til neste gang.
  const [hvem, settHvem] = useState(() => localStorage.getItem("sd.oppgaver.hvem") ?? "");
  const setHvem = (v: string) => {
    settHvem(v);
    localStorage.setItem("sd.oppgaver.hvem", v);
  };
  const brukereForFilter = useQuery(brukereQuery);
  const hvemValg = useMemo(() => [{ id: "ufordelt", navn: "Ikke fordelt" }, ...brukerValg(brukereForFilter.data)], [brukereForFilter.data]);

  const synlige = useMemo(
    () =>
      (oppgaver.data ?? [])
        .filter((o) => passer({ id: o.id, navn: o.title, detalj: `${o.site_name ?? ""} ${o.object_name ?? ""} ${o.assigned_name ?? ""}` }, sok))
        .filter((o) => !hvem || (hvem === "ufordelt" ? !o.assigned_to : o.assigned_to === hvem))
        .sort((a, b) => (a.due_date ?? "9999").localeCompare(b.due_date ?? "9999")),
    [oppgaver.data, sok, hvem],
  );

  // Ingen oppgaver i det hele tatt (ikke bare i dette filteret): vis en forklaring med én knapp.
  const ingenOppgaver = oppgaver.isSuccess && fane === "aktive" && oppgaver.data.length === 0;

  return (
    <div className="space-y-5">
      <PageHeader title="Oppgaver">
        <SideFilter />
        {!(ingenOppgaver && valgt !== "ny") && (
          <PrimaryButton className="sm:w-auto" onClick={() => setValgt("ny")}>
            <span className="inline-flex items-center gap-2">
              <Ikon navn="pluss" />
              Ny oppgave
            </span>
          </PrimaryButton>
        )}
      </PageHeader>
      <div className="flex flex-wrap items-end gap-3">
        <Segmenter etikett="Vis" valg={faner} verdi={fane} onVelg={setFane} />
        <div className="min-w-56 flex-[1_1_240px]">
          <Field label="Søk" value={sok} onChange={(e) => setSok(e.target.value)} placeholder="Oppgave, sted, objekt eller person" />
        </div>
        <div className="w-full sm:w-60">
          <Velger etikett="Hvem" tomValg="Alle" plassholder="Søk person" valg={hvemValg} verdi={hvem} onVelg={setHvem} />
        </div>
      </div>
      <div className="flex flex-wrap items-start gap-5">
        <div className="min-w-0 flex-[1_1_380px]">
          <ErrorText>{oppgaver.error?.message}</ErrorText>
          {oppgaver.isPending ? (
            <Laster />
          ) : synlige.length === 0 && oppgaver.isSuccess ? (
            ingenOppgaver ? (
              <Tom
                ikon="oppgave"
                tittel="Lag den første oppgaven"
                handling={<PrimaryButton className="sm:w-auto" onClick={() => setValgt("ny")}>Ny oppgave</PrimaryButton>}
              >
                En oppgave er noe som skal gjøres: for eksempel å kontrollere en brannslukker eller reparere et gjerde. Velg sted, skriv hva som skal gjøres, og del den ut til en kollega. Den dukker opp i appen deres.
              </Tom>
            ) : (
              <Empty>{fane === "aktive" ? "Ingen åpne oppgaver. Bra jobba." : "Ingen oppgaver her."}</Empty>
            )
          ) : (
            <ul className="divide-y divide-line overflow-hidden rounded-card bg-surface">
              {synlige.map((o) => (
                <li key={o.id}>
                  <button
                    type="button"
                    onClick={() => setValgt(o.id)}
                    className={"flex w-full min-h-12 items-start gap-3 px-4 py-3 text-left hover:bg-raised " + (valgt === o.id ? "bg-raised" : "")}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-semibold">{o.title}</div>
                      <div className="truncate text-sm text-muted">
                        {[o.site_name, o.object_name, o.assigned_name ?? "Ikke fordelt"].filter(Boolean).join(" · ")}
                      </div>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <Badge tone={statusTone(o.status)}>{oppgaveStatusTekst[o.status]}</Badge>
                      {o.due_date && (
                        <span className={"text-xs " + (forfalt(o.due_date) && o.status !== "utfort" ? "font-semibold text-crit" : "text-muted")}>
                          Frist {dato(o.due_date)}
                        </span>
                      )}
                      {o.open_deviations > 0 && <Badge tone="crit">{o.open_deviations} avvik</Badge>}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        {valgt && (
          <div ref={detaljRef} className="min-w-0 flex-[1_1_380px] rounded-card bg-surface p-5 lg:max-w-xl">
            {valgt === "ny" ? (
              <OppgaveSkjema key="ny" oppgave={null} ferdig={(id) => setValgt(id)} avbryt={() => setValgt(null)} />
            ) : (
              <OppgaveDetalj key={valgt} id={valgt} lukk={() => setValgt(null)} />
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function OppgaveDetalj({ id, lukk }: { id: string; lukk: () => void }) {
  const queryClient = useQueryClient();
  const oppgave = useQuery(oppgaveQuery(id));
  const [endrer, setEndrer] = useState(false);
  const oppdater = () => {
    void queryClient.invalidateQueries({ queryKey: ["oppgave", id] });
    void queryClient.invalidateQueries({ queryKey: ["oppgaver"] });
  };
  const avbryt = useMutation({
    meta: { melding: "Oppgaven er avbrutt" }, mutationFn: () => avbrytOppgave(id), onSuccess: oppdater });
  const rapport = useMutation({ mutationFn: () => oppgaveRapport(id, oppgave.data?.title ?? "oppgave") });

  const o = oppgave.data;
  if (!o) return <ErrorText>{oppgave.error?.message}</ErrorText>;
  if (endrer) return <OppgaveSkjema oppgave={o} ferdig={() => setEndrer(false)} avbryt={() => setEndrer(false)} />;
  const aktiv = o.status === "apen" || o.status === "pagar";

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-xl font-semibold break-words">{o.title}</h2>
          <div className="text-sm text-muted">{[o.site_name, o.object_name].filter(Boolean).join(" · ") || "Uten sted"}</div>
        </div>
        <button type="button" aria-label="Lukk" onClick={lukk} className="grid size-12 shrink-0 place-items-center rounded-control text-muted hover:bg-raised">
          <Ikon navn="fjern" />
        </button>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-muted">Status</dt>
        <dd>
          <Badge tone={statusTone(o.status)}>{oppgaveStatusTekst[o.status]}</Badge>
        </dd>
        <dt className="text-muted">Tildelt</dt>
        <dd>{o.assigned_name ?? "Ikke fordelt, den som starter tar den"}</dd>
        {o.due_date && (
          <>
            <dt className="text-muted">Frist</dt>
            <dd className={forfalt(o.due_date) && aktiv ? "font-semibold text-crit" : ""}>{dato(o.due_date)}</dd>
          </>
        )}
        {o.completed_at && (
          <>
            <dt className="text-muted">Utført</dt>
            <dd>
              {dato(o.completed_at)}
              {o.completed_by_name && ` av ${o.completed_by_name}`}
            </dd>
          </>
        )}
        {o.source !== "manuell" && (
          <>
            <dt className="text-muted">Kilde</dt>
            <dd>{o.source === "plan" ? "Fra årshjulet" : o.source === "kunde" ? "Fra kunden" : "Fra feilmelding"}</dd>
          </>
        )}
        {(o.reporter_name || o.reporter_contact) && (
          <>
            <dt className="text-muted">Meldt av</dt>
            <dd>{[o.reporter_name, o.reporter_contact].filter(Boolean).join(", ")}</dd>
          </>
        )}
        {o.customer_name && (
          <>
            <dt className="text-muted">Kunde</dt>
            <dd>{o.customer_name}</dd>
          </>
        )}
      </dl>
      {o.description && <p className="whitespace-pre-wrap">{o.description}</p>}
      {o.customer_id && <SvarKunde key={o.id} oppgave={o} />}

      {o.checklist.length > 0 && (
        <div>
          <div className="mb-1 text-sm text-muted">Sjekkliste</div>
          <ul className="divide-y divide-line rounded-control border border-line">
            {o.checklist.map((p) => {
              const svar = o.answers.find((a) => a.item_id === p.id);
              return (
                <li key={p.id} className="flex items-start justify-between gap-3 px-3 py-2 text-sm">
                  <span>{p.text}</span>
                  <span className="shrink-0 text-right">
                    {!svar ? (
                      <span className="text-muted">–</span>
                    ) : p.kind === "sjekk" ? (
                      svar.ok === false ? <Badge tone="crit">Ikke OK</Badge> : svar.ok ? <Badge tone="ok">OK</Badge> : <span className="text-muted">–</span>
                    ) : (
                      <span className="font-semibold">{svar.value}</span>
                    )}
                    {svar?.note && <span className="block text-xs text-muted">{svar.note}</span>}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {o.note && (
        <div>
          <div className="text-sm text-muted">Merknad fra den som utførte</div>
          <p className="whitespace-pre-wrap">{o.note}</p>
        </div>
      )}
      {o.open_deviations > 0 && <p className="text-sm font-semibold text-crit">{o.open_deviations} åpne avvik fra denne oppgaven.{" "}<Link to="/avvik" className="text-link underline-offset-2 hover:underline">Se avvik</Link></p>}

      <Bilder ider={o.image_ids} lastOpp={async (f) => { await leggBildePaOppgave(o.id, f); oppdater(); }} />

      <Kommentarer oppgaveId={o.id} />

      <ErrorText>{avbryt.error?.message ?? rapport.error?.message}</ErrorText>
      {o.status === "utfort" && (
        <SecondaryButton onClick={() => rapport.mutate()} disabled={rapport.isPending}>
          <Ikon navn="dokument" />
          {rapport.isPending ? "Lager rapporten …" : "Arbeidsrapport (PDF)"}
        </SecondaryButton>
      )}
      {aktiv && (
        <div className="flex flex-wrap gap-2">
          <SecondaryButton onClick={() => setEndrer(true)}>Endre</SecondaryButton>
          <TextButton onClick={async () => (await bekreft({ tekst: "Avbryte oppgaven?", detalj: "Den flyttes til Avbrutt.", ja: "Avbryt oppgaven" })) && avbryt.mutate()} disabled={avbryt.isPending}>
            Avbryt oppgaven
          </TextButton>
        </div>
      )}
      <Historikk entity="task" id={o.id} />
    </div>
  );
}

function OppgaveSkjema({ oppgave, ferdig, avbryt }: { oppgave: Oppgave | null; ferdig: (id: string) => void; avbryt: () => void }) {
  const queryClient = useQueryClient();
  const steder = useQuery(stederQuery);
  const objekter = useQuery(objekterQuery);
  const maler = useQuery(sjekklisterQuery);
  const [tittel, setTittel] = useState(oppgave?.title ?? "");
  const [sted, setSted] = useState(oppgave?.site_id ?? "");
  const [objekt, setObjekt] = useState(oppgave?.object_id ?? "");
  const [mal, setMal] = useState(oppgave?.template_id ?? "");
  const [frist, setFrist] = useState(oppgave?.due_date ?? "");
  const [tildelt, setTildelt] = useState(oppgave?.assigned_to ?? "");
  const brukere = useQuery(brukereQuery);
  const personvalg = useMemo(() => brukerValg(brukere.data), [brukere.data]);
  const [beskrivelse, setBeskrivelse] = useState(oppgave?.description ?? "");

  const stedvalg = useMemo(
    () => (steder.data ?? []).filter((s) => !s.archived).map((s) => ({ id: s.id, navn: s.name, detalj: [s.customer_name, s.address].filter(Boolean).join(" · ") || undefined })),
    [steder.data],
  );
  const objektvalg = useMemo(
    () =>
      (objekter.data ?? [])
        .filter((o) => !o.archived && (!sted || o.site_id === sted))
        .map((o) => ({ id: o.id, navn: o.name, detalj: [o.site_name, o.category, o.location].filter(Boolean).join(" · ") })),
    [objekter.data, sted],
  );
  const malvalg = useMemo(
    () => (maler.data ?? []).filter((m) => !m.archived).map((m) => ({ id: m.id, navn: m.name, detalj: `${m.items.length} punkter` })),
    [maler.data],
  );

  const lagre = useMutation({
    meta: { melding: "Oppgaven er lagret" },
    mutationFn: () =>
      lagreOppgave(oppgave?.id ?? null, {
        title: tittel.trim(),
        site_id: sted || null,
        object_id: objekt || null,
        template_id: mal || null,
        due_date: frist || null,
        description: beskrivelse.trim() || null,
        assigned_to: tildelt || null,
        module: oppgave?.module ?? null,
      }),
    onSuccess: (o) => {
      void queryClient.invalidateQueries({ queryKey: ["oppgaver"] });
      queryClient.setQueryData(oppgaveQuery(o.id).queryKey, o);
      ferdig(o.id);
    },
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (tittel.trim()) lagre.mutate();
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <h2 className="text-xl font-semibold">{oppgave ? "Endre oppgave" : "Ny oppgave"}</h2>
      <Field label="Hva skal gjøres" value={tittel} onChange={(e) => setTittel(e.target.value)} required autoFocus={!oppgave} />
      <Velger
        etikett="Sted"
        husk="sted"
        tomValg="Uten sted"
        plassholder="Søk sted"
        valg={stedvalg}
        verdi={sted}
        onVelg={(id) => {
          setSted(id);
          // Objektet må høre til stedet.
          if (objekt && !objekter.data?.some((o) => o.id === objekt && o.site_id === id)) setObjekt("");
        }}
      />
      <Velger
        etikett="Objekt"
        husk="objekt"
        tomValg="Uten objekt"
        plassholder={sted ? "Søk objekt på stedet" : "Søk objekt"}
        valg={objektvalg}
        verdi={objekt}
        onVelg={(id) => {
          setObjekt(id);
          // Valgt objekt gir stedet.
          const o = objekter.data?.find((x) => x.id === id);
          if (o && !sted) setSted(o.site_id);
        }}
      />
      <Velger etikett="Sjekkliste" husk="sjekkliste" tomValg="Uten sjekkliste" plassholder="Søk sjekkliste" valg={malvalg} verdi={mal} onVelg={setMal} />
      {oppgave && oppgave.status !== "apen" && mal !== (oppgave.template_id ?? "") && (
        <p className="text-sm text-muted">Sjekklisten byttes ikke på en oppgave som er påbegynt.</p>
      )}
      <Velger etikett="Tildelt" husk="person" tomValg="Ikke fordelt, den som starter tar den" plassholder="Søk person" valg={personvalg} verdi={tildelt} onVelg={setTildelt} />
      <Field label="Frist" type="date" value={frist} onChange={(e) => setFrist(e.target.value)} />
      <TextArea label="Beskrivelse (valgfritt)" value={beskrivelse} onChange={(e) => setBeskrivelse(e.target.value)} />
      <ErrorText>{lagre.error?.message}</ErrorText>
      <div className="flex flex-wrap gap-2">
        <PrimaryButton type="submit" disabled={!tittel.trim() || lagre.isPending} className="sm:w-auto">
          {oppgave ? "Lagre" : "Lag oppgave"}
        </PrimaryButton>
        <SecondaryButton className="h-14" onClick={avbryt}>
          Avbryt
        </SecondaryButton>
      </div>
    </form>
  );
}

/** Svar til kunden. Kunden ser svaret på kundesiden sin. */
function SvarKunde({ oppgave }: { oppgave: Oppgave }) {
  const qc = useQueryClient();
  const [svar, setSvar] = useState(oppgave.reply ?? "");
  const lagre = useMutation({
    meta: { melding: "Svaret er sendt" },
    mutationFn: () => svarKunde(oppgave.id, svar.trim()),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["oppgave", oppgave.id] });
      qc.invalidateQueries({ queryKey: ["oppgaver"] });
    },
  });
  const endret = svar.trim() !== (oppgave.reply ?? "");
  return (
    <div className="space-y-2 rounded-control border border-line p-3">
      <TextArea label="Svar til kunden" rows={3} value={svar} onChange={(e) => setSvar(e.target.value)} placeholder="Kunden ser svaret på kundesiden." />
      <ErrorText>{lagre.error?.message}</ErrorText>
      {endret ? (
        <SecondaryButton onClick={() => lagre.mutate()} disabled={lagre.isPending || !svar.trim()}>
          {lagre.isPending ? "Sender …" : oppgave.reply ? "Oppdater svar" : "Send svar"}
        </SecondaryButton>
      ) : (
        oppgave.reply && <p className="text-sm text-ok">Kunden har fått svaret.</p>
      )}
    </div>
  );
}
