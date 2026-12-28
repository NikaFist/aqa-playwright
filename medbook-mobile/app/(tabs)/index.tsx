// Главная: приветствие и сводка записей
import { useCallback, useState } from "react";
import { RefreshControl, ScrollView, Text, View } from "react-native";
import { router, useFocusEffect } from "expo-router";
import { api } from "../../src/api";
import { useAuth } from "../../src/auth";
import { Button, colors, s } from "../../src/ui";

export default function Home() {
  const { user } = useAuth();
  const [summary, setSummary] = useState<{ upcoming: number; total: number } | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(() => api<{ upcoming: number; total: number }>("/api/appointments/summary").then(setSummary).catch(() => {}), []);
  // Экран снова стал видимым (вернулись с другой вкладки) — обновляем сводку
  useFocusEffect(useCallback(() => { load(); }, [load]));

  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}>
      <Text style={s.h1} testID="home-greeting">Здравствуйте, {user?.name}!</Text>
      <View style={[s.row, { marginBottom: 16 }]}>
        <View style={[s.card, { flex: 1 }]} testID="tile-upcoming">
          <Text style={{ fontSize: 28, fontWeight: "700", color: colors.accent }} testID="upcoming-count">{summary?.upcoming ?? "…"}</Text>
          <Text style={s.muted}>предстоящих записей</Text>
        </View>
        <View style={[s.card, { flex: 1 }]} testID="tile-total">
          <Text style={{ fontSize: 28, fontWeight: "700", color: colors.accent }}>{summary?.total ?? "…"}</Text>
          <Text style={s.muted}>записей всего</Text>
        </View>
      </View>
      {user?.role === "patient" && <Button title="Записаться к целителю" testID="home-book" onPress={() => router.push("/doctors")} />}
    </ScrollView>
  );
}
