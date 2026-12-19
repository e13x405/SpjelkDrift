// Objekter: ting på et sted som skal kontrolleres eller vedlikeholdes (brannslukker, sluk, lekeplass).
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useRullTilValgt } from "../../lib/rull";
import { Ikon } from "../../ikoner";
import { stederQuery } from "../../lib/drift";
import { importerObjekter, lagreObjekt, objektEtiketter, objekterQuery, objektQuery, type Objekt } from "../../lib/kjerne";
import { Empty, ErrorText, Field, Laster, PageHeader, PrimaryButton, SecondaryButton, TextArea, TextButton } from "../../ui";
import { passer, sistBrukt, Velger } from "../../Velger";
import { useSnarvei } from "../../lib/snarvei";
import { SideFilter } from "../Toppmeny";

export function Objekter() {
  const objekter = useQuery(objekterQuery);
  const [sok, setSok] = useState("");
  const [redigerer, setRedigerer] = useState<Objekt | "ny" | "import" | null>(null);
  const detaljRef = useRullTilValgt<HTMLDivElement>(redigerer);
  useSnarvei("n", () => setRedigerer("ny"));
  useSnarvei("escape", () => setRedigerer(null));
  // ?id= kommer fra QR-etiketten (/o/<id>) eller en lenke: åpne objektet.
  const { id: valgtId } = useSearch({ strict: false }) as { id?: string };
  const navigate = useNavigate();
  const valgt = useQuery({ ...objektQuery(valgtId ?? ""), enabled: !!valgtId });
  useEffect(() => {
    if (valgt.data) setRedigerer(valgt.data.object);
  }, [valgt.data]);
  const lukk = () => {
    setRedigerer(null);
    if (valgtId) void navigate({ to: "/objekter", search: {}, replace: true });
  };
  const etiketter = useMutation({ meta: { melding: "Etikettene er lastet ned" }, mutationFn: objektEtiketter });

  // Gruppert per sted, i stedenes rekkefølge fra serveren.
  const grupper = useMemo(() => {
    const m = new Map<string, { id: string; sted: string; objekter: Objekt[] }>();
    for (const o of objekter.data ?? []) {
      if (!passer({ id: o.id, navn: o.name, detalj: `${o.site_name} ${o.category ?? ""} ${o.location ?? ""}` }, sok)) continue;
      const g = m.get(o.site_id) ?? { id: o.site_id, sted: o.site_name, objekter: [] };
      g.objekter.push(o);
      m.set(o.site_id, g);
    }
    return [...m.values()];
  }, [objekter.data, sok]);

  return (
    <div className="space-y-5">
      <PageHeader title="Objekter">
        <SideFilter />
        <SecondaryButton disabled={etiketter.isPending || !objekter.data?.length} onClick={() => etiketter.mutate({})}>
          <Ikon navn="dokument" /> QR-etiketter
        </SecondaryButton>
        <SecondaryButton onClick={() => setRedigerer("import")}>Importer fra Excel</SecondaryButton>
        <PrimaryButton className="sm:w-auto" onClick={() => setRedigerer("ny")}>
          <span className="inline-flex items-center gap-2">
            <Ikon navn="pluss" />
            Nytt objekt
          </span>
        </PrimaryButton>
      </PageHeader>
      <p className="max-w-2xl text-muted">Det som skal kontrolleres eller vedlikeholdes på et sted, for eksempel brannslukkere, sluk eller en lekeplass. Oppgaver og avvik kan knyttes til et objekt.</p>
      <div className="flex flex-wrap items-start gap-5">
        <div className="min-w-0 flex-[1_1_380px] space-y-4">
          <Field label="Søk" value={sok} onChange={(e) => setSok(e.target.value)} placeholder="Objekt, sted, kategori eller plassering" />
          <ErrorText>{objekter.error?.message ?? etiketter.error?.message ?? valgt.error?.message}</ErrorText>
          {objekter.isPending && <Laster />}
          {grupper.length === 0 && objekter.isSuccess && <Empty>{sok ? "Ingen treff." : "Ingen objekter ennå."}</Empty>}
          {grupper.map((g) => (
            <section key={g.id} className="overflow-hidden rounded-card bg-surface">
              <div className="flex items-center justify-between gap-3 border-b border-line pl-4 pr-1">
                <h2 className="py-2 text-sm font-semibold text-muted">{g.sted}</h2>
                <TextButton disabled={etiketter.isPending} onClick={() => etiketter.mutate({ site_id: g.id, navn: g.sted })}>
                  QR-etiketter
                </TextButton>
              </div>
              <ul className="divide-y divide-line">
                {g.objekter.map((o) => (
                  <li key={o.id}>
                    <button type="button" onClick={() => setRedigerer(o)} className="flex w-full min-h-12 items-center gap-3 px-4 py-2 text-left hover:bg-raised">
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-semibold">
                          {o.asset_code && <span className="tall mr-2 font-mono text-sm font-semibold text-link">{o.asset_code}</span>}
                          {o.name}
                        </div>
                        <div className="truncate text-sm text-muted">{[o.category, o.location].filter(Boolean).join(" · ")}</div>
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
        {redigerer === "import" && (
          <div ref={detaljRef} className="min-w-0 flex-[1_1_320px] rounded-card bg-surface p-5 lg:max-w-md">
            <Import ferdig={lukk} />
          </div>
        )}
        {redigerer && redigerer !== "import" && (
          <div ref={detaljRef} className="min-w-0 flex-[1_1_320px] rounded-card bg-surface p-5 lg:max-w-md">
            <ObjektSkjema key={redigerer === "ny" ? "ny" : redigerer.id} objekt={redigerer === "ny" ? null : redigerer} ferdig={lukk} />
          </div>
        )}
      </div>
    </div>
  );
}

/** Import fra CSV: filen sjekkes først, og ingenting lagres før alt er i orden. */
function Import({ ferdig }: { ferdig: () => void }) {
  const qc = useQueryClient();
  const [fil, setFil] = useState<File | null>(null);
  const sjekk = useMutation({ mutationFn: (f: File) => importerObjekter(f, true) });
  const lagre = useMutation({
    mutationFn: (f: File) => importerObjekter(f, false),
    onSuccess: (r) => {
      if (!r.errors.length) qc.invalidateQueries({ queryKey: ["objekter"] });
    },
  });
  const velg = (f: File | undefined) => {
    if (!f) return;
    setFil(f);
    lagre.reset();
    sjekk.mutate(f);
  };
  const resultat = lagre.data ?? sjekk.data;
  const ferdigLagret = lagre.data && !lagre.data.dry_run;
  return (
    <div className="space-y-4">
      <h2 className="text-lg font-semibold">Importer objekter</h2>
      <p className="text-sm text-muted">
        Lagre regnearket som CSV i Excel («Lagre som» → CSV). Første rad er overskrifter. Kolonnene <b>Sted</b> og <b>Objekt</b> må være med;{" "}
        <b>Kategori</b>, <b>Plassering</b> og <b>Notat</b> kan være med. Stedene må finnes fra før, med samme navn.
      </p>
      {!ferdigLagret && (
        <label className="flex min-h-14 cursor-pointer items-center justify-center rounded-control border border-dashed border-line px-4 text-center hover:bg-raised">
          {fil ? fil.name : "Velg CSV-fil"}
          <input type="file" accept=".csv,text/csv" className="sr-only" onChange={(e) => velg(e.target.files?.[0])} />
        </label>
      )}
      {sjekk.isPending && <p className="text-muted">Sjekker filen …</p>}
      <ErrorText>{sjekk.error?.message ?? lagre.error?.message}</ErrorText>
      {resultat && resultat.errors.length > 0 && (
        <div className="rounded-card bg-crit-bg px-4 py-3 text-crit">
          <div className="font-semibold">Rett dette i filen og prøv igjen</div>
          <ul className="mt-1 max-h-64 list-disc overflow-auto pl-5 text-sm">
            {resultat.errors.map((f, i) => (
              <li key={i}>{f.line ? `Linje ${f.line}: ${f.message}` : f.message}</li>
            ))}
          </ul>
        </div>
      )}
      {ferdigLagret ? (
        <>
          <p className="rounded-card bg-ok-bg px-4 py-3 text-ok">{lagre.data!.created} objekter er lagt inn.</p>
          <SecondaryButton onClick={ferdig}>Lukk</SecondaryButton>
        </>
      ) : (
        <div className="flex gap-3">
          {fil && sjekk.data && !sjekk.data.errors.length && (
            <PrimaryButton className="px-6" disabled={lagre.isPending} onClick={() => lagre.mutate(fil)}>
              {lagre.isPending ? "Importerer …" : `Importer ${sjekk.data.created} objekter`}
            </PrimaryButton>
          )}
          <TextButton onClick={ferdig}>Avbryt</TextButton>
        </div>
      )}
    </div>
  );
}

function ObjektSkjema({ objekt, ferdig }: { objekt: Objekt | null; ferdig: () => void }) {
  const queryClient = useQueryClient();
  const steder = useQuery(stederQuery);
  const stedvalg = useMemo(() => (steder.data ?? []).filter((s) => !s.archived).map((s) => ({ id: s.id, navn: s.name, detalj: s.address ?? undefined })), [steder.data]);
  // Nye objekter legges ofte inn mange på samme sted etter hverandre.
  const [sted, setSted] = useState(objekt?.site_id ?? sistBrukt("sted", stedvalg));
  const [navn, setNavn] = useState(objekt?.name ?? "");
  const [kategori, setKategori] = useState(objekt?.category ?? "");
  const [plassering, setPlassering] = useState(objekt?.location ?? "");
  const [notat, setNotat] = useState(objekt?.note ?? "");
  const [id, setId] = useState(objekt?.asset_code ?? "");
  const detalj = useQuery({ ...objektQuery(objekt?.id ?? ""), enabled: !!objekt });

  const lagre = useMutation({
    meta: { melding: (arkiv) => (arkiv ? "Objektet er arkivert" : "Objektet er lagret") },
    mutationFn: (archived: boolean) =>
      lagreObjekt(objekt?.id ?? null, { site_id: sted, name: navn.trim(), category: kategori.trim() || null, location: plassering.trim() || null, note: notat.trim() || null, archived, asset_code: objekt || id.trim() ? id.trim() : undefined }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: objekterQuery.queryKey });
      ferdig();
    },
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (sted && navn.trim()) lagre.mutate(false);
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <h2 className="text-xl font-semibold">{objekt ? "Endre objekt" : "Nytt objekt"}</h2>
      {detalj.data && (
        <dl className="grid gap-x-4 gap-y-1 rounded-control bg-raised px-4 py-3 text-sm sm:grid-cols-[auto_1fr]">
          <dt className="text-muted">Sist utført</dt>
          <dd>{detalj.data.last_completed_at ? `${new Date(detalj.data.last_completed_at).toLocaleDateString("nb-NO", { day: "numeric", month: "short", year: "numeric" })} · ${detalj.data.last_completed_title ?? ""}` : "Aldri"}</dd>
          <dt className="text-muted">Neste forfall</dt>
          <dd>{detalj.data.next_due ? `${new Date(detalj.data.next_due).toLocaleDateString("nb-NO", { day: "numeric", month: "short", year: "numeric" })} · ${detalj.data.next_due_title ?? ""}` : "Ikke planlagt"}</dd>
        </dl>
      )}
      <Velger etikett="Sted" husk="sted" plassholder="Søk sted" valg={stedvalg} verdi={sted} onVelg={setSted} />
      <Field label="Navn" value={navn} onChange={(e) => setNavn(e.target.value)} required autoFocus={!objekt} placeholder="For eksempel Brannslukker 2. etasje" />
      <Field label="Kategori (valgfritt)" value={kategori} onChange={(e) => setKategori(e.target.value)} placeholder="Brannslukker, sluk, lekeplass …" />
      <Field label="Plassering (valgfritt)" value={plassering} onChange={(e) => setPlassering(e.target.value)} placeholder="Ved hovedinngangen" />
      <div className="max-w-56">
        <Field label="ID (foreslås automatisk)" value={id} onChange={(e) => setId(e.target.value.toUpperCase())} placeholder="BS201" maxLength={16} />
      </div>
      <p className="-mt-2 text-sm text-muted">Type, etasje og nummer, for eksempel BS201 = brannslange, 2. etasje, nr. 1. Står stort på QR-etiketten.</p>
      <TextArea label="Notat (valgfritt)" value={notat} onChange={(e) => setNotat(e.target.value)} />
      <ErrorText>{lagre.error?.message}</ErrorText>
      <div className="flex flex-wrap gap-2">
        <PrimaryButton type="submit" disabled={!sted || !navn.trim() || lagre.isPending} className="sm:w-auto">
          Lagre
        </PrimaryButton>
        <SecondaryButton className="h-14" onClick={ferdig}>
          Avbryt
        </SecondaryButton>
        {objekt && (
          <TextButton onClick={() => lagre.mutate(true)} disabled={lagre.isPending}>
            Arkiver
          </TextButton>
        )}
      </div>
    </form>
  );
}
