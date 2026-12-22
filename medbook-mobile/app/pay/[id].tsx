// Оплата: форма карты PayDemo открывается во встроенном браузере (WebView).
// Это «гибридный» экран: снаружи — нативное приложение, внутри — веб-страница.
// В автотесте для работы с полями карты нужно переключиться в контекст WEBVIEW (тема 25).
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Text, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { WebView } from "react-native-webview";
import { api, ApiError, getServer } from "../../src/api";
import { Button, ErrorNote, s } from "../../src/ui";

type Payment = { status: "pending" | "paid" | "failed"; amount: number; error: string | null };

export default function Pay() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [widgetUrl, setWidgetUrl] = useState("");
  const [payment, setPayment] = useState<Payment | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState("");
  const timer = useRef<ReturnType<typeof setInterval>>(undefined);

  const start = () => {
    setError(""); setSubmitted(false); setPayment(null); setWidgetUrl("");
    api<{ widgetUrl: string }>(`/api/appointments/${id}/pay`, { method: "POST" })
      .then(r => setWidgetUrl(r.widgetUrl))
      .catch(e => setError(e instanceof ApiError ? e.message : "Нет связи с сервером"));
  };
  useEffect(start, [id]);

  // После «Оплатить» в форме ждём подтверждения от сервера (вебхук) — переспрашиваем раз в 2 секунды
  useEffect(() => {
    if (!submitted) return;
    const check = () => api<{ payment: Payment | null }>(`/api/appointments/${id}/payment`).then(r => setPayment(r.payment)).catch(() => {});
    check();
    timer.current = setInterval(check, 2000);
    return () => clearInterval(timer.current);
  }, [submitted]);
  useEffect(() => { if (payment && payment.status !== "pending") clearInterval(timer.current); }, [payment?.status]);

  // Сервер отдаёт адрес провайдера как localhost:3001. Но «localhost» для телефона — это сам телефон!
  // Подставляем IP компьютера, на котором работает MedBook (тот же, что в адресе сервера)
  const host = getServer().replace(/^https?:\/\//, "").split(":")[0];
  const url = widgetUrl.replace("//localhost", `//${host}`);

  if (payment?.status === "paid") return (
    <View style={s.pad}>
      <Text style={[s.h1, { fontSize: 22 }]} testID="pay-success">Оплата {payment.amount} BYN получена</Text>
      <Button title="К моим записям" testID="pay-done" onPress={() => router.back()} />
    </View>
  );
  if (payment?.status === "failed") return (
    <View style={s.pad}>
      <ErrorNote text={`Оплата не прошла: ${payment.error}`} testID="pay-failed" />
      <Button title="Попробовать снова" testID="pay-retry" onPress={start} />
    </View>
  );
  return (
    <View style={s.screen}>
      {!!error && <View style={s.pad}><ErrorNote text={error} testID="pay-error" /></View>}
      {!widgetUrl && !error && <ActivityIndicator testID="pay-loading" style={{ marginTop: 40 }} />}
      {submitted && <Text testID="pay-waiting" style={[s.muted, { padding: 12 }]}>Ждём подтверждения от платёжной системы…</Text>}
      {!!widgetUrl && (
        <WebView testID="pay-webview" source={{ uri: url }} style={{ flex: 1 }}
          // Виджет сообщает результат через postMessage. В WebView его ловим так:
          injectedJavaScriptBeforeContentLoaded={`window.parent = { postMessage: (d) => window.ReactNativeWebView.postMessage(JSON.stringify(d)) }; true;`}
          onMessage={e => { try { if (JSON.parse(e.nativeEvent.data).source === "paydemo") setSubmitted(true); } catch {} }}
          webviewDebuggingEnabled />
      )}
    </View>
  );
}

