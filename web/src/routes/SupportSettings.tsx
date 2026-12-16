import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../lib/api";
import { appRoute } from "../router";
import { Card, ErrorText, PrimaryButton } from "../ui";

const VARIGHET = [
  { timer: 4, tekst: "4 timer" },
  { timer: 24, tekst: "24 timer" },
  { timer: 72, tekst: "3 dager" },
];

const HANDLING: Record<string, string> = {
  "support.gi": "Ga support-tilgang",
  "support.trekk": "Trakk support-tilgangen",
  "support.les": "Så på",
  "support.endre": "Endret",
};

const tid = (iso: string) =>
  new Date(iso).toLocaleString("nb-NO", { dateStyle: "medium", timeStyle: "short" });

export function SupportSettings() {
  const { orgId } = appRoute.useRouteContext();
  const queryClient = useQueryClient();
  const [timer, setTimer] = useState(24);
  const [tillatEndring, setTillatEndring] = useState(false);
  const [person, setPerson] = useState<string | null>(null);

  const key = ["support", orgId];
  const status = useQuery({
    queryKey: key,
    enabled: !!orgId,
    queryFn: async () => {
      const { data, error } = await api.GET("/api/org/support", { params: { header: { "x-org-id": orgId! } } });
      if (!data) throw new Error(error?.message ?? "Kunne ikke hente support-tilgangen");
      return data;
    },
  });

  const gi = useMutation({
    mutationFn: async () => {
      const { data, error } = await api.POST("/api/org/support", {
        params: { header: { "x-org-id": orgId! } },
        body: { timer, tillat_endring: tillatEndring, support_person: valgt },
      });
      if (!data) throw new Error(error?.message ?? "Kunne ikke gi tilgang");
      return data;
    },
    onSuccess: (data) => queryClient.setQueryData(key, data),
  });

  const trekk = useMutation({
    mutationFn: async () => {
      const { error } = await api.DELETE("/api/org/support", { params: { header: { "x-org-id": orgId! } } });
      if (error) throw new Error(error.message);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: key }),
  });

  const aktiv = status.data?.aktiv;
  const personer = status.data?.personer ?? [];
  // Er det bare én i supporten, er den valgt fra start.
  const valgt = person ?? (personer.length === 1 ? personer[0].id : null);

  return (
    <div className="max-w-2xl space-y-4">
      <h1 className="text-2xl font-semibold">Support-tilgang</h1>
      <p className="text-muted">
        Trenger dere hjelp, kan SpjelkDrift-supporten se det dere ser, i en begrenset tid. Alt supporten gjør, står i
        loggen under. Dere kan trekke tilgangen når som helst.
      </p>
      <ErrorText>{status.error?.message ?? gi.error?.message ?? trekk.error?.message}</ErrorText>

      <Card>
        {aktiv ? (
          <div className="space-y-4">
            <p>
              {aktiv.gitt_til ? <strong>{aktiv.gitt_til}</strong> : "Supporten"} har tilgang til <strong>{tid(aktiv.utloper)}</strong>,{" "}
              {aktiv.tillat_endring ? "og kan endre" : "bare for å lese"}.
            </p>
            <PrimaryButton onClick={() => trekk.mutate()} disabled={trekk.isPending}>
              Trekk tilgangen nå
            </PrimaryButton>
          </div>
        ) : (
          <div className="space-y-4">
            {personer.length > 0 && (
              <fieldset>
                <legend className="mb-2 text-sm text-muted">Hvem i supporten</legend>
                <div className="flex flex-wrap gap-2">
                  {personer.map((p) => (
                    <label
                      key={p.id}
                      className={
                        "flex min-h-12 cursor-pointer items-center rounded-control border px-4 " +
                        (valgt === p.id ? "border-link bg-accent-bg font-medium text-link" : "border-line")
                      }
                    >
                      <input type="radio" name="person" className="sr-only" checked={valgt === p.id} onChange={() => setPerson(p.id)} />
                      {p.navn}
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
            <fieldset>
              <legend className="mb-2 text-sm text-muted">Hvor lenge</legend>
              <div className="flex flex-wrap gap-2">
                {VARIGHET.map((v) => (
                  <label
                    key={v.timer}
                    className={
                      "flex min-h-12 cursor-pointer items-center rounded-control border px-4 " +
                      (timer === v.timer ? "border-link bg-accent-bg font-medium text-link" : "border-line")
                    }
                  >
                    <input
                      type="radio"
                      name="timer"
                      className="sr-only"
                      checked={timer === v.timer}
                      onChange={() => setTimer(v.timer)}
                    />
                    {v.tekst}
                  </label>
                ))}
              </div>
            </fieldset>
            <label className="flex min-h-12 items-center gap-3">
              <input
                type="checkbox"
                className="size-6 accent-[var(--sd-link)]"
                checked={tillatEndring}
                onChange={(e) => setTillatEndring(e.target.checked)}
              />
              <span>
                La supporten også endre <span className="text-muted">(ellers bare lese)</span>
              </span>
            </label>
            <PrimaryButton onClick={() => gi.mutate()} disabled={gi.isPending || (personer.length > 0 && !valgt)}>
              Gi support-tilgang
            </PrimaryButton>
          </div>
        )}
      </Card>

      <h2 className="pt-2 text-lg font-semibold">Logg</h2>
      <Card>
        {status.data?.hendelser.length ? (
          <ul className="divide-y divide-line text-sm">
            {status.data.hendelser.map((h, i) => (
              <li key={i} className="flex flex-wrap gap-x-3 py-2">
                <span className="tall text-muted">{tid(h.tidspunkt)}</span>
                <span className="font-medium">{h.hvem ?? "Ukjent"}</span>
                <span>{HANDLING[h.handling] ?? h.handling}</span>
                {h.handling.startsWith("support.") && h.handling !== "support.gi" && h.handling !== "support.trekk" && (
                  <span className="text-muted">{h.hva}</span>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted">Supporten har ikke vært inne.</p>
        )}
      </Card>
    </div>
  );
}
