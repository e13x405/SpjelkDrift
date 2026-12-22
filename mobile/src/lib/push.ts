// Push-varsler: «Ny oppgave» til feltarbeideren, feilmeldinger og kundeforespørsler til driftsleder.
// Telefonen registreres hos serveren etter innlogging og fjernes ved utlogging. Et trykk på varselet
// åpner skjermen i `data.path`, for eksempel /oppgave/<id>.
//
// Krever et EAS-prosjekt (extra.eas.projectId i app.json, gratis via `npx eas init`). Uten det, i
// simulator eller i Expo Go på Android, hopper vi stille over: appen virker som før, bare uten varsler.
import Constants from "expo-constants";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import { router } from "expo-router";
import { useEffect } from "react";
import { Platform } from "react-native";
import * as SecureStore from "expo-secure-store";
import { api } from "./session";

const PUSH_KEY = "sd.push";

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

function prosjektId(): string | undefined {
  return Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
}

let registrert = false;

/**
 * Registrerer telefonen for varsler. Feiler aldri. Telefonen spør bare om lov når `spor` er satt: rett etter innlogging
 * er det nok å svare på, så kartet og /posisjon sier fra når det passer.
 */
export async function registrerPush(spor = false): Promise<void> {
  if (registrert) return;
  try {
    const projectId = prosjektId();
    if (!Device.isDevice || !projectId) return;
    if (Platform.OS === "android") {
      await Notifications.setNotificationChannelAsync("default", {
        name: "Meldinger",
        importance: Notifications.AndroidImportance.HIGH,
      });
    }
    let { status } = await Notifications.getPermissionsAsync();
    if (status !== "granted" && spor) ({ status } = await Notifications.requestPermissionsAsync());
    if (status !== "granted") return;
    const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId });
    const { response } = await api.PUT("/api/push", {
      body: { token, platform: Platform.OS === "ios" ? "ios" : "android" },
    });
    if (!response.ok) return;
    registrert = true;
    await SecureStore.setItemAsync(PUSH_KEY, token);
  } catch (e) {
    console.warn("Push ble ikke registrert", e);
  }
}

/** Ved utlogging: slutt å sende varsler til denne telefonen. Kalles før økten slettes. */
export async function avregistrerPush(): Promise<void> {
  registrert = false;
  try {
    const token = await SecureStore.getItemAsync(PUSH_KEY);
    if (!token) return;
    await api.DELETE("/api/push/{token}", { params: { path: { token } } });
    await SecureStore.deleteItemAsync(PUSH_KEY);
  } catch {
    // Uten dekning: serveren rydder bort tokenet når Expo sier at det ikke virker lenger.
  }
}

function apne(data: unknown) {
  const path = (data as { path?: unknown } | undefined)?.path;
  if (typeof path === "string" && path.startsWith("/")) router.push(path as never);
}

/** Registrerer telefonen når brukeren er logget inn, og åpner riktig skjerm ved trykk på et varsel. */
export function usePush(signedIn: boolean) {
  const siste = Notifications.useLastNotificationResponse();

  useEffect(() => {
    if (signedIn) void registrerPush();
  }, [signedIn]);

  useEffect(() => {
    if (signedIn && siste?.actionIdentifier === Notifications.DEFAULT_ACTION_IDENTIFIER) {
      apne(siste.notification.request.content.data);
    }
  }, [signedIn, siste]);
}
