import { createApi } from "@spjelkdrift/api";
import * as SecureStore from "expo-secure-store";
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

const TOKEN_KEY = "sd.token";
const ORG_KEY = "sd.org";

// Lokalt: kjør serveren og sett EXPO_PUBLIC_API_URL til maskinens adresse, f.eks. http://192.168.1.10:8080
export const baseUrl = process.env.EXPO_PUBLIC_API_URL ?? "http://localhost:8080";

let token: string | null = null;
let orgId: string | null = null;

export const api = createApi({ baseUrl, getToken: () => token, getOrgId: () => orgId });

/**
 * Token og organisasjon for kall som går utenom React, f.eks. GPS-køen når appen er i bakgrunnen.
 * Leser fra sikker lagring hvis appen ble startet uten skjerm (iOS vekker appen for posisjon).
 */
export async function hentLegitimasjon(): Promise<{ token: string; orgId: string } | null> {
  if (!token) token = await SecureStore.getItemAsync(TOKEN_KEY);
  if (!orgId) orgId = await SecureStore.getItemAsync(ORG_KEY);
  return token && orgId ? { token, orgId } : null;
}

type Session = {
  ready: boolean;
  signedIn: boolean;
  orgId: string | null;
  signIn: (email: string, password: string) => Promise<string | null>;
  signOut: () => Promise<void>;
  setOrg: (id: string) => Promise<void>;
};

const SessionContext = createContext<Session | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  const [org, setOrgState] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      token = await SecureStore.getItemAsync(TOKEN_KEY);
      orgId = await SecureStore.getItemAsync(ORG_KEY);
      setSignedIn(!!token);
      setOrgState(orgId);
      setReady(true);
    })();
  }, []);

  const value = useMemo<Session>(
    () => ({
      ready,
      signedIn,
      orgId: org,
      async signIn(email, password) {
        const { data, error } = await api.POST("/api/auth/login", {
          body: { email, password, client: "mobil" },
        });
        if (!data) return error?.message ?? "Kunne ikke logge inn";
        token = data.token;
        await SecureStore.setItemAsync(TOKEN_KEY, data.token);
        setSignedIn(true);
        return null;
      },
      async signOut() {
        // Lastes her for å unngå en ring mellom modulene (push bruker api herfra).
        const { avregistrerPush } = await import("./push");
        await avregistrerPush();
        await api.POST("/api/auth/logout").catch(() => {});
        token = null;
        orgId = null;
        await SecureStore.deleteItemAsync(TOKEN_KEY);
        await SecureStore.deleteItemAsync(ORG_KEY);
        setSignedIn(false);
        setOrgState(null);
      },
      async setOrg(id) {
        orgId = id;
        await SecureStore.setItemAsync(ORG_KEY, id);
        setOrgState(id);
      },
    }),
    [ready, signedIn, org],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession() {
  const s = useContext(SessionContext);
  if (!s) throw new Error("useSession må brukes inni SessionProvider");
  return s;
}
