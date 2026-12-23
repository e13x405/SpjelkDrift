// Passnøkler i nettleseren: Face ID, Touch ID, Windows Hello eller sikkerhetsnøkkel. Serveren lager og sjekker alt;
// her oversettes det bare mellom JSON og det nettleseren vil ha.
import { queryOptions } from "@tanstack/react-query";
import { api } from "./api";
import { krev } from "./drift";

type Json = Record<string, unknown>;

export const metoderQuery = queryOptions({
  queryKey: ["innloggingsmetoder"],
  queryFn: () => krev(api.GET("/api/auth/metoder")),
  staleTime: Infinity,
  retry: false,
});

export const passnoklerQuery = queryOptions({
  queryKey: ["passnokler"],
  queryFn: () => krev(api.GET("/api/me/passnokler")),
});

/** Kan passnøkler brukes i denne nettleseren, på adressen vi er på nå? `url` er adressen serveren har satt opp. */
export function kanBrukes(url: string | null | undefined): boolean {
  return !!url && url === window.location.origin && window.isSecureContext && !!window.PublicKeyCredential;
}

/** Hva enheten kaller det, og hva den heter i listen. */
export function enhet(): { navn: string; metode: string } {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return { navn: "iPhone", metode: "Face ID eller Touch ID" };
  // iPad sier at den er en Mac, men har berøringsskjerm.
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return { navn: "iPad", metode: "Face ID eller Touch ID" };
  if (/Macintosh/.test(ua)) return { navn: "Mac", metode: "Touch ID" };
  if (/Windows/.test(ua)) return { navn: "Windows-PC", metode: "Windows Hello" };
  if (/Android/.test(ua)) return { navn: "Android", metode: "fingeravtrykk eller ansikt" };
  return { navn: "Datamaskin", metode: "fingeravtrykk, ansikt eller PIN" };
}

function tilBytes(b64url: string): Uint8Array<ArrayBuffer> {
  const s = atob(b64url.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

function fraBytes(buf: ArrayBuffer): string {
  let s = "";
  for (const b of new Uint8Array(buf)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const medId = (liste: unknown) => ((liste as { id: string }[] | undefined) ?? []).map((c) => ({ ...c, id: tilBytes(c.id) }));

function svarJson(c: PublicKeyCredential, response: Json) {
  return { id: c.id, rawId: fraBytes(c.rawId), type: c.type, extensions: {}, response } as unknown as Record<string, never>;
}

/** Personen lukket ruten, eller et nytt forsøk tok over. Ikke en feil å vise. */
export function avbrutt(e: unknown): boolean {
  return e instanceof DOMException && (e.name === "NotAllowedError" || e.name === "AbortError");
}

/**
 * Logg inn. Med `autofyll` venter nettleseren stille og foreslår passnøkkelen i e-postfeltet; ellers spør den med en gang.
 * Gir `null` når personen avbryter.
 */
export async function loggInnMedPassnokkel(signal: AbortSignal, autofyll = false): Promise<true | null> {
  const { id, options } = await krev(api.POST("/api/auth/passnokkel/start"));
  const valg = options as Json;
  let c: PublicKeyCredential | null;
  try {
    c = (await navigator.credentials.get({
      publicKey: { ...valg, challenge: tilBytes(valg.challenge as string), allowCredentials: medId(valg.allowCredentials) } as unknown as PublicKeyCredentialRequestOptions,
      signal,
      ...(autofyll ? { mediation: "conditional" as const } : {}),
    })) as PublicKeyCredential | null;
  } catch (e) {
    // Autofyll er bare et forslag. Går det ikke, skal ingen merke det.
    if (autofyll || avbrutt(e)) return null;
    throw new Error("Passnøkkelen kan ikke brukes i denne nettleseren. Logg inn med passord.");
  }
  if (!c) return null;
  const r = c.response as AuthenticatorAssertionResponse;
  await krev(
    api.POST("/api/auth/passnokkel", {
      body: {
        id,
        client: "web",
        credential: svarJson(c, {
          authenticatorData: fraBytes(r.authenticatorData),
          clientDataJSON: fraBytes(r.clientDataJSON),
          signature: fraBytes(r.signature),
          userHandle: r.userHandle ? fraBytes(r.userHandle) : null,
        }),
      },
    }),
  );
  return true;
}

/** Serveren vil ha passordet først, fordi det er en stund siden innloggingen. */
export class TrengerPassord extends Error {}

/** Lag en passnøkkel på denne enheten. Gir `false` når personen avbryter. */
export async function leggTilPassnokkel(password?: string): Promise<boolean> {
  const start = await api.POST("/api/me/passnokler/start", { body: { password } });
  if (start.error?.code === "password_required") throw new TrengerPassord();
  const { id, options } = await krev(Promise.resolve(start));
  const valg = options as Json;
  const user = valg.user as Json;
  let c: PublicKeyCredential | null;
  try {
    c = (await navigator.credentials.create({
      publicKey: {
        ...valg,
        challenge: tilBytes(valg.challenge as string),
        user: { ...user, id: tilBytes(user.id as string) },
        excludeCredentials: medId(valg.excludeCredentials),
      } as unknown as PublicKeyCredentialCreationOptions,
    })) as PublicKeyCredential | null;
  } catch (e) {
    if (avbrutt(e)) return false;
    if (e instanceof DOMException && e.name === "InvalidStateError") throw new Error("Denne enheten har allerede en passnøkkel for kontoen.");
    throw new Error("Nettleseren fikk ikke laget en passnøkkel.");
  }
  if (!c) return false;
  const r = c.response as AuthenticatorAttestationResponse;
  await krev(
    api.POST("/api/me/passnokler", {
      body: {
        id,
        name: enhet().navn,
        credential: svarJson(c, { attestationObject: fraBytes(r.attestationObject), clientDataJSON: fraBytes(r.clientDataJSON) }),
      },
    }),
  );
  return true;
}

const NEI_KEY = "sd.passnokkel-nei";

/** Skal vi tilby passnøkkel rett etter innlogging? Bare når enheten har det innebygd, kontoen ikke har noen, og svaret ikke var nei sist. */
export async function skalTilbys(url: string | null | undefined): Promise<boolean> {
  try {
    if (!kanBrukes(url) || localStorage.getItem(NEI_KEY)) return false;
    if (!(await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable())) return false;
    return (await krev(api.GET("/api/me/passnokler"))).length === 0;
  } catch {
    return false;
  }
}

export const ikkeTilbyIgjen = () => localStorage.setItem(NEI_KEY, "1");
