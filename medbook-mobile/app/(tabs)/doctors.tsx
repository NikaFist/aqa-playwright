// Целители: поиск, фильтр по специальности (горизонтальная лента), список с подгрузкой при прокрутке
import { useEffect, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { router } from "expo-router";
import { api, type Doctor, type DoctorsPage } from "../../src/api";
import { colors, s } from "../../src/ui";

export default function Doctors() {
  const [typed, setTyped] = useState("");
  const [search, setSearch] = useState("");
  const [specialty, setSpecialty] = useState("");
  const [specialties, setSpecialties] = useState<string[]>([]);
  const [items, setItems] = useState<Doctor[]>([]);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [loading, setLoading] = useState(false);

  useEffect(() => { api<string[]>("/api/doctors/specialties").then(setSpecialties).catch(() => {}); }, []);
  // Поиск через 400 мс после последней буквы (debounce) — как в вебе
  useEffect(() => { const t = setTimeout(() => setSearch(typed.trim()), 400); return () => clearTimeout(t); }, [typed]);

  async function load(p: number) {
    setLoading(true);
    try {
      const q = new URLSearchParams({ search, specialty, sort: "name", page: String(p), limit: "10" });
      const r = await api<DoctorsPage>(`/api/doctors?${q}`);
      setItems(prev => (p === 1 ? r.items : [...prev, ...r.items]));
      setPage(r.page); setPages(r.pages);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { load(1); }, [search, specialty]);

  return (
    <View style={s.screen}>
      <View style={{ padding: 12, paddingBottom: 0 }}>
        <TextInput testID="doctors-search" accessibilityLabel="Поиск целителя" placeholder="Имя или специальность"
          placeholderTextColor={colors.muted} style={s.input} value={typed} onChangeText={setTyped} />
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} testID="specialties" style={{ flexGrow: 0, paddingVertical: 10 }}
        contentContainerStyle={{ paddingHorizontal: 12 }}>
        {["", ...specialties].map(sp => (
          <Pressable key={sp || "all"} testID={`specialty-${sp || "all"}`} accessibilityRole="button" accessibilityState={{ selected: specialty === sp }}
            onPress={() => setSpecialty(sp)} style={[s.chip, specialty === sp && s.chipOn]}>
            <Text style={{ color: specialty === sp ? "#fff" : colors.ink }}>{sp || "Все"}</Text>
          </Pressable>
        ))}
      </ScrollView>
      <FlatList testID="doctors-list" data={items} keyExtractor={d => String(d.id)} contentContainerStyle={{ padding: 12 }}
        onEndReached={() => { if (!loading && page < pages) load(page + 1); }} onEndReachedThreshold={0.3}
        ListEmptyComponent={loading ? undefined : <Text testID="doctors-empty" style={s.muted}>Никого не нашли. Попробуйте изменить поиск.</Text>}
        ListFooterComponent={loading ? <ActivityIndicator testID="doctors-loading" style={{ margin: 16 }} /> : undefined}
        renderItem={({ item }) => (
          <Pressable testID={`doctor-${item.id}`} accessibilityRole="button" onPress={() => router.push(`/doctor/${item.id}`)} style={s.card}>
            <Text style={[s.text, { fontWeight: "600" }]}>{item.name}</Text>
            <Text style={s.muted}>{item.specialty} · стаж {item.experience} лет · ⭐ {item.rating}</Text>
            <Text style={[s.text, { marginTop: 4 }]}>{item.price} BYN</Text>
          </Pressable>
        )} />
    </View>
  );
}
