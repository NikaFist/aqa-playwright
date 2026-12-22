// Адрес сервера — как переключение стендов (dev, stage) в настоящих приложениях для тестировщиков
import { useState } from "react";
import { ScrollView, Text } from "react-native";
import { router } from "expo-router";
import { api, ApiError, getServer, resetServer, setServer } from "../src/api";
import { Button, ErrorNote, Field, s } from "../src/ui";

export default function Settings() {
  const [url, setUrl] = useState(getServer());
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");

  async function check() {
    setStatus(""); setError("");
    const before = getServer();
    await setServer(url.trim());
    try {
      const h = await api<{ status: string }>("/api/health");
      setStatus(`Связь есть: ${h.status}`);
    } catch (e) {
      await setServer(before); // не сохраняем адрес, по которому сервер не отвечает
      setError(e instanceof ApiError ? e.message : "Нет связи");
    }
  }

  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
      <Text style={[s.muted, { marginBottom: 12 }]}>Адрес компьютера, где запущен MedBook. Например http://192.168.1.5:3000</Text>
      <Field label="Адрес сервера" testID="server-url" value={url} onChangeText={setUrl} autoCapitalize="none" autoCorrect={false} keyboardType="url" />
      {!!error && <ErrorNote text={error} testID="server-error" />}
      {!!status && <Text testID="server-ok" style={[s.text, { marginBottom: 12 }]}>✅ {status}</Text>}
      <Button title="Проверить и сохранить" testID="server-save" onPress={check} />
      <Button title="По умолчанию" variant="plain" testID="server-reset" onPress={async () => { await resetServer(); setUrl(getServer()); }} />
      <Button title="Готово" variant="plain" testID="server-done" onPress={() => router.back()} />
    </ScrollView>
  );
}
