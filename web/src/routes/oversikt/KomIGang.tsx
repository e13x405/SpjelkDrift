// «Kom i gang» for en ny bedrift: de første stegene, krysset av etter hvert som de er gjort. Kan skjules.
// Stegene og om de er gjort, kommer fra serveren, så web og mobil viser det samme. Første steg («Opprett
// bedriften») er alltid gjort, så lista aldri står på null, og neste steg er markert så det er lett å fortsette.
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { Ikon } from "../../ikoner";
import { api } from "../../lib/api";
import { krev } from "../../lib/drift";
import { Progress, TextButton } from "../../ui";

const skjultNokkel = (orgId: string) => `sd.komigang.skjult.${orgId}`;
const useStatus = (orgId: string, skjult: boolean) =>
  useQuery({ queryKey: ["kom-i-gang", orgId], queryFn: () => krev(api.GET("/api/org/kom-i-gang")), enabled: !skjult, retry: false });

/** Hvor langt bedriften er kommet, eller null når alt er gjort eller lista er skjult. */
export function useKomIGang(orgId: string) {
  const skjult = localStorage.getItem(skjultNokkel(orgId)) === "1";
  const { data } = useStatus(orgId, skjult);
  return !skjult && data && data.done < data.total ? data : null;
}

export function KomIGang({ orgId, utenTittel = false }: { orgId: string; moduler?: string[]; utenTittel?: boolean }) {
  const nokkel = skjultNokkel(orgId);
  const [alle, setAlle] = useState(false);
  const [skjult, setSkjult] = useState(() => localStorage.getItem(nokkel) === "1");
  const status = useStatus(orgId, skjult);
  if (skjult || !status.data) return null;
  const steg = status.data.steps;
  const gjort = status.data.done;
  if (gjort >= status.data.total) return null;
  const igjen = status.data.total - gjort;
  const nesteSteg = steg.find((s) => !s.done);
  const neste = nesteSteg?.key;

  const skjul = () => {
    localStorage.setItem(nokkel, "1");
    setSkjult(true);
  };

  return (
    <section className="rounded-card bg-surface p-4">
      <div className="mb-2 flex flex-wrap items-center gap-3">
        {!utenTittel && <h2 className="font-semibold">Kom i gang</h2>}
        <Progress verdi={gjort / status.data.total} />
        <span className="text-sm text-muted">
          {gjort} av {status.data.total} gjort · {igjen === 1 ? "bare ett steg igjen" : `${igjen} steg igjen`}
        </span>
        <TextButton className="ml-auto" onClick={skjul}>
          Skjul
        </TextButton>
      </div>
      {nesteSteg && (
        <div className="mb-1 flex flex-wrap items-center gap-4 rounded-control bg-raised p-4">
          <div className="min-w-0 flex-[1_1_240px]">
            <div className="text-sm text-muted">Neste steg</div>
            <div className="font-semibold">{nesteSteg.title}</div>
            <div className="text-sm text-muted">{nesteSteg.hint}</div>
          </div>
          <Link to={nesteSteg.path as never} className="inline-flex h-12 items-center gap-2 rounded-control border border-line bg-bg px-5 font-semibold hover:bg-raised">
            Gjør det nå
            <Ikon navn="neste" />
          </Link>
        </div>
      )}
      <button onClick={() => setAlle((v) => !v)} aria-expanded={alle} className="flex min-h-12 items-center gap-1 px-1 text-sm text-muted hover:text-text">
        {alle ? "Skjul stegene" : `Se alle ${status.data.total} stegene`}
        <Ikon navn={alle ? "opp" : "ned"} />
      </button>
      {alle && <ol className="grid gap-1 sm:grid-cols-2">
        {steg.map((s) => (
          <li key={s.key}>
            <Link
              to={s.path as never}
              aria-current={s.key === neste ? "step" : undefined}
              className={"flex min-h-12 items-start gap-3 rounded-control px-2 py-2 hover:bg-raised " + (s.key === neste ? "bg-raised" : "")}
            >
              <span className={"mt-0.5 grid size-6 shrink-0 place-items-center rounded-full border " + (s.done ? "border-ok bg-ok-bg text-ok" : "border-line text-muted")}>
                {s.done ? <Ikon navn="lagre" className="size-4" /> : null}
              </span>
              <span>
                <span className={"block font-semibold " + (s.done ? "text-muted line-through" : "")}>
                  {s.title}
                  {s.key === neste && <span className="ml-2 text-sm font-normal text-muted">Neste</span>}
                </span>
                {!s.done && <span className="block text-sm text-muted">{s.hint}</span>}
              </span>
            </Link>
          </li>
        ))}
      </ol>}
    </section>
  );
}
