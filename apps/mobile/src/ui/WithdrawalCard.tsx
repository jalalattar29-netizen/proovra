import { Alert, Linking } from "react-native";
import { useMobileCopy } from "../mobile-copy";
import { useOptionalLocale } from "../locale-context";
import { webOrigin } from "../product/intake-create";
import { theme } from "../theme/theme";
import { ProovraCard, ProovraText, ProovraButton } from "./index";

export function WithdrawalCard() {
  const mobileCopy = useMobileCopy();
  const withdrawalLanguage = useOptionalLocale() === "de" ? "de" : "en";
  return (
    <ProovraCard style={{ gap: theme.space.s2 }}>
      <ProovraText variant="bodySm">{mobileCopy("Contract forms open in your browser.")}</ProovraText>
      <ProovraButton label={mobileCopy("Cancel contracts here")} variant="secondary" onPress={() => {
        const base = webOrigin();
        const site = base?.startsWith("https://") ? base : "https://www.proovra.com";
        void Linking.openURL(site + "/cancellation?lang=" + withdrawalLanguage).catch(() => Alert.alert(mobileCopy("Cancel contracts here"), "billing@proovra.com"));
      }} />
      <ProovraButton label={mobileCopy("Withdraw from contract")} variant="secondary" onPress={() => {
        const base = webOrigin();
        const site = base?.startsWith("https://") ? base : "https://www.proovra.com";
        void Linking.openURL(site + "/withdrawal?lang=" + withdrawalLanguage).catch(() => Alert.alert(mobileCopy("Withdraw from contract"), "billing@proovra.com"));
      }} />
    </ProovraCard>
  );
}
