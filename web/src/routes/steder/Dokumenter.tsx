// FDV-dokumenter på stedet: last opp, gi navn, kategori, objekt og utløpsdato, åpne og slett.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Ikon } from "../../ikoner";
import { apneFdv, endreFdv, lastOppFdv, slettFdv, stedDokumenterQuery, storrelse, utlopStatus, type FdvDokument } from "../../lib/fdv";
import { dato, objekterQuery } from "../../lib/kjerne";
import { Badge, ErrorText, Field, PrimaryButton, TextButton } from "../../ui";
import { Velger } from "../../Velger";
import { bekreft } from "../../lib/bekreft";

const standardKategorier = ["Bruksanvisning", "Brannteknisk", "El-kontroll", "Tegning", "Serviceavtale", "Garanti", "Samsvarserklæring"];

export function Dokumenter({ stedId }: { stedId: string }) {
  const qc = useQueryClient();
  const dokumenter = useQuery(stedDokumenterQuery(stedId));
  const [redigerer, setRedigerer] = useState<string | null>(null);
  const opp = useMutation({
    mutationFn: async (filer: File[]) => {
      let siste: FdvDokument | null = null;
      for (const f of filer) siste = await lastOppFdv(stedId, f);
      return { siste, antall: filer.length };
    },
    onSuccess: ({ siste, antall }) => {
      qc.invalidateQueries({ queryKey: ["fdv"] });
      // Én fil: åpne den for å sette kategori og utløpsdato med en gang.
      if (siste && antall === 1) setRedigerer(siste.id);
    },
  });
  const apne = useMutation({ mutationFn: apneFdv });

  const liste = useMemo(
    () => [...(dokumenter.data ?? [])].sort((a, b) => (a.category ?? "~").localeCompare(b.category ?? "~", "nb") || a.title.localeCompare(b.title, "nb")),
    [dokumenter.data],
  );

  return (
    <div className="space-y-2 rounded-control border border-line p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="font-semibold">Dokumenter</div>
        <label className="inline-flex min-h-12 shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-control px-3 font-semibold text-link hover:bg-raised">
          <Ikon navn="pluss" />
          {opp.isPending ? "Laster opp …" : "Last opp"}
          <input
            type="file"
            multiple
            className="sr-only"
            accept=".pdf,image/*,.doc,.docx,.xls,.xlsx,.ppt,.pptx"
            onChange={(e) => {
              const filer = [...(e.target.files ?? [])];
              e.target.value = "";
              if (filer.length) opp.mutate(filer);
            }}
          />
        </label>
      </div>
      <ErrorText>{dokumenter.error?.message ?? opp.error?.message ?? apne.error?.message}</ErrorText>
      {dokumenter.isSuccess && liste.length === 0 && (
        <p className="text-sm text-muted">Bruksanvisninger, el-kontroll, tegninger og annet som hører til stedet. PDF, bilder og Office-filer, opptil 10 MB.</p>
      )}
      {liste.length > 0 && (
        <ul className="divide-y divide-line">
          {liste.map((d) => {
            const status = utlopStatus(d.valid_until);
            return (
              <li key={d.id} className="py-1">
                <div className="flex items-center gap-2">
                  <button type="button" onClick={() => apne.mutate(d)} className="flex min-h-12 min-w-0 flex-1 items-center gap-2 py-1 text-left hover:underline">
                    <Ikon navn="dokument" className="mt-0.5 shrink-0 self-start text-muted" />
                    <span className="min-w-0">
                      <span className="block font-medium break-words">{d.title}</span>
                      <span className="block text-xs text-muted">
                        {[d.category, d.object_name, d.valid_until && `gjelder til ${dato(d.valid_until)}`, storrelse(d.size_bytes)].filter(Boolean).join(" · ")}
                      </span>
                      {status && (
                        <span className="mt-1 block">
                          <Badge tone={status === "utlopt" ? "crit" : "warn"}>{status === "utlopt" ? "Utløpt" : "Går ut snart"}</Badge>
                        </span>
                      )}
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-label={`Endre ${d.title}`}
                    onClick={() => setRedigerer(redigerer === d.id ? null : d.id)}
                    className="grid size-12 shrink-0 place-items-center rounded-control text-muted hover:bg-raised"
                  >
                    <Ikon navn="innstillinger" />
                  </button>
                </div>
                {redigerer === d.id && <DokumentSkjema dokument={d} stedId={stedId} kategorier={liste.map((x) => x.category)} lukk={() => setRedigerer(null)} />}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function DokumentSkjema({ dokument, stedId, kategorier, lukk }: { dokument: FdvDokument; stedId: string; kategorier: (string | null | undefined)[]; lukk: () => void }) {
  const qc = useQueryClient();
  const objekter = useQuery(objekterQuery);
  const [tittel, setTittel] = useState(dokument.title);
  const [kategori, setKategori] = useState(dokument.category ?? "");
  const [ekstra, setEkstra] = useState<string[]>([]);
  const [objekt, setObjekt] = useState(dokument.object_id ?? "");
  const [gyldig, setGyldig] = useState(dokument.valid_until ?? "");

  // Kategoriene er fri tekst; vi foreslår de vanlige og de som er brukt på stedet.
  const kategorivalg = useMemo(() => {
    const alle = new Set([...standardKategorier, ...kategorier.filter((k): k is string => !!k), ...ekstra]);
    return [...alle].map((k) => ({ id: k, navn: k }));
  }, [kategorier, ekstra]);
  const objektvalg = useMemo(
    () => (objekter.data ?? []).filter((o) => o.site_id === stedId).map((o) => ({ id: o.id, navn: o.name, detalj: [o.category, o.location].filter(Boolean).join(" · ") || undefined })),
    [objekter.data, stedId],
  );

  const lagre = useMutation({
    mutationFn: () => endreFdv(dokument.id, { title: tittel.trim() || dokument.filename, category: kategori || null, object_id: objekt || null, valid_until: gyldig || null }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["fdv"] });
      lukk();
    },
  });
  const slett = useMutation({
    mutationFn: () => slettFdv(dokument.id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["fdv"] }),
  });

  return (
    // Skjemaet ligger inne i stedets skjema: Enter skal lagre dokumentet, ikke stedet.
    <div
      className="mb-2 space-y-3 rounded-control bg-raised/50 p-3"
      onKeyDown={(e) => {
        const mal = e.target as HTMLElement;
        if (e.key === "Enter" && mal.tagName === "INPUT" && mal.getAttribute("role") !== "combobox") {
          e.preventDefault();
          lagre.mutate();
        }
      }}
    >
      <Field label="Navn" value={tittel} onChange={(e) => setTittel(e.target.value)} />
      <Velger
        etikett="Kategori"
        tomValg="Ingen kategori"
        plassholder="Søk eller skriv ny"
        valg={kategorivalg}
        verdi={kategori}
        onVelg={setKategori}
        onNy={(t) => {
          const k = t.trim();
          if (!k) return;
          setEkstra((e) => [...e, k]);
          setKategori(k);
        }}
        nyTekst="Ny kategori"
      />
      {objektvalg.length > 0 && <Velger etikett="Objekt (valgfritt)" tomValg="Hele stedet" plassholder="Søk objekt" valg={objektvalg} verdi={objekt} onVelg={setObjekt} />}
      <Field label="Gjelder til (valgfritt)" type="date" value={gyldig} onChange={(e) => setGyldig(e.target.value)} />
      <ErrorText>{lagre.error?.message ?? slett.error?.message}</ErrorText>
      <div className="flex flex-wrap items-center gap-2">
        <PrimaryButton type="button" className="px-6 sm:w-auto" disabled={lagre.isPending} onClick={() => lagre.mutate()}>
          {lagre.isPending ? "Lagrer …" : "Lagre"}
        </PrimaryButton>
        <TextButton onClick={lukk}>Avbryt</TextButton>
        <TextButton className="ml-auto !text-crit" disabled={slett.isPending} onClick={async () => (await bekreft({ tekst: `Slette «${dokument.title}»?`, ja: "Slett" })) && slett.mutate()}>
          <Ikon navn="slett" />
          Slett
        </TextButton>
      </div>
    </div>
  );
}
