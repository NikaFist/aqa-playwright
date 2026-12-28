// Карточка целителя и запись: дата (горизонтальная лента дней), свободное время, причина, SMS
import { useEffect, useState } from "react";
import { ActivityIndicator, Alert, Pressable, ScrollView, Switch, Text, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { api, ApiError, formatDate, nextWorkdays, type Doctor } from "../../src/api";
import { useAuth } from "../../src/auth";
import { Button, colors, ErrorNote, Field, s } from "../../src/ui";

export default function DoctorScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { user } = useAuth();
  const [doctor, setDoctor] = useState<Doctor | null>(null);
  const [date, setDate] = useState("");
  const [slots, setSlots] = useState<{ time: string; free: boolean }[] | null>(null);
  const [time, setTime] = useState("");
  const [reason, setReason] = useState("");
  const [sms, setSms] = useState(true);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const days = nextWorkdays(10);

  useEffect(() => { api<Doctor>(`/api/doctors/${id}`).then(setDoctor).catch(e => setError(e.message)); }, [id]);
  // Выбрали дату → грузим свободное время (сервер специально отвечает медленно)
  useEffect(() => {
    if (!date) return;
    setTime(""); setSlots(null);
    api<{ slots: { time: string; free: boolean }[] }>(`/api/doctors/${id}/slots?date=${date}`).then(r => setSlots(r.slots));
  }, [date, id]);

  async function book() {
    const found: Record<string, string> = {};
    if (!date) found.date = "Выберите дату";
    if (!time) found.time = "Выберите время";
    if (reason.trim().length < 3) found.reason = "Опишите причину (минимум 3 символа)";
    setErrors(found); setError("");
    if (Object.keys(found).length) return;
    setSending(true);
    try {
      await api("/api/appointments", { body: { doctorId: Number(id), date, time, reason, sms } });
      // Системное окно телефона (Alert) — в автотесте с ним работают отдельно
      Alert.alert("Вы записаны!", `${doctor?.name}, ${formatDate(date)} в ${time}`, [
        { text: "К моим записям", onPress: () => router.replace("/appointments") },
      ]);
    } catch (e) {
      if (e instanceof ApiError) { setErrors(e.fields ?? {}); setError(e.message); }
    } finally {
      setSending(false);
    }
  }

  if (!doctor) return error ? <View style={s.pad}><ErrorNote text={error} /></View> : <ActivityIndicator testID="doctor-loading" style={{ marginTop: 40 }} />;
  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled" testID="doctor-screen">
      <Text style={s.h1} testID="doctor-name">{doctor.name}</Text>
      <Text style={s.muted}>{doctor.specialty} · стаж {doctor.experience} лет · кабинет {doctor.room}</Text>
      <Text style={[s.text, { marginVertical: 8 }]}>{doctor.about}</Text>
      <Text style={[s.text, { fontWeight: "600" }]} testID="doctor-price">Приём: {doctor.price} BYN</Text>

      {user?.role !== "patient" ? <Text style={[s.muted, { marginTop: 16 }]}>Записаться может только пациент.</Text> : (
        <>
          <Text style={s.h2}>Дата</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} testID="dates">
            {days.map(d => (
              <Pressable key={d} testID={`date-${d}`} accessibilityRole="button" accessibilityState={{ selected: date === d }}
                onPress={() => setDate(d)} style={[s.chip, date === d && s.chipOn]}>
                <Text style={{ color: date === d ? "#fff" : colors.ink }}>{formatDate(d)}</Text>
              </Pressable>
            ))}
          </ScrollView>
          {!!errors.date && <Text style={{ color: colors.danger }} testID="date-error">{errors.date}</Text>}

          <Text style={s.h2}>Время</Text>
          {!date && <Text style={s.muted}>Сначала выберите дату</Text>}
          {!!date && !slots && <ActivityIndicator testID="slots-loading" />}
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }} testID="slots">
            {slots?.map(sl => (
              <Pressable key={sl.time} testID={`slot-${sl.time}`} disabled={!sl.free} accessibilityRole="button"
                accessibilityState={{ selected: time === sl.time, disabled: !sl.free }} onPress={() => setTime(sl.time)}
                style={[s.chip, { marginRight: 0 }, time === sl.time && s.chipOn, !sl.free && { opacity: 0.35 }]}>
                <Text style={{ color: time === sl.time ? "#fff" : colors.ink }}>{sl.time}</Text>
              </Pressable>
            ))}
          </View>
          {!!errors.time && <Text style={{ color: colors.danger }} testID="time-error">{errors.time}</Text>}

          <View style={{ marginTop: 16 }}>
            <Field label="Причина обращения" testID="reason" value={reason} onChangeText={setReason} multiline maxLength={200} error={errors.reason} />
          </View>
          <View style={[s.row, { justifyContent: "space-between", marginBottom: 16 }]}>
            <Text style={s.text}>Прислать SMS-подтверждение</Text>
            <Switch testID="sms-switch" accessibilityLabel="Прислать SMS-подтверждение" value={sms} onValueChange={setSms} />
          </View>
          {!!error && <ErrorNote text={error} testID="book-error" />}
          <Button title="Записаться" testID="book-submit" onPress={book} loading={sending} />
        </>
      )}
    </ScrollView>
  );
}
