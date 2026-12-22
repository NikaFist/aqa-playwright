// Мои записи: вкладки, отмена (системное окно подтверждения), оплата, статус SMS
import { useCallback, useState } from "react";
import { Alert, FlatList, Pressable, RefreshControl, Text, View } from "react-native";
import { router, useFocusEffect } from "expo-router";
import { api, ApiError, formatDate, STATUS_NAMES, type Appointment } from "../../src/api";
import { Button, colors, s } from "../../src/ui";

const TABS = [{ key: "upcoming", label: "Предстоящие" }, { key: "past", label: "Прошедшие" }, { key: "cancelled", label: "Отменённые" }];
const SMS = { queued: "отправляется", sent: "отправлена", failed: "не отправлена" } as const;
const PAY = { pending: "ожидает подтверждения", paid: "оплачено", failed: "ошибка оплаты" } as const;

export default function Appointments() {
  const [tab, setTab] = useState("upcoming");
  const [rows, setRows] = useState<Appointment[] | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(() => api<Appointment[]>(`/api/appointments?status=${tab}`).then(setRows).catch(() => setRows([])), [tab]);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  function cancel(a: Appointment) {
    Alert.alert("Отменить запись?", `${a.doctor.name}, ${formatDate(a.date)} в ${a.time}`, [
      { text: "Нет", style: "cancel" },
      { text: "Да, отменить", style: "destructive", onPress: async () => {
        try { await api(`/api/appointments/${a.id}/cancel`, { method: "POST" }); load(); }
        catch (e) { Alert.alert("Ошибка", e instanceof ApiError ? e.message : "Не получилось"); }
      } },
    ]);
  }

  return (
    <View style={s.screen}>
      <View style={[s.row, { padding: 12, gap: 6 }]} accessibilityRole="tablist">
        {TABS.map(t => (
          <Pressable key={t.key} testID={`appointments-tab-${t.key}`} accessibilityRole="tab" accessibilityState={{ selected: tab === t.key }}
            onPress={() => setTab(t.key)} style={[s.chip, tab === t.key && s.chipOn]}>
            <Text style={{ color: tab === t.key ? "#fff" : colors.ink }}>{t.label}</Text>
          </Pressable>
        ))}
      </View>
      <FlatList testID="appointments-list" data={rows ?? []} keyExtractor={a => String(a.id)} contentContainerStyle={{ padding: 12, paddingTop: 0 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}
        ListEmptyComponent={rows ? <Text testID="appointments-empty" style={s.muted}>Записей нет</Text> : undefined}
        renderItem={({ item: a }) => (
          <View style={s.card} testID={`appointment-${a.id}`}>
            <Text style={[s.text, { fontWeight: "600" }]}>{formatDate(a.date)}, {a.time}</Text>
            <Text style={s.text}>{a.doctor.name} · {a.doctor.specialty}</Text>
            <Text style={s.muted}>{a.reason}</Text>
            <Text style={s.muted} testID={`appointment-${a.id}-status`}>Статус: {STATUS_NAMES[a.status]}</Text>
            {a.smsStatus && <Text style={s.muted} testID={`appointment-${a.id}-sms`}>SMS: {SMS[a.smsStatus]}</Text>}
            <Text style={s.muted} testID={`appointment-${a.id}-payment`}>{a.price} BYN · {a.payment ? PAY[a.payment.status] : "не оплачено"}</Text>
            {a.status === "booked" && (
              <View style={[s.row, { marginTop: 10 }]}>
                {a.payment?.status !== "paid" && <View style={{ flex: 1 }}><Button title="Оплатить" testID={`appointment-${a.id}-pay`} onPress={() => router.push(`/pay/${a.id}`)} /></View>}
                <View style={{ flex: 1 }}><Button title="Отменить" variant="danger" testID={`appointment-${a.id}-cancel`} onPress={() => cancel(a)} /></View>
              </View>
            )}
          </View>
        )} />
    </View>
  );
}
