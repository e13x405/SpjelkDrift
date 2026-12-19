import type { Module, Schemas } from "@spjelkdrift/api";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import { orgQuery } from "../lib/queries";
import { appRoute } from "../router";
import { ErrorText, Switch } from "../ui";

type Org = Schemas["OrgResponse"];

export function ModuleSettings() {
  const { orgId } = appRoute.useRouteContext();
  const queryClient = useQueryClient();
  const org = useQuery({ ...orgQuery(orgId ?? ""), enabled: !!orgId });
  const nokkel = ["org", orgId];

  // Bryteren flytter seg med en gang. Hvis serveren sier nei, går den tilbake og feilen vises.
  const toggle = useMutation({
    mutationFn: async ({ module, enabled }: { module: Module; enabled: boolean }) => {
      const { error } = await api.PUT("/api/org/modules/{module}", {
        params: { path: { module }, header: { "x-org-id": orgId! } },
        body: { enabled },
      });
      if (error) throw new Error(error.message);
    },
    onMutate: async ({ module, enabled }) => {
      await queryClient.cancelQueries({ queryKey: nokkel });
      const for_ = queryClient.getQueryData<Org>(nokkel);
      if (for_) {
        queryClient.setQueryData<Org>(nokkel, {
          ...for_,
          modules: for_.modules.map((m) => (m.module === module ? { ...m, enabled } : m)),
        });
      }
      return { for_ };
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.for_) queryClient.setQueryData(nokkel, ctx.for_);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: nokkel }),
  });

  return (
    <div className="space-y-4">
      <ErrorText>{toggle.error?.message}</ErrorText>
      <section className="rounded-card bg-surface p-6">
        <h2 className="text-lg font-semibold">Funksjoner</h2>
        <p className="mt-1 mb-2 text-sm text-muted">Kjernen er alltid på. Slå på det bedriften trenger, resten blir skjult for alle.</p>
        <ul className="divide-y divide-line">
          {org.data?.modules.map((m) => (
            <li key={m.module}>
              <label className="flex min-h-16 cursor-pointer items-center justify-between gap-4 py-2">
                <span className="min-w-0">
                  <span className="block font-medium">{m.name}</span>
                  {hjelp[m.module] && <span className="block text-sm text-muted">{hjelp[m.module]}</span>}
                </span>
                <Switch label={m.name} checked={m.enabled} onChange={(enabled) => toggle.mutate({ module: m.module, enabled })} />
              </label>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

/** Hva en funksjon gir, i én linje. */
const hjelp: Record<string, string> = {
  timer: "Timer, fravær og lønn",
  vedlikehold: "Vedlikeholdsplan for bygg og utstyr",
  sesongdrift: "Brøyting, strøing, ruter, kunder og avtaler",
  brannvern: "Kontroll av slukkere, slanger, nødlys og røykvarslere",
  hms: "Hendelser og nestenulykker",
  feilmelding: "Kunder og andre melder feil via QR-kode",
  rapport: "Nøkkeltall og rapporter",
  integrasjoner: "Regnskap og andre systemer",
};
