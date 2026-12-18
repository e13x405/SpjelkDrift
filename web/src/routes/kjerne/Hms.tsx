// HMS: uønskede hendelser (personskade, nestenulykke, materiell, miljø). Meldes fra appen eller her,
// følges opp av ledelsen med årsak, tiltak, ansvarlig og frist, og samles i en årsrapport uten navn.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Ikon } from "../../ikoner";
import { stederQuery } from "../../lib/drift";
import {
  brukereQuery,
  brukerValg,
  dato,
  endreHendelse,
  forfalt,
  hendelserQuery,
  hendelseTypeNavn,
  hendelseTyper,
  hmsRapport,
  leggBildePaHendelse,
  lukkHendelse,
  meldHendelse,
  type AvvikStatus,
  type Hendelse,
  type HendelseType,
} from "../../lib/kjerne";
import { orgQuery } from "../../lib/queries";
import { useRullTilValgt } from "../../lib/rull";
import { useSnarvei } from "../../lib/snarvei";
import { appRoute } from "../../router";
import { Badge, Empty, ErrorText, Field, Laster, PageHeader, PrimaryButton, SecondaryButton, Switch, TextArea } from "../../ui";
import { passer, Segmenter, Valgknapper, Velger } from "../../Velger";
import { Bilder } from "./Bilder";
import { SideFilter } from "../Toppmeny";

const faner: { verdi: AvvikStatus; navn: string }[] = [
  { verdi: "apen", navn: "Åpne" },
  { verdi: "lukket", navn: "Lukket" },
];
const typeTone = (k: HendelseType) => (k === "personskade" ? "crit" : k === "nestenulykke" ? "warn" : "neutral");

/** «2026-12-13T08:30» i lokal tid, for datetime-local. */
const lokalTid = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

function useLeder() {
  const { orgId } = appRoute.useRouteContext();
  const org = useQuery({ ...orgQuery(orgId ?? ""), enabled: !!orgId });
  return org.data?.role === "administrator" || org.data?.role === "driftsleder";
}

export function Hms() {
  const [fane, setFane] = useState<AvvikStatus>("apen");
  const [sok, setSok] = useState("");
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
  const leder = useLeder();
  const hendelser = useQuery(hendelserQuery(fane));
  const synlige = useMemo(
    () =>
      (hendelser.data ?? [])
        .filter((h) => passer({ id: h.id, navn: h.title, detalj: `${hendelseTypeNavn(h.kind)} ${h.site_name ?? ""} ${h.location ?? ""} ${h.responsible_name ?? ""}` }, sok))
        .sort((a, b) => b.occurred_at.localeCompare(a.occurred_at)),
    [hendelser.data, sok],
  );
  const valgtHendelse = hendelser.data?.find((h) => h.id === valgt);
  const [ar, setAr] = useState(() => new Date().getFullYear());
  const rapport = useMutation({ mutationFn: () => hmsRapport(ar) });

  return (
    <div className="space-y-5">
      <PageHeader title="HMS">
        <SideFilter />
        <PrimaryButton className="sm:w-auto" onClick={() => setValgt("ny")}>
          <span className="inline-flex items-center gap-2">
            <Ikon navn="pluss" />
            Meld hendelse
          </span>
        </PrimaryButton>
      </PageHeader>
      <p className="max-w-3xl text-muted">
        Uønskede hendelser: personskader, nestenulykker, skade på utstyr og miljø. Feltarbeiderne melder fra appen, og ledelsen følger opp med årsak og tiltak.
      </p>
      <div className="flex flex-wrap items-end gap-3">
        <Segmenter etikett="Vis" valg={faner} verdi={fane} onVelg={(f) => { setFane(f); setValgt(null); }} />
        <div className="min-w-56 flex-[1_1_240px]">
          <Field label="Søk" value={sok} onChange={(e) => setSok(e.target.value)} placeholder="Hendelse, type, sted eller ansvarlig" />
        </div>
        {leder && (
          <div className="flex items-end gap-2">
            <div className="w-28">
              <Field label="Årsrapport" type="number" inputMode="numeric" min={2000} max={2100} value={ar} onChange={(e) => setAr(Number(e.target.value))} />
            </div>
            <SecondaryButton className="h-12" onClick={() => rapport.mutate()} disabled={rapport.isPending || ar < 2000 || ar > 2100}>
              <Ikon navn="dokument" />
              {rapport.isPending ? "Lager …" : "Last ned PDF"}
            </SecondaryButton>
          </div>
        )}
      </div>
      <ErrorText>{rapport.error?.message}</ErrorText>
      <div className="flex flex-wrap items-start gap-5">
        <div className="min-w-0 flex-[1_1_380px]">
          <ErrorText>{hendelser.error?.message}</ErrorText>
          {hendelser.isPending ? (
            <Laster />
          ) : synlige.length === 0 && hendelser.isSuccess ? (
            <Empty>{fane === "apen" ? "Ingen åpne hendelser." : "Ingen lukkede hendelser."}</Empty>
          ) : (
            <ul className="divide-y divide-line overflow-hidden rounded-card bg-surface">
              {synlige.map((h) => (
                <li key={h.id}>
                  <button
                    type="button"
                    onClick={() => setValgt(h.id)}
                    className={"flex min-h-12 w-full items-start gap-3 px-4 py-3 text-left hover:bg-raised " + (valgt === h.id ? "bg-raised" : "")}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-semibold">{h.title}</div>
                      <div className="truncate text-sm text-muted">
                        {[dato(h.occurred_on), h.site_name ?? h.location, h.reported_by_name].filter(Boolean).join(" · ")}
                      </div>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <Badge tone={typeTone(h.kind)}>{hendelseTypeNavn(h.kind)}</Badge>
                      {h.status === "apen" && !h.measures && <span className="text-xs text-muted">Mangler tiltak</span>}
                      {h.due_date && h.status === "apen" && (
                        <span className={"text-xs " + (forfalt(h.due_date) ? "font-semibold text-crit" : "text-muted")}>Frist {dato(h.due_date)}</span>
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
            {valgt === "ny" ? (
              <NyHendelse ferdig={(id) => setValgt(id)} avbryt={() => setValgt(null)} />
            ) : valgtHendelse ? (
              <HendelseDetalj key={valgtHendelse.id} h={valgtHendelse} leder={leder} lukk={() => setValgt(null)} />
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}

function HendelseDetalj({ h, leder, lukk }: { h: Hendelse; leder: boolean; lukk: () => void }) {
  const queryClient = useQueryClient();
  const steder = useQuery(stederQuery);
  const brukere = useQuery(brukereQuery);
  const personvalg = useMemo(() => brukerValg(brukere.data), [brukere.data]);
  const stedvalg = useMemo(() => (steder.data ?? []).filter((s) => !s.archived).map((s) => ({ id: s.id, navn: s.name, detalj: s.address ?? undefined })), [steder.data]);
  const [type, setType] = useState<HendelseType>(h.kind);
  const [tittel, setTittel] = useState(h.title);
  const [beskrivelse, setBeskrivelse] = useState(h.description ?? "");
  const [tid, setTid] = useState(lokalTid(new Date(h.occurred_at)));
  const [sted, setSted] = useState(h.site_id ?? "");
  const [stedTekst, setStedTekst] = useState(h.location ?? "");
  const [straks, setStraks] = useState(h.immediate_action ?? "");
  const [fravaer, setFravaer] = useState(h.absence);
  const [ansvarlig, setAnsvarlig] = useState(h.responsible_id ?? "");
  const [frist, setFrist] = useState(h.due_date ?? "");
  const [arsak, setArsak] = useState(h.cause ?? "");
  const [tiltak, setTiltak] = useState(h.measures ?? "");
  const [notat, setNotat] = useState("");
  const [lukker, setLukker] = useState(false);
  const oppdater = () => queryClient.invalidateQueries({ queryKey: ["hendelser"] });
  const apen = h.status === "apen";
  const endret =
    type !== h.kind ||
    tittel !== h.title ||
    beskrivelse !== (h.description ?? "") ||
    tid !== lokalTid(new Date(h.occurred_at)) ||
    sted !== (h.site_id ?? "") ||
    stedTekst !== (h.location ?? "") ||
    straks !== (h.immediate_action ?? "") ||
    fravaer !== h.absence ||
    ansvarlig !== (h.responsible_id ?? "") ||
    frist !== (h.due_date ?? "") ||
    arsak !== (h.cause ?? "") ||
    tiltak !== (h.measures ?? "");

  const lagre = useMutation({
    meta: { melding: "Hendelsen er lagret" },
    mutationFn: () =>
      endreHendelse(h.id, {
        kind: type,
        title: tittel.trim(),
        description: beskrivelse.trim() || null,
        occurred_at: new Date(tid).toISOString(),
        site_id: sted || null,
        location: stedTekst.trim() || null,
        immediate_action: straks.trim() || null,
        absence: fravaer,
        responsible_id: ansvarlig || null,
        due_date: frist || null,
        cause: arsak.trim() || null,
        measures: tiltak.trim() || null,
      }),
    onSuccess: oppdater,
  });
  const lukkMut = useMutation({ meta: { melding: "Hendelsen er lukket" }, mutationFn: () => lukkHendelse(h.id, notat), onSuccess: oppdater });

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 text-sm text-muted">
          Meldt {dato(h.reported_at)}
          {h.reported_by_name && ` av ${h.reported_by_name}`}
        </div>
        <button type="button" aria-label="Lukk" onClick={lukk} className="grid size-12 shrink-0 place-items-center rounded-control text-muted hover:bg-raised">
          <Ikon navn="fjern" />
        </button>
      </div>

      <fieldset disabled={!apen || !leder} className="space-y-4">
        <Valgknapper etikett="Type" valg={hendelseTyper} verdi={type} onVelg={setType} />
        <Field label="Hva skjedde" value={tittel} onChange={(e) => setTittel(e.target.value)} required />
        <Field label="Når" type="datetime-local" value={tid} onChange={(e) => setTid(e.target.value)} required />
        <Velger etikett="Sted" husk="sted" tomValg="Uten sted" plassholder="Søk sted" valg={stedvalg} verdi={sted} onVelg={setSted} />
        <Field label="Hvor (fritekst)" value={stedTekst} onChange={(e) => setStedTekst(e.target.value)} placeholder="F.eks. verkstedet eller E6 ved Sluppen" />
        <TextArea label="Beskrivelse" value={beskrivelse} onChange={(e) => setBeskrivelse(e.target.value)} />
        <TextArea label="Strakstiltak" value={straks} onChange={(e) => setStraks(e.target.value)} />
        {type === "personskade" && (
          <div className="flex items-center justify-between gap-3">
            <span>Fravær ut over skadedagen</span>
            <Switch label="Fravær ut over skadedagen" checked={fravaer} onChange={setFravaer} disabled={!apen || !leder} />
          </div>
        )}
        <h3 className="pt-2 font-semibold">Oppfølging</h3>
        <TextArea label="Årsak" value={arsak} onChange={(e) => setArsak(e.target.value)} placeholder="Hvorfor skjedde det?" />
        <TextArea label="Tiltak" value={tiltak} onChange={(e) => setTiltak(e.target.value)} placeholder="Hva gjør vi så det ikke skjer igjen?" />
        <Velger etikett="Ansvarlig for tiltak" husk="person" tomValg="Ingen ansvarlig" plassholder="Søk person" valg={personvalg} verdi={ansvarlig} onVelg={setAnsvarlig} />
        <Field label="Frist" type="date" value={frist} onChange={(e) => setFrist(e.target.value)} />
      </fieldset>
      {apen && leder && endret && (
        <SecondaryButton onClick={() => lagre.mutate()} disabled={!tittel.trim() || !tid || lagre.isPending}>
          {lagre.isPending ? "Lagrer …" : "Lagre endringer"}
        </SecondaryButton>
      )}

      <Bilder ider={h.image_ids} lastOpp={apen ? async (f) => { await leggBildePaHendelse(h.id, f); await oppdater(); } : undefined} />

      {!apen ? (
        <div className="rounded-control bg-ok-bg p-3 text-sm">
          <div className="font-semibold text-ok">Lukket {h.closed_at && dato(h.closed_at)}</div>
          {h.closing_note && <p className="mt-1 whitespace-pre-wrap">{h.closing_note}</p>}
        </div>
      ) : lukker ? (
        <div className="space-y-2">
          <TextArea label="Hva ble gjort (valgfritt)" value={notat} onChange={(e) => setNotat(e.target.value)} autoFocus />
          <div className="flex flex-wrap gap-2">
            <PrimaryButton className="sm:w-auto" onClick={() => lukkMut.mutate()} disabled={lukkMut.isPending}>
              Lukk hendelsen
            </PrimaryButton>
            <SecondaryButton className="h-14" onClick={() => setLukker(false)}>
              Avbryt
            </SecondaryButton>
          </div>
        </div>
      ) : (
        (leder || h.responsible_id) && (
          <SecondaryButton onClick={() => setLukker(true)} disabled={endret}>
            <Ikon navn="lagre" />
            Tiltakene er gjort, lukk hendelsen
          </SecondaryButton>
        )
      )}
      <ErrorText>{lagre.error?.message ?? lukkMut.error?.message}</ErrorText>
    </div>
  );
}

function NyHendelse({ ferdig, avbryt }: { ferdig: (id: string) => void; avbryt: () => void }) {
  const queryClient = useQueryClient();
  const steder = useQuery(stederQuery);
  const stedvalg = useMemo(() => (steder.data ?? []).filter((s) => !s.archived).map((s) => ({ id: s.id, navn: s.name, detalj: s.address ?? undefined })), [steder.data]);
  const [type, setType] = useState<HendelseType>("nestenulykke");
  const [tittel, setTittel] = useState("");
  const [tid, setTid] = useState(() => lokalTid(new Date()));
  const [sted, setSted] = useState("");
  const [stedTekst, setStedTekst] = useState("");
  const [beskrivelse, setBeskrivelse] = useState("");
  const [straks, setStraks] = useState("");
  const [fravaer, setFravaer] = useState(false);

  const lag = useMutation({
    meta: { melding: "Hendelsen er meldt" },
    mutationFn: () =>
      meldHendelse({
        kind: type,
        title: tittel.trim(),
        occurred_at: new Date(tid).toISOString(),
        site_id: sted || null,
        location: stedTekst.trim() || null,
        description: beskrivelse.trim() || null,
        immediate_action: straks.trim() || null,
        absence: type === "personskade" ? fravaer : false,
      }),
    onSuccess: (h) => {
      void queryClient.invalidateQueries({ queryKey: ["hendelser"] });
      ferdig(h.id);
    },
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (tittel.trim() && tid) lag.mutate();
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <h2 className="text-xl font-semibold">Meld uønsket hendelse</h2>
      <Valgknapper etikett="Type" valg={hendelseTyper} verdi={type} onVelg={setType} />
      <Field label="Hva skjedde" value={tittel} onChange={(e) => setTittel(e.target.value)} required autoFocus />
      <Field label="Når" type="datetime-local" value={tid} onChange={(e) => setTid(e.target.value)} required />
      <Velger etikett="Sted" husk="sted" tomValg="Uten sted" plassholder="Søk sted" valg={stedvalg} verdi={sted} onVelg={setSted} />
      {!sted && <Field label="Hvor (fritekst)" value={stedTekst} onChange={(e) => setStedTekst(e.target.value)} placeholder="F.eks. verkstedet eller E6 ved Sluppen" />}
      <TextArea label="Beskrivelse (valgfritt)" value={beskrivelse} onChange={(e) => setBeskrivelse(e.target.value)} />
      <TextArea label="Strakstiltak (valgfritt)" value={straks} onChange={(e) => setStraks(e.target.value)} />
      {type === "personskade" && (
        <div className="flex items-center justify-between gap-3">
          <span>Fravær ut over skadedagen</span>
          <Switch label="Fravær ut over skadedagen" checked={fravaer} onChange={setFravaer} />
        </div>
      )}
      <p className="text-sm text-muted">Bilder legger du til etter at hendelsen er meldt.</p>
      <ErrorText>{lag.error?.message}</ErrorText>
      <div className="flex flex-wrap gap-2">
        <PrimaryButton type="submit" disabled={!tittel.trim() || !tid || lag.isPending} className="sm:w-auto">
          Meld hendelse
        </PrimaryButton>
        <SecondaryButton className="h-14" onClick={avbryt}>
          Avbryt
        </SecondaryButton>
      </div>
    </form>
  );
}
