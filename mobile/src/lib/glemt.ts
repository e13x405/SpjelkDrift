// Påminnelse på telefonen hvis en tur står i ro lenge, så den ikke blir stående på hele dagen.
// Varselet settes fram i tid og flyttes hver gang bilen kjører. Da kommer det også om appen sover.
import * as Notifications from "expo-notifications";

const ID = "tur-glemt";
export const ETTER_MIN = 45;
/** Så ofte flyttes varselet mens bilen kjører. */
const FLYTT_HVERT_MS = 5 * 60_000;

let sistSatt = 0;

/** Kalles når turen starter og når bilen flytter seg. Feiler aldri. */
export async function utsettGlemtTur(tving = false): Promise<void> {
  if (!tving && Date.now() - sistSatt < FLYTT_HVERT_MS) return;
  sistSatt = Date.now();
  try {
    let { status } = await Notifications.getPermissionsAsync();
    // Spør bare ved start av tur, aldri fra bakgrunnen.
    if (status !== "granted" && tving) ({ status } = await Notifications.requestPermissionsAsync());
    if (status !== "granted") return;
    // Samme id erstatter det forrige varselet.
    await Notifications.scheduleNotificationAsync({
      identifier: ID,
      content: {
        title: "Er du fortsatt på tur?",
        body: `Bilen har ikke flyttet seg på ${ETTER_MIN} minutter. Avslutt turen hvis du er ferdig.`,
        data: { path: "/tur" },
      },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds: ETTER_MIN * 60 },
    });
  } catch (e) {
    console.warn("Påminnelse om glemt tur ble ikke satt", e);
  }
}

export async function avbrytGlemtTur(): Promise<void> {
  sistSatt = 0;
  await Notifications.cancelScheduledNotificationAsync(ID).catch(() => {});
}
