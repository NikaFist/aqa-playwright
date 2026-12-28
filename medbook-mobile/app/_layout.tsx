// Корневой макет: кто вошёл (AuthProvider) и стек экранов.
// Экраны лежат в папке app/: каждый файл — экран, адрес = путь к файлу (Expo Router).
//   app/login.tsx → /login, app/doctor/[id].tsx → /doctor/5, app/(tabs)/… — экраны с нижними вкладками
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { AuthProvider } from "../src/auth";
import { colors } from "../src/ui";

export default function RootLayout() {
  return (
    <AuthProvider>
      <StatusBar style="dark" />
      <Stack screenOptions={{ headerTintColor: colors.accent, contentStyle: { backgroundColor: colors.bg } }}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="login" options={{ title: "Вход", headerShown: false }} />
        <Stack.Screen name="doctor/[id]" options={{ title: "Запись к целителю" }} />
        <Stack.Screen name="pay/[id]" options={{ title: "Оплата" }} />
        <Stack.Screen name="settings" options={{ title: "Сервер" }} />
      </Stack>
    </AuthProvider>
  );
}
