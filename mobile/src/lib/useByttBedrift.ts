// Bytt bedrift. Køen sendes med bedriften som er valgt når den sendes, så den må være tom først.
import { Alert } from "react-native";
import { antallVentende, skrivMellomlager, tomAlt } from "./lager";
import { useSession } from "./session";
import { useMeg } from "./useMeg";

/** Null når brukeren bare er med i én bedrift. */
export function useByttBedrift(): (() => void) | null {
  const { orgId, setOrg } = useSession();
  const { me } = useMeg();
  if (!me || me.organizations.length < 2) return null;
  return () =>
    Alert.alert("Bytt bedrift", undefined, [
      ...me.organizations
        .filter((o) => o.organization_id !== orgId)
        .map((o) => ({
          text: o.organization_name,
          onPress: async () => {
            if ((await antallVentende()) > 0) {
              Alert.alert("Vent litt", "Noe er ikke sendt ennå. Bytt bedrift når telefonen har sendt alt.");
              return;
            }
            await tomAlt();
            await skrivMellomlager("meg", me);
            await setOrg(o.organization_id);
          },
        })),
      { text: "Avbryt", style: "cancel" as const },
    ]);
}
