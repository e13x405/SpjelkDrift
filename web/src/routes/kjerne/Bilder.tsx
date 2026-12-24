// Bilder på en oppgave eller et avvik: små bilder som åpnes i et vindu over siden, og opplasting.
import { useMutation, useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Bildevindu, type Visning } from "../../Bildevindu";
import { Ikon } from "../../ikoner";
import { bildeQuery } from "../../lib/kjerne";
import { ErrorText, TextButton } from "../../ui";

export function Bilder({ ider, lastOpp }: { ider: string[]; lastOpp?: (fil: File) => Promise<unknown> }) {
  const velger = useRef<HTMLInputElement>(null);
  const opp = useMutation({ mutationFn: async (filer: File[]) => { for (const f of filer) await lastOpp!(f); } });
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm text-muted">Bilder</span>
        {lastOpp && (
          <>
            <TextButton onClick={() => velger.current?.click()} disabled={opp.isPending}>
              <Ikon navn="pluss" />
              {opp.isPending ? "Laster opp …" : "Legg til bilde"}
            </TextButton>
            <input
              ref={velger}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(e) => {
                const filer = [...(e.target.files ?? [])];
                if (filer.length) opp.mutate(filer);
                e.target.value = "";
              }}
            />
          </>
        )}
      </div>
      {ider.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {ider.map((id) => (
            <Bilde key={id} id={id} blant={ider.map((x) => ({ id: x }))} />
          ))}
        </div>
      ) : (
        <p className="text-sm text-muted">Ingen bilder.</p>
      )}
      <ErrorText>{opp.error?.message}</ErrorText>
    </div>
  );
}

/** Et lite bilde. Trykk åpner det stort, og `blant` er bildene det kan blas mellom. */
export function Bilde({ id, className = "size-24", blant }: { id: string; className?: string; blant?: Visning[] }) {
  const url = useQuery(bildeQuery(id));
  const [apen, setApen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setApen(true);
        }}
        className={"block overflow-hidden rounded-control border border-line bg-raised " + className}
        aria-label="Åpne bildet"
      >
        {url.data && <img src={url.data} alt="" className="size-full object-cover" />}
      </button>
      {apen && <Bildevindu bilder={blant ?? [{ id }]} start={id} lukk={() => setApen(false)} />}
    </>
  );
}

/** Bare bildet, til steder der trykket gjør noe annet enn å åpne det. */
export function Miniatyr({ id, className }: { id: string; className: string }) {
  const url = useQuery(bildeQuery(id));
  return <span className={"block overflow-hidden bg-raised " + className}>{url.data && <img src={url.data} alt="" className="size-full object-cover" />}</span>;
}
