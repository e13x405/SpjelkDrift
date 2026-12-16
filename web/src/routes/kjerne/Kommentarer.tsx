// Kommentarer på en oppgave: korte beskjeder mellom driftsleder og den som utfører («nøkkelen ligger i postkassa»).
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { api } from "../../lib/api";
import { krev } from "../../lib/drift";
import { ErrorText, SecondaryButton } from "../../ui";

const tid = (iso: string) => new Date(iso).toLocaleString("nb-NO", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export function Kommentarer({ oppgaveId }: { oppgaveId: string }) {
  const qc = useQueryClient();
  const nokkel = ["oppgave", oppgaveId, "kommentarer"];
  const liste = useQuery({
    queryKey: nokkel,
    queryFn: () => krev(api.GET("/api/oppgaver/{id}/kommentarer", { params: { path: { id: oppgaveId } } })),
    refetchInterval: 60_000,
  });
  const [tekst, setTekst] = useState("");
  const send = useMutation({
    mutationFn: () => krev(api.POST("/api/oppgaver/{id}/kommentarer", { params: { path: { id: oppgaveId } }, body: { body: tekst.trim() } })),
    onSuccess: (k) => {
      qc.setQueryData(nokkel, (gamle: typeof liste.data) => [...(gamle ?? []), k]);
      setTekst("");
    },
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (tekst.trim() && !send.isPending) send.mutate();
  }

  const k = liste.data ?? [];
  return (
    <div className="space-y-2">
      <div className="text-sm text-muted">Kommentarer</div>
      {k.length > 0 && (
        <ul className="space-y-2">
          {k.map((c) => (
            <li key={c.id} className={"rounded-control px-3 py-2 text-sm " + (c.mine ? "ml-6 bg-accent-bg" : "mr-6 bg-raised")}>
              <div className="flex items-baseline justify-between gap-2 text-xs text-muted">
                <span className="font-semibold">{c.mine ? "Deg" : (c.author_name ?? "Ukjent")}</span>
                <span>{tid(c.created_at)}</span>
              </div>
              <p className="whitespace-pre-wrap break-words">{c.body}</p>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={onSubmit} className="flex items-end gap-2">
        <label className="min-w-0 flex-1">
          <span className="sr-only">Skriv en kommentar</span>
          <textarea
            value={tekst}
            onChange={(e) => setTekst(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) onSubmit(e);
            }}
            rows={1}
            maxLength={2000}
            placeholder="Skriv en kommentar"
            className="block min-h-12 w-full resize-y rounded-control border border-line bg-surface px-3 py-3 text-text outline-none focus:border-link"
          />
        </label>
        <SecondaryButton type="submit" className="h-12" disabled={!tekst.trim() || send.isPending}>
          Send
        </SecondaryButton>
      </form>
      <ErrorText>{liste.error?.message ?? send.error?.message}</ErrorText>
    </div>
  );
}
