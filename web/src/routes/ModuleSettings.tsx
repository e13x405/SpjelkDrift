import type { Module } from "@spjelkdrift/api";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import { orgQuery } from "../lib/queries";
import { appRoute } from "../router";
import { Card, ErrorText } from "../ui";

export function ModuleSettings() {
  const { orgId } = appRoute.useRouteContext();
  const queryClient = useQueryClient();
  const org = useQuery({ ...orgQuery(orgId ?? ""), enabled: !!orgId });

  const toggle = useMutation({
    mutationFn: async ({ module, enabled }: { module: Module; enabled: boolean }) => {
      const { error } = await api.PUT("/api/org/modules/{module}", {
        params: { path: { module }, header: { "x-org-id": orgId! } },
        body: { enabled },
      });
      if (error) throw new Error(error.message);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["org", orgId] }),
  });

  return (
    <div className="max-w-2xl space-y-4">
      <h1 className="text-2xl font-semibold">Moduler</h1>
      <p className="text-muted">Kjernen er alltid på. Slå på det organisasjonen trenger, resten blir skjult.</p>
      <ErrorText>{toggle.error?.message}</ErrorText>
      <Card>
        <ul className="divide-y divide-line">
          {org.data?.modules.map((m) => (
            <li key={m.module} className="flex min-h-12 items-center justify-between py-2">
              <span>{m.name}</span>
              <input
                type="checkbox"
                className="size-6 accent-[var(--sd-link)]"
                checked={m.enabled}
                disabled={toggle.isPending}
                onChange={(e) => toggle.mutate({ module: m.module, enabled: e.target.checked })}
                aria-label={m.name}
              />
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
