// Профиль: кто я, к какому серверу подключена, выход
import { Text, View } from "react-native";
import { router } from "expo-router";
import Constants from "expo-constants";
import { getServer, ROLE_NAMES } from "../../src/api";
import { useAuth } from "../../src/auth";
import { Button, s } from "../../src/ui";

export default function Profile() {
  const { user, signOut } = useAuth();
  return (
    <View style={[s.screen, s.pad]}>
      <View style={s.card}>
        <Text style={[s.h2, { marginTop: 0 }]} testID="profile-name">{user?.name}</Text>
        <Text style={s.muted} testID="profile-email">{user?.email}</Text>
        <Text style={s.muted} testID="profile-role">{user ? ROLE_NAMES[user.role] : ""}</Text>
        {!!user?.phone && <Text style={s.muted} testID="profile-phone">{user.phone}</Text>}
      </View>
      <View style={s.card}>
        <Text style={s.muted}>Сервер</Text>
        <Text style={s.text} testID="profile-server">{getServer()}</Text>
      </View>
      <View style={{ gap: 10 }}>
        <Button title="Сменить сервер" variant="plain" testID="profile-settings" onPress={() => router.push("/settings")} />
        <Button title="Выйти" variant="danger" testID="logout" onPress={async () => { await signOut(); router.replace("/login"); }} />
      </View>
      <Text style={[s.muted, { marginTop: 24, textAlign: "center" }]} testID="app-version">MedBook {Constants.expoConfig?.version}</Text>
    </View>
  );
}
