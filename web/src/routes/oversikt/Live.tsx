// Brøyting › Live: kartet og turene som er i gang.
import { useQuery } from "@tanstack/react-query";
import { orgQuery } from "../../lib/queries";
import { appRoute } from "../../router";
import { Oversikt } from "./Oversikt";

export function Live() {
  const { orgId } = appRoute.useRouteContext();
  const org = useQuery({ ...orgQuery(orgId ?? ""), enabled: !!orgId });
  const leder = org.data?.role === "administrator" || org.data?.role === "driftsleder";
  return <Oversikt leder={leder} />;
}
