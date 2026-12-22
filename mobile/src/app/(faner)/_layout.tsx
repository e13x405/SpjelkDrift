// De tre fanene i appen: «Nå» (det neste du skal gjøre), «Oppgaver» og «Meg» (timer, verktøy og konto).
// Bedrifter med bare Brøyting har ingen faner: der er kartet hele appen.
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
  return <Ikon navn={navn} farge={aktiv ? c.link : c.muted} str={25} fylt={aktiv && navn !== "liste"} />;
}

export default function Faner() {
  const { c } = useTheme();
  const { modul, ettKart } = useMeg();
  // Oppgaver hører til appen Bygg. Uten den (bare Brøyting) finnes ikke fanen.
  const skjulOppgaver = !modul("bygg");
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        sceneStyle: { backgroundColor: c.bg },
        tabBarActiveTintColor: c.link,
        tabBarInactiveTintColor: c.muted,
        // Med ett kart er det ingen faner. «Meg» åpnes fra kartet.
        tabBarStyle: ettKart ? { display: "none" } : { backgroundColor: c.surface, borderTopColor: c.line, minHeight: 60 },
        tabBarLabelStyle: { fontSize: 13, fontWeight: "600" },
      }}
    >
      <Tabs.Screen name="index" options={{ title: "Nå", tabBarIcon: ikon("hjem") }} />
      <Tabs.Screen name="oppgaver" options={{ title: "Oppgaver", tabBarIcon: ikon("liste"), href: skjulOppgaver ? null : undefined }} />
      <Tabs.Screen name="meg" options={{ title: "Meg", tabBarIcon: ikon("person") }} />
    </Tabs>
  );
}
