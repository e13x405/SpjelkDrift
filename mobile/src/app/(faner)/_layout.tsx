// De tre fanene i appen: «Nå» (det neste du skal gjøre), «Oppgaver» og «Meg» (timer, verktøy og konto).
// Alt annet åpnes over fanene fra disse tre.
import { Tabs } from "expo-router";
import { Ikon, type IkonNavn } from "../../components/Ikon";
import { useMeg } from "../../lib/useMeg";
import { useTheme } from "../../lib/theme";

const ikon =
  (navn: IkonNavn) =>
  ({ focused }: { focused: boolean }) => <IkonFarget navn={navn} aktiv={focused} />;

function IkonFarget({ navn, aktiv }: { navn: IkonNavn; aktiv: boolean }) {
  const { c } = useTheme();
  return <Ikon navn={navn} farge={aktiv ? c.text : c.muted} str={24} />;
}

export default function Faner() {
  const { c } = useTheme();
  const { org, modul } = useMeg();
  // Oppgaver hører til appen Bygg. Uten den (bare Brøyting) skjules fanen, men ikke før bedriften er lest.
  const skjulOppgaver = !!org && !modul("bygg");
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        sceneStyle: { backgroundColor: c.bg },
        tabBarActiveTintColor: c.text,
        tabBarInactiveTintColor: c.muted,
        tabBarStyle: { backgroundColor: c.surface, borderTopColor: c.line, minHeight: 60 },
        tabBarLabelStyle: { fontSize: 13, fontWeight: "600" },
      }}
    >
      <Tabs.Screen name="index" options={{ title: "Nå", tabBarIcon: ikon("hjem") }} />
      <Tabs.Screen name="oppgaver" options={{ title: "Oppgaver", tabBarIcon: ikon("liste"), href: skjulOppgaver ? null : undefined }} />
      <Tabs.Screen name="meg" options={{ title: "Meg", tabBarIcon: ikon("person") }} />
    </Tabs>
  );
}
