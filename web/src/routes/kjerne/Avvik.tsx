// Avvik: det som ikke er i orden. Meldes fra appen eller sjekklister, følges opp og lukkes her.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Ikon } from "../../ikoner";
import { stederQuery } from "../../lib/drift";
import {
  alvorTekst,
  alvorValg,
  avvikQuery,
  brukereQuery,
  brukerValg,
  dato,
  endreAvvik,
  forfalt,
  lagAvvik,
  leggBildePaAvvik,
  lukkAvvik,
  objekterQuery,
  type Alvor,
  type Avvik as AvvikT,
  type AvvikStatus,
  avvikRapport,
} from "../../lib/kjerne";
import { Badge, Empty, ErrorText, Field, Laster, PageHeader, PrimaryButton, SecondaryButton, TextArea } from "../../ui";
import { passer, Segmenter, Valgknapper, Velger } from "../../Velger";
import { useRullTilValgt } from "../../lib/rull";
import { Bilder } from "./Bilder";
import { Historikk } from "../Historikk";
import { useSnarvei } from "../../lib/snarvei";
import { SideFilter } from "../Toppmeny";

const faner: { verdi: AvvikStatus; navn: string }[] = [
  { verdi: "apen", navn: "Åpne" },
  { verdi: "lukket", navn: "Lukket" },
];
const alvorTone = (a: Alvor) => (a === "hoy" ? "crit" : a === "middels" ? "warn" : "neutral");
const rang: Record<Alvor, number> = { hoy: 0, middels: 1, lav: 2 };

export function Avvik() {
  const [fane, setFane] = useState<AvvikStatus>("apen");
  const [sok, setSok] = useState("");
  // Valgt element står i adressen (?id=…), så lenker fra oversikten og søket åpner det direkte.
  const { id: valgtId } = useSearch({ strict: false }) as { id?: string };
  const navigate = useNavigate();
  const [valgt, settValgt] = useState<string | "nytt" | null>(valgtId ?? null);
  const detaljRef = useRullTilValgt<HTMLDivElement>(valgt);
  useEffect(() => {
    if (valgtId) settValgt(valgtId);
  }, [valgtId]);
  const setValgt = (v: string | "nytt" | null) => {
    settValgt(v);
    if (valgtId && v !== valgtId) navigate({ to: ".", search: {}, replace: true });
  };
  useSnarvei("n", () => setValgt("nytt"));
  useSnarvei("escape", () => setValgt(null));
  const avvik = useQuery(avvikQuery(fane));

  // Alvorlige først, så eldste.
  const [hvem, settHvem] = useState(() => localStorage.getItem("sd.avvik.hvem") ?? "");
  const setHvem = (v: string) => {
    settHvem(v);
    localStorage.setItem("sd.avvik.hvem", v);
  };
  const brukereForFilter = useQuery(brukereQuery);
  const hvemValg = useMemo(() => [{ id: "ingen", navn: "Uten ansvarlig" }, ...brukerValg(brukereForFilter.data)], [brukereForFilter.data]);
  const synlige = useMemo(
    () =>
      (avvik.data ?? [])
        .filter((a) => passer({ id: a.id, navn: a.title, detalj: `${a.site_name ?? ""} ${a.object_name ?? ""} ${a.responsible_name ?? ""}` }, sok))
        .filter((a) => !hvem || (hvem === "ingen" ? !a.responsible_id : a.responsible_id === hvem))
        .sort((a, b) => rang[a.severity] - rang[b.severity] || a.reported_at.localeCompare(b.reported_at)),
    [avvik.data, sok, hvem],
  );
  const valgtAvvik = avvik.data?.find((a) => a.id === valgt);
  const rapport = useMutation({ mutationFn: () => avvikRapport({}) });

  return (
    <div className="space-y-5">
      <PageHeader title="Avvik">
        <SideFilter />
        <SecondaryButton className="h-14" onClick={() => rapport.mutate()} disabled={rapport.isPending} title="Alle avvik meldt det siste året, som PDF">
          <Ikon navn="dokument" />
          {rapport.isPending ? "Lager …" : "Rapport"}
        </SecondaryButton>
        <PrimaryButton className="sm:w-auto" onClick={() => setValgt("nytt")}>
          <span className="inline-flex items-center gap-2">
            <Ikon navn="pluss" />
            Meld avvik
          </span>
        </PrimaryButton>
      </PageHeader>
      <ErrorText>{rapport.error?.message}</ErrorText>
      <div className="flex flex-wrap items-end gap-3">
        <Segmenter etikett="Vis" valg={faner} verdi={fane} onVelg={(f) => { setFane(f); setValgt(null); }} />
        <div className="min-w-56 flex-[1_1_240px]">
          <Field label="Søk" value={sok} onChange={(e) => setSok(e.target.value)} placeholder="Avvik, sted, objekt eller ansvarlig" />
        </div>
        <div className="w-full sm:w-60">
          <Velger etikett="Ansvarlig" tomValg="Alle" plassholder="Søk person" valg={hvemValg} verdi={hvem} onVelg={setHvem} />
        </div>
      </div>
      <div className="flex flex-wrap items-start gap-5">
        <div className="min-w-0 flex-[1_1_380px]">
          <ErrorText>{avvik.error?.message}</ErrorText>
          {avvik.isPending ? (
            <Laster />
          ) : synlige.length === 0 && avvik.isSuccess ? (
            <Empty>{fane === "apen" ? "Ingen åpne avvik." : "Ingen lukkede avvik."}</Empty>
          ) : (
            <ul className="divide-y divide-line overflow-hidden rounded-card bg-surface">
              {synlige.map((a) => (
                <li key={a.id}>
                  <button
                    type="button"
                    onClick={() => setValgt(a.id)}
                    className={"flex w-full min-h-12 items-start gap-3 px-4 py-3 text-left hover:bg-raised " + (valgt === a.id ? "bg-raised" : "")}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-semibold">{a.title}</div>
                      <div className="truncate text-sm text-muted">
                        {[a.site_name, a.object_name, dato(a.reported_at), a.reported_by_name].filter(Boolean).join(" · ")}
                      </div>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <Badge tone={alvorTone(a.severity)}>{alvorTekst[a.severity]}</Badge>
                      {a.due_date && a.status === "apen" && (
                        <span className={"text-xs " + (forfalt(a.due_date) ? "font-semibold text-crit" : "text-muted")}>Frist {dato(a.due_date)}</span>
                      )}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        {valgt && (
          <div ref={detaljRef} className="min-w-0 flex-[1_1_380px] rounded-card bg-surface p-5 lg:max-w-xl">
            {valgt === "nytt" ? (
              <NyttAvvik ferdig={(id) => setValgt(id)} avbryt={() => setValgt(null)} />
            ) : valgtAvvik ? (
              <AvvikDetalj key={valgtAvvik.id} avvik={valgtAvvik} lukk={() => setValgt(null)} />
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}

function AvvikDetalj({ avvik: a, lukk }: { avvik: AvvikT; lukk: () => void }) {
  const queryClient = useQueryClient();
  const [tittel, setTittel] = useState(a.title);
  const [alvor, setAlvor] = useState<Alvor>(a.severity);
  const [frist, setFrist] = useState(a.due_date ?? "");
  const [beskrivelse, setBeskrivelse] = useState(a.description ?? "");
  const [notat, setNotat] = useState("");
  const [ansvarlig, setAnsvarlig] = useState(a.responsible_id ?? "");
  const brukere = useQuery(brukereQuery);
  const personvalg = useMemo(() => brukerValg(brukere.data), [brukere.data]);
  const [lukker, setLukker] = useState(false);
  const oppdater = () => queryClient.invalidateQueries({ queryKey: ["avvik"] });
  const endret = tittel !== a.title || alvor !== a.severity || frist !== (a.due_date ?? "") || beskrivelse !== (a.description ?? "") || ansvarlig !== (a.responsible_id ?? "");

  const lagre = useMutation({
    meta: { melding: "Avviket er lagret" },
    mutationFn: () =>
      endreAvvik(a.id, {
        title: tittel.trim(),
        severity: alvor,
        due_date: frist || null,
        description: beskrivelse.trim() || null,
        responsible_id: ansvarlig || null,
      }),
    onSuccess: oppdater,
  });
  const lukkMut = useMutation({
    meta: { melding: "Avviket er lukket" }, mutationFn: () => lukkAvvik(a.id, notat), onSuccess: oppdater });
  const apen = a.status === "apen";

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 text-sm text-muted">
          Meldt {dato(a.reported_at)}
          {a.reported_by_name && ` av ${a.reported_by_name}`}
          {a.task_title && a.task_id && (
            <>
              {" fra oppgaven "}
              <Link to="/oppgaver" search={{ id: a.task_id }} className="font-semibold text-link underline-offset-2 hover:underline">
                {a.task_title}
              </Link>
            </>
          )}
          <div>{[a.site_name, a.object_name].filter(Boolean).join(" · ")}</div>
        </div>
        <button type="button" aria-label="Lukk" onClick={lukk} className="grid size-12 shrink-0 place-items-center rounded-control text-muted hover:bg-raised">
          <Ikon navn="fjern" />
        </button>
      </div>

      <fieldset disabled={!apen} className="space-y-4">
        <Field label="Avvik" value={tittel} onChange={(e) => setTittel(e.target.value)} required />
        <Valgknapper etikett="Alvor" valg={alvorValg} verdi={alvor} onVelg={setAlvor} />
        <Field label="Frist for utbedring" type="date" value={frist} onChange={(e) => setFrist(e.target.value)} />
        <TextArea label="Beskrivelse" value={beskrivelse} onChange={(e) => setBeskrivelse(e.target.value)} />
        <Velger etikett="Ansvarlig for utbedring" husk="person" tomValg="Ingen ansvarlig" plassholder="Søk person" valg={personvalg} verdi={ansvarlig} onVelg={setAnsvarlig} />
      </fieldset>
      {apen && endret && (
        <SecondaryButton onClick={() => lagre.mutate()} disabled={!tittel.trim() || lagre.isPending}>
          {lagre.isPending ? "Lagrer …" : "Lagre endringer"}
        </SecondaryButton>
      )}

      <Bilder ider={a.image_ids} lastOpp={apen ? async (f) => { await leggBildePaAvvik(a.id, f); await oppdater(); } : undefined} />

      {!apen ? (
        <div className="rounded-control bg-ok-bg p-3 text-sm">
          <div className="font-semibold text-ok">
            Lukket {a.closed_at && dato(a.closed_at)}
            {a.closed_by_name && ` av ${a.closed_by_name}`}
          </div>
          {a.closing_note && <p className="mt-1 whitespace-pre-wrap">{a.closing_note}</p>}
        </div>
      ) : lukker ? (
        <div className="space-y-2">
          <TextArea label="Hva ble gjort (valgfritt)" value={notat} onChange={(e) => setNotat(e.target.value)} autoFocus />
          <div className="flex flex-wrap gap-2">
            <PrimaryButton className="sm:w-auto" onClick={() => lukkMut.mutate()} disabled={lukkMut.isPending}>
              Lukk avviket
            </PrimaryButton>
            <SecondaryButton className="h-14" onClick={() => setLukker(false)}>
              Avbryt
            </SecondaryButton>
          </div>
        </div>
      ) : (
        <SecondaryButton onClick={() => setLukker(true)}>
          <Ikon navn="lagre" />
          Utbedret, lukk avviket
        </SecondaryButton>
      )}
      <ErrorText>{lagre.error?.message ?? lukkMut.error?.message}</ErrorText>
      <Historikk entity="deviation" id={a.id} />
    </div>
  );
}

function NyttAvvik({ ferdig, avbryt }: { ferdig: (id: string) => void; avbryt: () => void }) {
  const queryClient = useQueryClient();
  const steder = useQuery(stederQuery);
  const objekter = useQuery(objekterQuery);
  const [tittel, setTittel] = useState("");
  const [sted, setSted] = useState("");
  const [objekt, setObjekt] = useState("");
  const [alvor, setAlvor] = useState<Alvor>("middels");
  const [beskrivelse, setBeskrivelse] = useState("");

  const stedvalg = useMemo(() => (steder.data ?? []).filter((s) => !s.archived).map((s) => ({ id: s.id, navn: s.name, detalj: s.address ?? undefined })), [steder.data]);
  const objektvalg = useMemo(
    () =>
      (objekter.data ?? [])
        .filter((o) => !o.archived && (!sted || o.site_id === sted))
        .map((o) => ({ id: o.id, navn: o.name, detalj: [o.site_name, o.location].filter(Boolean).join(" · ") })),
    [objekter.data, sted],
  );

  const lag = useMutation({
    meta: { melding: "Avviket er meldt" },
    mutationFn: () =>
      lagAvvik({ title: tittel.trim(), site_id: sted || null, object_id: objekt || null, severity: alvor, description: beskrivelse.trim() || null }),
    onSuccess: (a) => {
      void queryClient.invalidateQueries({ queryKey: ["avvik"] });
      ferdig(a.id);
    },
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (tittel.trim()) lag.mutate();
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <h2 className="text-xl font-semibold">Meld avvik</h2>
      <Field label="Hva er galt" value={tittel} onChange={(e) => setTittel(e.target.value)} required autoFocus />
      <Velger etikett="Sted" husk="sted" tomValg="Uten sted" plassholder="Søk sted" valg={stedvalg} verdi={sted} onVelg={(id) => { setSted(id); setObjekt(""); }} />
      <Velger
        etikett="Objekt"
        husk="objekt"
        tomValg="Uten objekt"
        plassholder="Søk objekt"
        valg={objektvalg}
        verdi={objekt}
        onVelg={(id) => {
          setObjekt(id);
          const o = objekter.data?.find((x) => x.id === id);
          if (o && !sted) setSted(o.site_id);
        }}
      />
      <Valgknapper etikett="Alvor" valg={alvorValg} verdi={alvor} onVelg={setAlvor} />
      <TextArea label="Beskrivelse (valgfritt)" value={beskrivelse} onChange={(e) => setBeskrivelse(e.target.value)} />
      <p className="text-sm text-muted">Bilder legger du til etter at avviket er meldt.</p>
      <ErrorText>{lag.error?.message}</ErrorText>
      <div className="flex flex-wrap gap-2">
        <PrimaryButton type="submit" disabled={!tittel.trim() || lag.isPending} className="sm:w-auto">
          Meld avvik
        </PrimaryButton>
        <SecondaryButton className="h-14" onClick={avbryt}>
          Avbryt
        </SecondaryButton>
      </div>
    </form>
  );
}
