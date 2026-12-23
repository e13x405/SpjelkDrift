// Har brukeren slått på «Reduser bevegelse» på telefonen? Da står tegningene stille, og skjermene byttes uten fart.
import { useEffect, useState } from "react";
import { AccessibilityInfo } from "react-native";

export function useRolig(): boolean {
  const [rolig, setRolig] = useState(false);
  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then(setRolig).catch(() => {});
    const lytter = AccessibilityInfo.addEventListener("reduceMotionChanged", setRolig);
    return () => lytter.remove();
  }, []);
  return rolig;
}
