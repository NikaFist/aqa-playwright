// Общие элементы интерфейса: цвета, кнопка, поле ввода, плашка ошибки
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View, type TextInputProps } from "react-native";

export const colors = {
  accent: "#0f766e", ink: "#1d2433", muted: "#5b6576", line: "#dfe3ea", bg: "#f4f6f5", surface: "#ffffff",
  danger: "#b42318", ok: "#e7f6f1",
};

export function Button({ title, onPress, testID, variant = "main", disabled, loading }: {
  title: string; onPress: () => void; testID?: string; variant?: "main" | "plain" | "danger"; disabled?: boolean; loading?: boolean;
}) {
  return (
    <Pressable testID={testID} accessibilityRole="button" accessibilityState={{ disabled: !!disabled || !!loading }}
      onPress={onPress} disabled={disabled || loading}
      style={({ pressed }) => [s.btn, variant === "main" && s.btnMain, variant === "danger" && s.btnDanger,
        (disabled || loading) && { opacity: 0.5 }, pressed && { opacity: 0.8 }]}>
      {loading ? <ActivityIndicator color={variant === "main" ? "#fff" : colors.accent} />
        : <Text style={[s.btnText, variant === "main" && { color: "#fff" }, variant === "danger" && { color: colors.danger }]}>{title}</Text>}
    </Pressable>
  );
}

export function Field({ label, error, testID, ...props }: TextInputProps & { label: string; error?: string; testID: string }) {
  return (
    <View style={{ marginBottom: 12 }}>
      <Text style={s.label}>{label}</Text>
      <TextInput testID={testID} accessibilityLabel={label} placeholderTextColor={colors.muted}
        style={[s.input, error ? { borderColor: colors.danger } : null]} {...props} />
      {!!error && <Text testID={`${testID}-error`} style={s.fieldError}>{error}</Text>}
    </View>
  );
}

export function ErrorNote({ text, testID = "error" }: { text: string; testID?: string }) {
  return <Text testID={testID} accessibilityRole="alert" style={s.error}>{text}</Text>;
}

export const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  pad: { padding: 16 },
  h1: { fontSize: 26, fontWeight: "700", color: colors.ink, marginBottom: 12 },
  h2: { fontSize: 18, fontWeight: "600", color: colors.ink, marginVertical: 10 },
  text: { fontSize: 16, color: colors.ink },
  muted: { fontSize: 14, color: colors.muted },
  card: { backgroundColor: colors.surface, borderRadius: 12, borderWidth: 1, borderColor: colors.line, padding: 14, marginBottom: 10 },
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  btn: { minHeight: 48, paddingHorizontal: 18, borderRadius: 10, borderWidth: 1, borderColor: colors.line, alignItems: "center", justifyContent: "center", backgroundColor: colors.surface },
  btnMain: { backgroundColor: colors.accent, borderColor: colors.accent },
  btnDanger: { borderColor: colors.danger },
  btnText: { fontSize: 16, fontWeight: "600", color: colors.ink },
  label: { fontSize: 14, color: colors.muted, marginBottom: 4 },
  input: { minHeight: 48, borderWidth: 1, borderColor: colors.line, borderRadius: 10, paddingHorizontal: 12, fontSize: 16, backgroundColor: "#fff", color: colors.ink },
  fieldError: { color: colors.danger, marginTop: 4 },
  error: { color: colors.danger, backgroundColor: "#fdecea", padding: 10, borderRadius: 8, marginBottom: 12 },
  chip: { paddingHorizontal: 14, paddingVertical: 10, borderRadius: 20, borderWidth: 1, borderColor: colors.line, backgroundColor: "#fff", marginRight: 8 },
  chipOn: { backgroundColor: colors.accent, borderColor: colors.accent },
});
