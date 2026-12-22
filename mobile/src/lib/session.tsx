import { createApi } from "@spjelkdrift/api";
import * as SecureStore from "expo-secure-store";
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AppState } from "react-native";
import { biometriPa } from "./biometri";
import { skrivMellomlager } from "./lager";
import { glemMeg } from "./megLager";

const TOKEN_KEY = "sd.token";
const ORG_KEY = "sd.org";
const EPOST_KEY = "sd.epost";
/** Så lenge kan appen ligge i bakgrunnen før den låses igjen (når lås med Face ID er på). */
const LAS_ETTER_MS = 10 * 60 * 1000;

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
  /** Appen er låst med Face ID / Touch ID og venter på at brukeren låser opp. */
  laast: boolean;
  lasOpp: () => void;
  /** E-posten fra forrige innlogging, så den står ferdig utfylt. */
  sisteEpost: string;
  /** Kontoen har midlertidig passord fra driftsleder og må få et eget før noe annet. */
  maaByttePassord: boolean;
  /** Passordet brukeren nettopp logget inn med, så de slipper å skrive det igjen. Bare i minnet. */
  midlertidigPassord: string | null;
  passordByttet: () => void;
  /** Gir null ved suksess, «KODE» når kontoen krever kode fra autentiseringsappen, ellers en feilmelding. */
  signIn: (email: string, password: string, totp?: string) => Promise<string | null>;
  signOut: () => Promise<void>;
  setOrg: (id: string) => Promise<void>;
};

const SessionContext = createContext<Session | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  const [org, setOrgState] = useState<string | null>(null);
  const [laast, setLaast] = useState(false);
  const [sisteEpost, setSisteEpost] = useState("");
  const [maaBytte, setMaaBytte] = useState(false);
  const [midlertidig, setMidlertidig] = useState<string | null>(null);
  const iBakgrunnen = useRef<number | null>(null);

  useEffect(() => {
    (async () => {
      [token, orgId] = await Promise.all([SecureStore.getItemAsync(TOKEN_KEY), SecureStore.getItemAsync(ORG_KEY)]);
      const [las, epost] = await Promise.all([token ? biometriPa() : false, SecureStore.getItemAsync(EPOST_KEY)]);
      setSignedIn(!!token);
      setOrgState(orgId);
      setLaast(las);
      setSisteEpost(epost ?? "");
      setReady(true);
      // Lukket appen før det midlertidige passordet ble byttet? Da spør vi igjen. Uten dekning går vi videre.
      if (token) {
        const meg = await api.GET("/api/me").then((r) => r.data).catch(() => undefined);
        if (meg?.must_change_password) setMaaBytte(true);
      }
    })().catch(() => setReady(true));
  }, []);

  // Låses igjen når appen har ligget lenge i bakgrunnen, som en bankapp.
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "background") iBakgrunnen.current = Date.now();
      if (state !== "active" || iBakgrunnen.current === null) return;
      const borte = Date.now() - iBakgrunnen.current;
      iBakgrunnen.current = null;
      if (token && borte > LAS_ETTER_MS) void biometriPa().then((pa) => pa && setLaast(true));
    });
    return () => sub.remove();
  }, []);

  const value = useMemo<Session>(
    () => ({
      ready,
      signedIn,
      orgId: org,
      laast,
      lasOpp: () => setLaast(false),
      sisteEpost,
      maaByttePassord: maaBytte,
      midlertidigPassord: midlertidig,
      passordByttet: () => {
        setMaaBytte(false);
        setMidlertidig(null);
      },
      async signIn(email, password, totp) {
        const { data, error } = await api.POST("/api/auth/login", {
          body: { email, password, client: "mobil", totp: totp || null },
        });
        if (!data && error?.code === "totp_required") return "KODE";
        if (!data) return error?.message ?? "Kunne ikke logge inn. Prøv igjen.";
        token = data.token;
        // Bedriften hentes før første skjerm vises, så alt den trenger kan hentes samtidig i stedet for etter
        // hverandre. Det sparer en rundtur, og det merkes på mobilnett.
        const meg = await api.GET("/api/me").then((r) => r.data).catch(() => undefined);
        const forste = meg?.organizations[0]?.organization_id;
        if (meg) void skrivMellomlager("meg", meg).catch(() => {});
        if (forste && !orgId) {
          orgId = forste;
          setOrgState(forste);
        }
        await Promise.all([
          SecureStore.setItemAsync(TOKEN_KEY, data.token),
          SecureStore.setItemAsync(EPOST_KEY, email),
          orgId ? SecureStore.setItemAsync(ORG_KEY, orgId) : null,
        ]);
        setSisteEpost(email);
        setMaaBytte(!!meg?.must_change_password);
        setMidlertidig(meg?.must_change_password ? password : null);
        setLaast(false);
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
        glemMeg();
        setLaast(false);
        setMaaBytte(false);
        setMidlertidig(null);
      },
      async setOrg(id) {
        orgId = id;
        await SecureStore.setItemAsync(ORG_KEY, id);
        setOrgState(id);
      },
    }),
    [ready, signedIn, org, laast, sisteEpost, maaBytte, midlertidig],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession() {
  const s = useContext(SessionContext);
  if (!s) throw new Error("useSession må brukes inni SessionProvider");
  return s;
}
