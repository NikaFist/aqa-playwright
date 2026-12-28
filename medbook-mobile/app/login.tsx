// Экран входа: email + пароль. Если у пользователя включена 2FA — второй шаг с кодом
import { useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, Text } from "react-native";
import { Link, router } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { api, ApiError, getServer, type User } from "../src/api";
import { useAuth } from "../src/auth";
import { Button, ErrorNote, Field, s } from "../src/ui";

type LoginAnswer = { token?: string; user?: User; twoFactorRequired?: boolean; ticket?: string };

export default function Login() {
  const { signIn } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [ticket, setTicket] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit() {
    setError("");
    if (!ticket && (!email.trim() || !password)) return setError("Введите email и пароль");
    setBusy(true);
    try {
      const r = ticket
        ? await api<LoginAnswer>("/api/auth/2fa", { body: { ticket, code: code.trim() } })
        : await api<LoginAnswer>("/api/auth/login", { body: { email: email.trim(), password } });
      if (r.twoFactorRequired && r.ticket) { setTicket(r.ticket); return; }
      await signIn(r.token!, r.user!);
      router.replace("/");
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Что-то пошло не так");
    } finally {
      setBusy(false);
    }
  }

  return (
    <SafeAreaView style={s.screen}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={[s.pad, { paddingTop: 40 }]} keyboardShouldPersistTaps="handled">
          <Text style={[s.h1, { fontSize: 32 }]} testID="login-title">🌿 Мандрагора</Text>
          <Text style={[s.muted, { marginBottom: 24 }]}>Запись к целителю с телефона</Text>
          {!!error && <ErrorNote text={error} testID="login-error" />}
          {ticket ? (
            <>
              <Text style={[s.text, { marginBottom: 12 }]}>Вход в два шага. Введите 6-значный код из приложения-аутентификатора.</Text>
              <Field label="Код подтверждения" testID="login-code" value={code} onChangeText={setCode} keyboardType="number-pad" maxLength={6} autoFocus />
              <Button title="Подтвердить" testID="login-submit-code" onPress={submit} loading={busy} />
            </>
          ) : (
            <>
              <Field label="Email" testID="login-email" value={email} onChangeText={setEmail}
                autoCapitalize="none" autoCorrect={false} keyboardType="email-address" textContentType="username" />
              <Field label="Пароль" testID="login-password" value={password} onChangeText={setPassword}
                secureTextEntry={!showPassword} textContentType="password" />
              <Pressable testID="login-show-password" accessibilityRole="switch" accessibilityState={{ checked: showPassword }}
                onPress={() => setShowPassword(v => !v)} style={{ marginBottom: 16 }}>
                <Text style={s.muted}>{showPassword ? "🙈 Скрыть пароль" : "👁 Показать пароль"}</Text>
              </Pressable>
              <Button title="Войти" testID="login-submit" onPress={submit} loading={busy} />
            </>
          )}
          <Link href="/settings" style={[s.muted, { marginTop: 32 }]} testID="login-server">Сервер: {getServer()}</Link>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
