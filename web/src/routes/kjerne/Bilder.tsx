// Bilder på en oppgave eller et avvik: små bilder som åpnes i full størrelse, og opplasting.
import { useMutation, useQuery } from "@tanstack/react-query";
import { useRef } from "react";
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
            <Bilde key={id} id={id} />
          ))}
        </div>
      ) : (
        <p className="text-sm text-muted">Ingen bilder.</p>
      )}
      <ErrorText>{opp.error?.message}</ErrorText>
    </div>
  );
}

function Bilde({ id }: { id: string }) {
  const url = useQuery(bildeQuery(id));
  return (
    <a
      href={url.data}
      target="_blank"
      rel="noopener"
      className="block size-24 overflow-hidden rounded-control border border-line bg-raised"
      aria-label="Åpne bildet"
    >
      {url.data && <img src={url.data} alt="" className="size-full object-cover" />}
    </a>
  );
}
