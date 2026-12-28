// ЭКГ: синтетический сигнал для тестовых данных и простой «ИИ»-анализ.
// Настоящей медицины здесь нет — только правдоподобная картинка и предсказуемые находки,
// чтобы было что тестировать.

export const FS = 250;        // точек в секунду
export const DURATION = 10;   // секунд

export type Rhythm = "sinus" | "af" | "tachy" | "brady" | "pvc" | "block";

// Генератор псевдослучайных чисел с «зерном»: одно и то же зерно → одна и та же кардиограмма
export function rng(seed: number) {
  let s = (seed >>> 0) || 1;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 2 ** 32; };
}

const bump = (t: number, mu: number, sigma: number, amp: number) => amp * Math.exp(-((t - mu) ** 2) / (2 * sigma * sigma));

export function synth(rhythm: Rhythm, hr: number, seed: number): number[] {
  const r = rng(seed);
  const n = FS * DURATION;
  const out = new Array<number>(n).fill(0);
  const beats: number[] = [];
  for (let t = 0.3; t < DURATION - 0.2;) {
    beats.push(t);
    let rr = 60 / hr;
    rr *= rhythm === "af" ? 0.6 + r() * 0.8 : 0.97 + r() * 0.06;
    t += rr;
  }
  // Экстрасистола приходит раньше времени, после неё — компенсаторная пауза
  if (rhythm === "pvc") for (let i = 3; i < beats.length - 1; i += 4) beats[i] -= 0.3 * (60 / hr);
  beats.forEach((bt, i) => {
    const pvc = rhythm === "pvc" && i % 4 === 3 && i < beats.length - 1;
    const pr = rhythm === "block" ? 0.3 : 0.16;
    const from = Math.max(0, Math.floor((bt - 0.4) * FS)), to = Math.min(n, Math.floor((bt + 0.6) * FS));
    for (let k = from; k < to; k++) {
      const x = k / FS;
      let v = 0;
      if (pvc) v += bump(x, bt - 0.03, 0.03, -0.3) + bump(x, bt + 0.03, 0.04, 1.4) + bump(x, bt + 0.3, 0.07, -0.45);
      else {
        if (rhythm !== "af") v += bump(x, bt - pr, 0.025, 0.15);
        v += bump(x, bt - 0.025, 0.008, -0.1) + bump(x, bt, 0.01, 1.1) + bump(x, bt + 0.025, 0.01, -0.25) + bump(x, bt + 0.3, 0.05, 0.3);
      }
      out[k] += v;
    }
  });
  const phase = r() * 6;
  for (let k = 0; k < n; k++) {
    const x = k / FS;
    out[k] += (r() - 0.5) * 0.03 + 0.05 * Math.sin(2 * Math.PI * 0.3 * x + phase);
    if (rhythm === "af") out[k] += 0.04 * Math.sin(2 * Math.PI * 6 * x + phase) + (r() - 0.5) * 0.03;
  }
  return out.map(v => Math.round(v * 1000) / 1000);
}

// Ищем зубцы R (самые высокие пики) и считаем пульс
export function rPeaks(samples: number[], fs: number) {
  let max = -Infinity;
  for (const v of samples) if (v > max) max = v;
  const thr = max * 0.6, gap = Math.round(0.25 * fs), peaks: number[] = [];
  for (let i = 1; i < samples.length - 1; i++) {
    if (samples[i] > thr && samples[i] >= samples[i - 1] && samples[i] >= samples[i + 1]) {
      const last = peaks[peaks.length - 1];
      if (last !== undefined && i - last < gap) { if (samples[i] > samples[last]) peaks[peaks.length - 1] = i; }
      else peaks.push(i);
    }
  }
  return peaks;
}

export type AiResult = {
  ok: boolean; hr: number | null;
  findings: { code: string; label: string; confidence: number; startMs: number | null; endMs: number | null }[];
};

export function analyze(samples: number[], fs: number): AiResult {
  let min = Infinity, max = -Infinity;
  for (const v of samples) { if (v < min) min = v; if (v > max) max = v; }
  const peaks = rPeaks(samples, fs);
  if (max - min < 0.3 || peaks.length < 3) return { ok: false, hr: null, findings: [] };

  const rr = peaks.slice(1).map((p, i) => (p - peaks[i]) / fs);
  const mean = rr.reduce((a, b) => a + b, 0) / rr.length;
  const sd = Math.sqrt(rr.reduce((a, b) => a + (b - mean) ** 2, 0) / rr.length);
  const hr = Math.round(60 / mean);
  const ms = (i: number) => Math.round((i / fs) * 1000);
  const findings: AiResult["findings"] = [];

  // Экстрасистола: короткий интервал перед ударом и длинная пауза после
  const sorted = [...rr].sort((a, b) => a - b), median = sorted[Math.floor(sorted.length / 2)];
  const pvcs: number[] = [];
  for (let i = 1; i < peaks.length - 1; i++) {
    if (rr[i - 1] < median * 0.85 && rr[i] > median * 1.1) pvcs.push(i);
  }
  // Неравномерность считаем без интервалов вокруг экстрасистол: иначе они сами дают «неровный» ритм
  const near = new Set(pvcs.flatMap(i => [i - 1, i]));
  const clean = rr.filter((_, k) => !near.has(k));
  const cMean = clean.reduce((a, b) => a + b, 0) / (clean.length || 1);
  const cSd = Math.sqrt(clean.reduce((a, b) => a + (b - cMean) ** 2, 0) / (clean.length || 1));
  const irregular = sd / mean > 0.12 && (clean.length < 3 || cSd / cMean > 0.1);

  if (irregular) findings.push({ code: "AF", label: "Фибрилляция предсердий", confidence: 0.86, startMs: 0, endMs: ms(samples.length) });
  else if (hr > 100) findings.push({ code: "TACHY", label: "Синусовая тахикардия", confidence: 0.9, startMs: null, endMs: null });
  else if (hr < 60) findings.push({ code: "BRADY", label: "Синусовая брадикардия", confidence: 0.88, startMs: null, endMs: null });
  else findings.push({ code: "SINUS", label: "Синусовый ритм", confidence: 0.95, startMs: null, endMs: null });

  if (!irregular) for (const i of pvcs) {
    findings.push({ code: "PVC", label: "Желудочковая экстрасистола", confidence: 0.78, startMs: ms(peaks[i] - fs * 0.1), endMs: ms(peaks[i] + fs * 0.4) });
  }
  return { ok: true, hr, findings };
}

// Разбор загруженного файла: CSV (одно число в строке или через запятую/точку с запятой) или JSON-массив
export function parseSignal(text: string): { samples?: number[]; error?: string } {
  const trimmed = text.trim().replace(/^﻿/, "");
  let parts: unknown[];
  if (trimmed.startsWith("[")) {
    try { parts = JSON.parse(trimmed); } catch { return { error: "Файл JSON повреждён" }; }
    if (!Array.isArray(parts)) return { error: "В JSON ожидается массив чисел" };
  } else {
    parts = trimmed.split(/[\s,;]+/).filter(Boolean);
  }
  const samples = parts.map(p => Number(p));
  if (samples.some(v => !Number.isFinite(v))) return { error: "В файле есть значения, которые не являются числами" };
  if (samples.length < 2 * FS) return { error: `Слишком короткая запись: нужно минимум ${2 * FS} точек (2 секунды)` };
  if (samples.length > 60 * FS) return { error: `Слишком длинная запись: максимум ${60 * FS} точек (60 секунд)` };
  if (samples.some(v => Math.abs(v) > 10)) return { error: "Значения вне диапазона ±10 мВ — проверьте единицы измерения" };
  return { samples };
}
