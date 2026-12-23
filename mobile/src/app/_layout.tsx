// GPS-oppgaven må registreres før noe annet, så iOS finner den når appen vekkes i bakgrunnen.
import "../lib/gps";
import { Stack } from "expo-router";
import { View } from "react-native";
import { ForsteGangPassord } from "../components/ForsteGangPassord";
import { MeldingsLinje } from "../components/MeldingsLinje";
import { Laas } from "../components/Laas";
import { StatusBar } from "expo-status-bar";
import { usePush } from "../lib/push";
import { SessionProvider, useSession } from "../lib/session";
import { useTheme } from "../lib/theme";
import { TurProvider } from "../lib/tur";

// Fanene er startskjermen. Uten dette kan iOS-bygget velge en annen skjerm som første rute (vi så
// «Fant ikke maskinen» ved oppstart på iPhone, mens web og Expo Go virket).
export const unstable_settings = { anchor: "(faner)" };

function RootStack() {
  const { ready, signedIn, maaByttePassord } = useSession();
  const { c } = useTheme();
  usePush(ready && signedIn);
  if (!ready) return null;
  if (signedIn && maaByttePassord) return <ForsteGangPassord />;
  return (
    // Alle skjermer må stå i en av gruppene under. En skjerm som mangler er ikke beskyttet, og da kan
    // appen havne på den når man ikke er logget inn (slik «maskin» gjorde på første iPhone-bygg).
    // redirectTo sier hvor appen går når sperren slår til. Uten den viste appen en svart skjerm.
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: c.bg } }}>
        <Stack.Protected guard={signedIn} redirectTo="logg-inn">
          <Stack.Screen name="(faner)" />
          <Stack.Screen name="tur" options={{ gestureEnabled: false, animation: "fade" }} />
          <Stack.Screen name="posisjon" />
          <Stack.Screen name="timer" />
          <Stack.Screen name="ny-oppgave" />
          <Stack.Screen name="ny-time" />
          <Stack.Screen name="ny-fravaer" />
          <Stack.Screen name="godkjenn-timer" />
          <Stack.Screen name="konto" />
          <Stack.Screen name="varsler" />
          <Stack.Screen name="kunde" options={{ gestureEnabled: false }} />
          <Stack.Screen name="oppgave/[id]" />
          <Stack.Screen name="objekt/[id]" />
          <Stack.Screen name="skann" />
          <Stack.Screen name="utkall/[id]" />
          <Stack.Screen name="ny-utkall" />
          <Stack.Screen name="steder" />
          <Stack.Screen name="kolleger" />
          <Stack.Screen name="ring" />
          <Stack.Screen name="sted/[id]" />
          <Stack.Screen name="runde/[sted]" options={{ gestureEnabled: false }} />
          <Stack.Screen name="avvik" options={{ presentation: "modal" }} />
          <Stack.Screen name="hendelse" options={{ presentation: "modal" }} />
          <Stack.Screen name="behov" options={{ presentation: "modal" }} />
          <Stack.Screen name="apne-avvik" />
          <Stack.Screen name="lukk-avvik" />
          <Stack.Screen name="maskiner" />
          <Stack.Screen name="maskin" />
          <Stack.Screen name="ovelse" />
        </Stack.Protected>
        <Stack.Protected guard={!signedIn} redirectTo="(faner)">
          <Stack.Screen name="logg-inn" />
        </Stack.Protected>
      </Stack>
      <MeldingsLinje />
      <Laas />
    </View>
  );
}

export default function Layout() {
  return (
    <SessionProvider>
      <TurProvider>
        <StatusBar style="auto" />
        <RootStack />
      </TurProvider>
    </SessionProvider>
  );
}
