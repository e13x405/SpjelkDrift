// Sjekklister: maler med punkter som følger med en oppgave (OK / ikke OK, tall eller tekst).
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Ikon } from "../../ikoner";
import { bibliotekQuery, lagreSjekkliste, sjekklisterQuery, taIBruk, sjekkpunktTyper, type Sjekkliste, type Sjekkpunkt } from "../../lib/kjerne";
import { Badge, ErrorText, Field, PrimaryButton, SecondaryButton, TextButton, Tom } from "../../ui";
import { useSnarvei } from "../../lib/snarvei";
import { nyId } from "../../lib/uuid";

const nyttPunkt = (): Sjekkpunkt => ({ id: nyId(), kind: "sjekk", text: "" });

export function Sjekklister() {
  const maler = useQuery(sjekklisterQuery);
  const [redigerer, setRedigerer] = useState<Sjekkliste | "ny" | null>(null);
  useSnarvei("n", () => setRedigerer("ny"));
  useSnarvei("escape", () => setRedigerer(null));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-muted">Punkter som skal sjekkes når en oppgave eller en kontroll utføres. Punkter som ikke er OK blir avvik av seg selv.</p>
        {(maler.data?.length ?? 0) > 0 && (
          <PrimaryButton className="sm:w-auto" onClick={() => setRedigerer("ny")}>
            <span className="inline-flex items-center gap-2">
              <Ikon navn="pluss" />
              Ny sjekkliste
            </span>
          </PrimaryButton>
        )}
      </div>
      <div className="flex flex-wrap items-start gap-5">
        <div className="min-w-0 flex-[1_1_320px]">
          <ErrorText>{maler.error?.message}</ErrorText>
          {maler.data?.length === 0 && (
            <Tom
              ikon="sjekkliste"
              tittel="Lag den første sjekklisten"
              handling={<PrimaryButton className="sm:w-auto" onClick={() => setRedigerer("ny")}>Ny sjekkliste</PrimaryButton>}
            >
              En sjekkliste er punktene som skal gås gjennom når en oppgave utføres, for eksempel «Trykk OK på slukkeren». Punkter som ikke er OK blir avvik av seg selv.
            </Tom>
          )}
          {!!maler.data?.length && (
            <ul className="divide-y divide-line overflow-hidden rounded-card bg-surface">
              {maler.data.map((m) => (
                <li key={m.id}>
                  <button type="button" onClick={() => setRedigerer(m)} className="flex w-full min-h-12 items-center gap-3 px-4 py-3 text-left hover:bg-raised">
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-semibold">{m.name}</div>
                      <div className="text-sm text-muted">
                        {m.items.length} punkter{m.archived && " · arkivert"}
                      </div>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <Bibliotek brukte={new Set(maler.data?.map((m) => m.name))} apne={setRedigerer} />
        </div>
        {redigerer && (
          <div className="min-w-0 flex-[2_1_420px] rounded-card bg-surface p-5">
            <MalSkjema key={redigerer === "ny" ? "ny" : redigerer.id} mal={redigerer === "ny" ? null : redigerer} ferdig={() => setRedigerer(null)} />
          </div>
        )}
      </div>
    </div>
  );
}

const modulnavn: Record<string, string> = { brannvern: "Brannvern", vedlikehold: "Vedlikehold", hms: "HMS", sesongdrift: "Sesongdrift" };

/** Ferdige sjekklister for modulene som er på. «Ta i bruk» lager en kopi som kan endres fritt. */
function Bibliotek({ brukte, apne }: { brukte: Set<string>; apne: (m: Sjekkliste) => void }) {
  const qc = useQueryClient();
  const bibliotek = useQuery(bibliotekQuery);
  const ta = useMutation({
    mutationFn: taIBruk,
    onSuccess: (mal) => {
      qc.invalidateQueries({ queryKey: ["sjekklister"] });
      apne(mal);
    },
  });
  if (!bibliotek.data?.length) return null;
  return (
    <section className="mt-6 space-y-2">
      <h2 className="font-semibold">Ferdige sjekklister</h2>
      <p className="text-sm text-muted">Klare til bruk. Du kan endre dem etterpå.</p>
      <ErrorText>{ta.error?.message}</ErrorText>
      <ul className="divide-y divide-line overflow-hidden rounded-card bg-surface">
        {bibliotek.data.map((f) => (
          <li key={f.key} className="flex min-h-12 items-center gap-3 px-4 py-3">
            <div className="min-w-0 flex-1">
              <div className="truncate font-semibold">{f.name}</div>
              <div className="text-sm text-muted">
                {[modulnavn[f.module] ?? f.module, `${f.items.length} punkter`, f.interval].join(" · ")}
              </div>
            </div>
            {brukte.has(f.name) ? (
              <Badge tone="ok">I bruk</Badge>
            ) : (
              <SecondaryButton disabled={ta.isPending} onClick={() => ta.mutate(f.key)}>
                Ta i bruk
              </SecondaryButton>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function MalSkjema({ mal, ferdig }: { mal: Sjekkliste | null; ferdig: () => void }) {
  const queryClient = useQueryClient();
  const [navn, setNavn] = useState(mal?.name ?? "");
  const [punkter, setPunkter] = useState<Sjekkpunkt[]>(mal?.items.length ? mal.items : [nyttPunkt()]);
  const endre = (i: number, del: Partial<Sjekkpunkt>) => setPunkter((p) => p.map((x, j) => (i === j ? { ...x, ...del } : x)));
  const flytt = (i: number, d: -1 | 1) =>
    setPunkter((p) => {
      const n = p.slice();
      [n[i], n[i + d]] = [n[i + d], n[i]];
      return n;
    });
  const gyldige = punkter.filter((p) => p.text.trim());

  const lagre = useMutation({
    meta: { melding: (arkiv) => (arkiv ? "Sjekklisten er arkivert" : "Sjekklisten er lagret") },
    mutationFn: (archived: boolean) =>
      lagreSjekkliste(mal?.id ?? null, { name: navn.trim(), items: gyldige.map((p) => ({ ...p, text: p.text.trim() })), archived, module: mal?.module ?? null }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: sjekklisterQuery.queryKey });
      ferdig();
    },
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (navn.trim() && gyldige.length) lagre.mutate(false);
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <h2 className="text-xl font-semibold">{mal ? "Endre sjekkliste" : "Ny sjekkliste"}</h2>
      <Field label="Navn" value={navn} onChange={(e) => setNavn(e.target.value)} required autoFocus={!mal} placeholder="For eksempel Månedskontroll brannslukker" />
      <ol className="space-y-2">
        {punkter.map((p, i) => (
          <li key={p.id} className="flex flex-wrap items-center gap-2 rounded-control border border-line p-2">
            <span className="w-6 text-center text-sm font-semibold text-muted">{i + 1}</span>
            <input
              aria-label={`Punkt ${i + 1}`}
              value={p.text}
              onChange={(e) => endre(i, { text: e.target.value })}
              onKeyDown={(e) => {
                // Enter på siste punkt gir et nytt punkt, så en hel liste kan skrives uten mus.
                if (e.key === "Enter") {
                  e.preventDefault();
                  if (i === punkter.length - 1 && p.text.trim()) setPunkter((x) => [...x, nyttPunkt()]);
                }
              }}
              autoFocus={i > 0 && i === punkter.length - 1 && !p.text}
              placeholder="Hva skal sjekkes"
              className="h-12 min-w-0 flex-[1_1_200px] rounded-control border border-line bg-bg px-3 text-text outline-none focus:border-link"
            />
            <select
              aria-label={`Svartype for punkt ${i + 1}`}
              value={p.kind}
              onChange={(e) => endre(i, { kind: e.target.value as Sjekkpunkt["kind"] })}
              className="h-12 rounded-control border border-line bg-bg px-2 text-text"
            >
              {sjekkpunktTyper.map((t) => (
                <option key={t.verdi} value={t.verdi}>
                  {t.navn}
                </option>
              ))}
            </select>
            <div className="flex">
              <PunktKnapp navn="opp" etikett="Flytt opp" onClick={() => flytt(i, -1)} disabled={i === 0} />
              <PunktKnapp navn="ned" etikett="Flytt ned" onClick={() => flytt(i, 1)} disabled={i === punkter.length - 1} />
              <PunktKnapp navn="slett" etikett="Fjern punktet" onClick={() => setPunkter((x) => x.filter((_, j) => j !== i))} disabled={punkter.length === 1} />
            </div>
          </li>
        ))}
      </ol>
      <TextButton onClick={() => setPunkter((x) => [...x, nyttPunkt()])}>
        <Ikon navn="pluss" />
        Legg til punkt
      </TextButton>
      {mal && <p className="text-sm text-muted">Endringer gjelder nye oppgaver. Oppgaver som er laget, beholder sjekklisten de fikk.</p>}
      <ErrorText>{lagre.error?.message}</ErrorText>
      <div className="flex flex-wrap gap-2">
        <PrimaryButton type="submit" disabled={!navn.trim() || !gyldige.length || lagre.isPending} className="sm:w-auto">
          Lagre
        </PrimaryButton>
        <SecondaryButton className="h-14" onClick={ferdig}>
          Avbryt
        </SecondaryButton>
        {mal && (
          <TextButton onClick={() => lagre.mutate(!mal.archived)} disabled={lagre.isPending}>
            {mal.archived ? "Hent fra arkivet" : "Arkiver"}
          </TextButton>
        )}
      </div>
    </form>
  );
}

function PunktKnapp({ navn, etikett, onClick, disabled }: { navn: "opp" | "ned" | "slett"; etikett: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" aria-label={etikett} title={etikett} onClick={onClick} disabled={disabled} className="grid size-12 place-items-center rounded-control text-muted hover:bg-raised disabled:opacity-30">
      <Ikon navn={navn} />
    </button>
  );
}
