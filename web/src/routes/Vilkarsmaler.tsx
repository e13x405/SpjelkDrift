// Vilkårsmaler for avtaler: tekst som kopieres inn i en avtale med «Bruk mal».
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Ikon } from "../ikoner";
import { bekreft } from "../lib/bekreft";
import { forslagQuery, lagreMal, malerQuery, slettMal, type Vilkarsmal } from "../lib/avtaler";
import { Card, Empty, ErrorText, Field, PrimaryButton, SecondaryButton, TextArea, TextButton } from "../ui";

export function Vilkarsmaler() {
  const queryClient = useQueryClient();
  const maler = useQuery(malerQuery);
  const forslag = useQuery(forslagQuery);
  const [redigerer, setRedigerer] = useState<Vilkarsmal | { name: string; body: string } | null>(null);
  const oppdater = () => queryClient.invalidateQueries({ queryKey: malerQuery.queryKey });
  const slett = useMutation({ mutationFn: slettMal, onSuccess: oppdater });

  return (
    <Card>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">Vilkårsmaler for avtaler</h2>
        {!redigerer && (
          <div className="flex flex-wrap">
            {forslag.data?.map((f) => (
              <TextButton key={f.name} onClick={() => setRedigerer({ name: f.name, body: f.body })}>
                Start fra «{f.name}»
              </TextButton>
            ))}
            <TextButton onClick={() => setRedigerer({ name: "", body: "" })}>
              <Ikon navn="pluss" />
              Ny mal
            </TextButton>
          </div>
        )}
      </div>
      <p className="mb-3 text-sm text-muted">
        Vilkår som tidspunkt for brøyting, snøhøyde og betaling. «Bruk mal» i en avtale kopierer teksten inn, så endringer her
        påvirker ikke avtaler som allerede er laget.
      </p>
      {redigerer ? (
        <MalEditor mal={redigerer} ferdig={() => setRedigerer(null)} />
      ) : maler.data?.length ? (
        <ul className="divide-y divide-line">
          {maler.data.map((m) => (
            <li key={m.id} className="flex items-center gap-2 py-2">
              <div className="min-w-0 flex-1">
                <div className="truncate font-semibold">{m.name}</div>
                <div className="truncate text-sm text-muted">{m.body.split("\n")[0]}</div>
              </div>
              <TextButton onClick={() => setRedigerer(m)}>Endre</TextButton>
              <button
                type="button"
                aria-label={`Slett ${m.name}`}
                title="Slett"
                disabled={slett.isPending}
                onClick={async () => (await bekreft({ tekst: `Slette malen «${m.name}»?`, ja: "Slett" })) && slett.mutate(m.id)}
                className="grid size-12 place-items-center rounded-control text-muted hover:bg-raised disabled:opacity-30"
              >
                <Ikon navn="slett" />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        maler.isSuccess && <Empty>Ingen maler ennå. Start fra forslaget, eller lagre vilkårene fra en avtale som mal.</Empty>
      )}
      <ErrorText>{maler.error?.message ?? slett.error?.message}</ErrorText>
    </Card>
  );
}

function MalEditor({ mal, ferdig }: { mal: Vilkarsmal | { name: string; body: string }; ferdig: () => void }) {
  const queryClient = useQueryClient();
  const [navn, setNavn] = useState(mal.name);
  const [tekst, setTekst] = useState(mal.body);
  const lagre = useMutation({
    mutationFn: () => lagreMal("id" in mal ? mal.id : null, { name: navn.trim(), body: tekst }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: malerQuery.queryKey });
      ferdig();
    },
  });

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        lagre.mutate();
      }}
      className="space-y-3"
    >
      <Field label="Navn på malen" value={navn} onChange={(e) => setNavn(e.target.value)} required autoFocus />
      <TextArea label="Vilkår" value={tekst} onChange={(e) => setTekst(e.target.value)} rows={14} />
      <VilkarHjelp />
      <ErrorText>{lagre.error?.message}</ErrorText>
      <div className="flex flex-wrap gap-2">
        <PrimaryButton type="submit" disabled={!navn.trim() || !tekst.trim() || lagre.isPending} className="sm:w-auto">
          Lagre mal
        </PrimaryButton>
        <SecondaryButton onClick={ferdig}>Avbryt</SecondaryButton>
      </div>
    </form>
  );
}

export function VilkarHjelp() {
  return (
    <p className="text-xs text-muted">
      Skill avsnitt med en tom linje. En kort første linje uten punktum blir overskrift, og linjer som starter med «- » blir
      punkter.
    </p>
  );
}
