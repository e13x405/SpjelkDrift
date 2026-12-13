// Brøyterapport for ruten (roden): PDF for en periode, og lenker som deler rapporten med f.eks. kommunen.
// Ligger inne i ruteskjemaet, så alle knapper er type="button" og Enter i feltene lagrer ikke ruten.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Ikon } from "../../ikoner";
import { api } from "../../lib/api";
import { bekreft } from "../../lib/bekreft";
import { krev } from "../../lib/drift";
import { dato } from "../../lib/kjerne";
import { ErrorText, Field, SecondaryButton, TextButton } from "../../ui";

const iDag = () => new Date().toLocaleDateString("sv-SE");
const sesongStart = () => {
  const d = new Date();
  return `${d.getMonth() >= 9 ? d.getFullYear() : d.getFullYear() - 1}-10-01`;
};

async function lastNed(id: string, navn: string, fra: string, til: string) {
  const { data, response } = await api.GET("/api/sesongdrift/ruter/{id}/rapport", { params: { path: { id }, query: { fra, til } }, parseAs: "blob" });
  if (!response.ok || !data) throw new Error(`Kunne ikke lage rapporten (${response.status})`);
  const a = document.createElement("a");
  a.href = URL.createObjectURL(data as Blob);
  a.download = `brøyterapport-${navn.replace(/[^\p{L}\p{N}]+/gu, "-").toLowerCase()}-${fra}-${til}.pdf`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

const stoppEnter = (e: React.KeyboardEvent) => {
  if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") e.preventDefault();
};

export function RodeRapport({ ruteId, ruteNavn }: { ruteId: string; ruteNavn: string }) {
  const [fra, setFra] = useState(sesongStart);
  const [til, setTil] = useState(iDag);
  const gyldig = !!fra && !!til && fra <= til;
  const pdf = useMutation({ mutationFn: () => lastNed(ruteId, ruteNavn, fra, til) });
  return (
    <div className="space-y-4" onKeyDown={stoppEnter}>
      <div className="space-y-2 rounded-control border border-line p-3">
        <div className="font-semibold">Brøyterapport</div>
        <p className="text-sm text-muted">Når hvert sted på ruten ble brøytet i perioden, som PDF.</p>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Fra" type="date" value={fra} onChange={(e) => setFra(e.target.value)} />
          <Field label="Til" type="date" value={til} onChange={(e) => setTil(e.target.value)} />
        </div>
        <ErrorText>{pdf.error?.message ?? (gyldig ? null : "Fra-datoen må være før til-datoen.")}</ErrorText>
        <SecondaryButton onClick={() => pdf.mutate()} disabled={!gyldig || pdf.isPending}>
          <Ikon navn="dokument" />
          {pdf.isPending ? "Lager rapport …" : "Last ned (PDF)"}
        </SecondaryButton>
      </div>
      <Delinger ruteId={ruteId} />
    </div>
  );
}

function Delinger({ ruteId }: { ruteId: string }) {
  const qc = useQueryClient();
  const nokkel = ["rodedelinger", ruteId];
  const delinger = useQuery({
    queryKey: nokkel,
    queryFn: () => krev(api.GET("/api/sesongdrift/ruter/{id}/delinger", { params: { path: { id: ruteId } } })),
  });
  const [apen, setApen] = useState(false);
  const [mottaker, setMottaker] = useState("");
  const [fra, setFra] = useState(sesongStart);
  const [til, setTil] = useState("");
  const [kopiert, setKopiert] = useState(false);
  const lag = useMutation({
    meta: { melding: "Lenken er laget" },
    mutationFn: () =>
      krev(api.POST("/api/sesongdrift/ruter/{id}/delinger", { params: { path: { id: ruteId } }, body: { recipient: mottaker.trim(), from_date: fra, to_date: til || null } })),
    onSuccess: () => {
      setKopiert(false);
      setApen(false);
      setMottaker("");
      void qc.invalidateQueries({ queryKey: nokkel });
    },
  });
  const stopp = useMutation({
    meta: { melding: "Lenken virker ikke lenger" },
    mutationFn: (id: string) => krev(api.DELETE("/api/sesongdrift/delinger/{id}", { params: { path: { id } } })),
    onSuccess: () => qc.invalidateQueries({ queryKey: nokkel }),
  });
  const ny = lag.data;
  const lenke = ny ? (ny.url ?? `${window.location.origin}${ny.path}`) : null;
  const liste = delinger.data ?? [];

  return (
    <div className="space-y-3 rounded-control border border-line p-3">
      <div className="font-semibold">Delt med</div>
      <p className="text-sm text-muted">Gi f.eks. kommunen en lenke til brøyterapporten. Den åpnes uten innlogging og viser alltid oppdaterte tall.</p>
      {lenke && (
        <div className="space-y-2 rounded-control bg-accent-bg p-3">
          <div className="text-sm font-semibold">Lenke til {ny!.share.recipient}. Kopier den nå, den vises bare én gang.</div>
          <div className="flex gap-2">
            <input readOnly aria-label="Delt lenke" value={lenke} onFocus={(e) => e.target.select()} className="h-12 min-w-0 flex-1 rounded-control border border-line bg-surface px-3 text-sm text-text" />
            <SecondaryButton
              onClick={async () => {
                await navigator.clipboard.writeText(lenke);
                setKopiert(true);
              }}
            >
              <Ikon navn="kopier" />
              {kopiert ? "Kopiert" : "Kopier"}
            </SecondaryButton>
          </div>
        </div>
      )}
      {liste.length > 0 && (
        <ul className="divide-y divide-line rounded-control border border-line text-sm">
          {liste.map((d) => (
            <li key={d.id} className="flex items-center gap-3 px-3 py-2">
              <div className="min-w-0 flex-1">
                <div className="truncate font-semibold">{d.recipient}</div>
                <div className="truncate text-muted">
                  Fra {dato(d.from_date)} {d.to_date ? `til ${dato(d.to_date)}` : "og løpende"} · {d.last_opened_at ? `åpnet ${dato(d.last_opened_at)}` : "ikke åpnet ennå"}
                </div>
              </div>
              <TextButton
                disabled={stopp.isPending}
                onClick={async () => {
                  if (await bekreft({ tekst: `Stoppe lenken til ${d.recipient}?`, detalj: "Lenken slutter å virke med en gang.", ja: "Stopp", farlig: true })) stopp.mutate(d.id);
                }}
              >
                Stopp
              </TextButton>
            </li>
          ))}
        </ul>
      )}
      {apen ? (
        <div className="space-y-2">
          <Field label="Mottaker" value={mottaker} onChange={(e) => setMottaker(e.target.value)} placeholder="F.eks. Trondheim kommune, bydrift" autoFocus />
          <div className="grid grid-cols-2 gap-2">
            <Field label="Fra" type="date" value={fra} onChange={(e) => setFra(e.target.value)} />
            <Field label="Til (tom = løpende)" type="date" value={til} onChange={(e) => setTil(e.target.value)} />
          </div>
          <div className="flex flex-wrap gap-2">
            <SecondaryButton onClick={() => lag.mutate()} disabled={!mottaker.trim() || !fra || (!!til && til < fra) || lag.isPending}>
              <Ikon navn="lenke" />
              Lag lenke
            </SecondaryButton>
            <TextButton onClick={() => setApen(false)}>Avbryt</TextButton>
          </div>
        </div>
      ) : (
        <SecondaryButton onClick={() => setApen(true)}>
          <Ikon navn="lenke" />
          Del med kommunen eller andre
        </SecondaryButton>
      )}
      <ErrorText>{delinger.error?.message ?? lag.error?.message ?? stopp.error?.message}</ErrorText>
    </div>
  );
}
