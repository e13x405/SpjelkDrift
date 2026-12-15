// Kontoer laget med midlertidig passord (Brukere > «Lag brukernavn») må velge sitt eget passord før
// de kommer videre. Vises i stedet for appen til passordet er byttet.
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { api } from "../lib/api";
import { krev } from "../lib/drift";
import { ErrorText, Field, PrimaryButton } from "../ui";

const MIN = 8;

export function ForsteGangPassord({ navn }: { navn: string }) {
  const qc = useQueryClient();
  const router = useRouter();
  const [naa, setNaa] = useState("");
  const [nytt, setNytt] = useState("");
  const [igjen, setIgjen] = useState("");
  const bytt = useMutation({
    mutationFn: () => krev(api.PUT("/api/me/passord", { body: { current: naa, new: nytt } })),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["me"] });
      await router.invalidate();
    },
  });
  const forKort = nytt.length > 0 && nytt.length < MIN;
  const ulike = igjen.length > 0 && igjen !== nytt;
  const kan = !!naa && nytt.length >= MIN && nytt === igjen && !bytt.isPending;

  function send(e: FormEvent) {
    e.preventDefault();
    if (kan) bytt.mutate();
  }

  return (
    <main className="mx-auto flex min-h-full max-w-sm flex-col gap-5 px-4 py-8 sm:py-12">
      <img src="/ordmerke-lys.svg" alt="SpjelkDrift" className="h-9 self-start dark:hidden" />
      <img src="/ordmerke-mork.svg" alt="SpjelkDrift" className="hidden h-9 self-start dark:block" />
      <form onSubmit={send} className="space-y-4">
        <header className="space-y-1">
          <h1 className="text-2xl font-extrabold break-words">Hei, {navn.split(" ")[0]}</h1>
          <p className="text-muted">Du logget inn med et midlertidig passord. Velg ditt eget før du går videre.</p>
        </header>
        <Field label="Det midlertidige passordet" type="password" autoComplete="current-password" value={naa} onChange={(e) => setNaa(e.target.value)} required autoFocus />
        <Field label={`Nytt passord (minst ${MIN} tegn)`} type="password" autoComplete="new-password" value={nytt} onChange={(e) => setNytt(e.target.value)} required />
        <Field label="Nytt passord en gang til" type="password" autoComplete="new-password" value={igjen} onChange={(e) => setIgjen(e.target.value)} required />
        <ErrorText>{bytt.error?.message ?? (forKort ? `Passordet må ha minst ${MIN} tegn.` : ulike ? "Passordene er ikke like." : null)}</ErrorText>
        <PrimaryButton type="submit" disabled={!kan}>
          {bytt.isPending ? "Lagrer …" : "Lagre passordet"}
        </PrimaryButton>
      </form>
    </main>
  );
}
