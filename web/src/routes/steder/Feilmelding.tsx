// Feilmelding med QR-kode for et sted: alle kan melde fra om feil uten å logge inn, og meldingen blir en oppgave.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Ikon } from "../../ikoner";
import { api } from "../../lib/api";
import { krev } from "../../lib/drift";
import { ErrorText, SecondaryButton, TextButton } from "../../ui";
import { bekreft } from "../../lib/bekreft";

const lenkeQuery = (stedId: string) => ({
  queryKey: ["feilmelding", stedId],
  queryFn: () => krev(api.GET("/api/steder/{id}/feilmelding", { params: { path: { id: stedId } } })),
});

async function lastNedPlakat(stedId: string, stedNavn: string) {
  const { data, response } = await api.GET("/api/steder/{id}/feilmelding/plakat", {
    params: { path: { id: stedId }, query: { base: window.location.origin } },
    parseAs: "blob",
  });
  if (!response.ok || !data) throw new Error(`Kunne ikke lage plakaten (${response.status})`);
  const url = URL.createObjectURL(data as Blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `Meld feil - ${stedNavn}.pdf`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function Feilmelding({ stedId, stedNavn }: { stedId: string; stedNavn: string }) {
  const queryClient = useQueryClient();
  const lenke = useQuery(lenkeQuery(stedId));
  const [kopiert, setKopiert] = useState(false);
  const sett = (v: { token?: string | null }) => queryClient.setQueryData(lenkeQuery(stedId).queryKey, v);

  const slaPa = useMutation({ mutationFn: () => krev(api.POST("/api/steder/{id}/feilmelding", { params: { path: { id: stedId } } })), onSuccess: sett });
  const slaAv = useMutation({
    mutationFn: () => krev(api.DELETE("/api/steder/{id}/feilmelding", { params: { path: { id: stedId } } })),
    onSuccess: () => sett({ token: null }),
  });
  const plakat = useMutation({ mutationFn: () => lastNedPlakat(stedId, stedNavn) });

  const token = lenke.data?.token;
  const url = token ? `${window.location.origin}/meld/${token}` : null;
  const feil = lenke.error ?? slaPa.error ?? slaAv.error ?? plakat.error;

  return (
    <div className="space-y-2 rounded-control border border-line p-3">
      <div className="font-semibold">Feilmelding med QR-kode</div>
      <p className="text-sm text-muted">
        Heng opp en plakat på stedet. Alle kan skanne koden og melde fra om feil uten å logge inn, og meldingen blir en oppgave.
      </p>
      {url ? (
        <>
          <div className="flex flex-wrap gap-2">
            <input readOnly value={url} onFocus={(e) => e.target.select()} aria-label="Lenke for å melde feil" className="h-12 min-w-0 flex-[1_1_200px] rounded-control border border-line bg-surface px-3 text-sm text-text" />
            <SecondaryButton
              onClick={async () => {
                await navigator.clipboard.writeText(url).catch(() => {});
                setKopiert(true);
              }}
            >
              <Ikon navn="kopier" />
              {kopiert ? "Kopiert" : "Kopier"}
            </SecondaryButton>
          </div>
          <div className="flex flex-wrap">
            <TextButton onClick={() => plakat.mutate()} disabled={plakat.isPending}>
              <Ikon navn="dokument" />
              {plakat.isPending ? "Lager plakat …" : "Last ned plakat (PDF)"}
            </TextButton>
            <TextButton onClick={async () => (await bekreft({ tekst: "Slå av feilmelding?", detalj: "Koden på plakaten slutter å virke.", ja: "Slå av" })) && slaAv.mutate()} disabled={slaAv.isPending}>
              Slå av
            </TextButton>
          </div>
        </>
      ) : (
        lenke.isSuccess && (
          <SecondaryButton onClick={() => slaPa.mutate()} disabled={slaPa.isPending}>
            <Ikon navn="pluss" />
            Slå på feilmelding
          </SecondaryButton>
        )
      )}
      <ErrorText>{feil?.message}</ErrorText>
    </div>
  );
}
