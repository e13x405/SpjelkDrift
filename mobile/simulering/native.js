// Stedfortredere for de native modulene, så appens egen kode kan kjøre i Node. Hver import peker hit (se telefon.mjs).
// `telefonen` er telefonen denne kopien av appen kjører på. Alt som skal overleve en omstart, ligger der og ikke her.
import { createElement } from "react";

/* global telefonen */
const T = telefonen;

// react-native
export const Platform = { OS: "ios", Version: "26.0", select: (v) => v.ios ?? v.default };
export const AppState = {
  get currentState() {
    return T.framme ? "active" : "background";
  },
  addEventListener: (_, fn) => T.lytt("app", fn),
};
export const Alert = { alert: (tittel, tekst, valg) => T.sporsmal.push({ tittel, tekst, valg }) };
export const View = (p) => createElement("view", null, p.children);
export const useColorScheme = () => "light";

// expo-sqlite, på ekte SQLite
export const openDatabaseAsync = async () => T.database();

// expo-secure-store
export const getItemAsync = (k) => T.utfor(() => T.hemmelig.get(k) ?? null);
export const setItemAsync = (k, v) => T.utfor(() => void T.hemmelig.set(k, v));
export const deleteItemAsync = (k) => T.utfor(() => void T.hemmelig.delete(k));

// expo-crypto
export const randomUUID = () => crypto.randomUUID();

// expo-network
export const getNetworkStateAsync = () => T.utfor(() => T.nettstatus());
export const addNetworkStateListener = (fn) => T.lytt("nett", fn);

// expo-task-manager
export const defineTask = (navn, fn) => T.oppgaver.set(navn, fn);

// expo-location og expo-location/next
export const Accuracy = { BestForNavigation: 6, High: 4 };
export const LocationActivityType = { OtherNavigation: 4 };
export const LocationProfile = { OTHER_NAVIGATION: "otherNavigation" };
const ja = { granted: true, status: "granted", ios: { accuracy: "full" } };
export const hasServicesEnabledAsync = async () => true;
export const getForegroundPermissionsAsync = async () => ja;
export const getBackgroundPermissionsAsync = async () => ja;
export const requestForegroundPermissionsAsync = async () => ja;
export const requestBackgroundPermissionsAsync = async () => ja;
export const isBackgroundLocationAvailableAsync = async () => true;
export const hasStartedLocationUpdatesAsync = async () => T.gpsPaa;
export const startLocationUpdatesAsync = () => T.startGps();
export const stopLocationUpdatesAsync = async () => void (T.gpsPaa = false);
export const watchPositionAsync = async () => ({ remove() {} });
export class LocationUpdatesHandle {
  withProfile() {
    return this;
  }
  async start() {}
  async stop() {}
}

// expo-notifications (påminnelsen om glemt tur)
export const SchedulableTriggerInputTypes = { TIME_INTERVAL: "timeInterval" };
export const requestPermissionsAsync = async () => ({ status: "granted" });
export const getPermissionsAsync = async () => ({ status: "granted" });
export const scheduleNotificationAsync = async (v) => T.settVarsel(v.identifier, v.trigger.seconds);
export const cancelScheduledNotificationAsync = async (id) => T.settVarsel(id, null);

// expo-constants, expo-router
export const ExecutionEnvironment = { StoreClient: "storeClient", Standalone: "standalone" };
export default { executionEnvironment: "standalone" };
export const router = { push() {} };

// expo-file-system
export const Paths = { document: "file:///dokumenter" };
const sti = (a) => a.map((d) => (typeof d === "string" ? d : d.uri)).join("/");
export class Directory {
  exists = true;
  constructor(...a) {
    this.uri = sti(a);
  }
  create() {}
}
export class File {
  constructor(...a) {
    this.uri = sti(a);
  }
  get exists() {
    return T.filer.has(this.uri);
  }
  get extension() {
    return /\.\w+$/.exec(this.uri)?.[0] ?? "";
  }
  get innhold() {
    return T.filer.get(this.uri);
  }
  copy(til) {
    return T.utfor(() => void T.filer.set(til.uri, T.filer.get(this.uri)));
  }
  delete() {
    T.filer.delete(this.uri);
  }
}
