// Нижние вкладки: Главная, Целители, Записи, Профиль. Гостя отправляем на экран входа
import { Redirect, Tabs } from "expo-router";
import { ActivityIndicator, Text, View, type ColorValue } from "react-native";
import { useAuth } from "../../src/auth";
import { colors } from "../../src/ui";

const icon = (emoji: string) => ({ color }: { color: ColorValue }) => <Text style={{ fontSize: 20, color }}>{emoji}</Text>;

export default function TabsLayout() {
  const { user, ready } = useAuth();
  if (!ready) return <View style={{ flex: 1, justifyContent: "center" }}><ActivityIndicator testID="loading" /></View>;
  if (!user) return <Redirect href="/login" />;
  return (
    <Tabs screenOptions={{ tabBarActiveTintColor: colors.accent, headerTintColor: colors.ink }}>
      <Tabs.Screen name="index" options={{ title: "Главная", tabBarIcon: icon("🏠"), tabBarButtonTestID: "tab-home" }} />
      <Tabs.Screen name="doctors" options={{ title: "Целители", tabBarIcon: icon("🧙"), tabBarButtonTestID: "tab-doctors" }} />
      <Tabs.Screen name="appointments" options={{ title: "Мои записи", tabBarIcon: icon("📅"), tabBarButtonTestID: "tab-appointments" }} />
      <Tabs.Screen name="profile" options={{ title: "Профиль", tabBarIcon: icon("👤"), tabBarButtonTestID: "tab-profile" }} />
    </Tabs>
  );
}
