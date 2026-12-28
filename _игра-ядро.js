// Ядро игры для телефона: XP с телефона, огонёк, тост «+5 XP», конфетти, синхронизация через приватный GitHub Gist.
// Вставляется сборкой (_собрать-iphone.py) в index.html (квест) и trainer.html. Официальный XP (igra.json) сюда не входит.
// Состояние в localStorage "game": { v, ev: { id события: xp }, seen: { rank, badges }, steps: [...], skip: [...], forced: [...] }.
// id событий уникальны и одинаковы на всех устройствах, поэтому слияние = объединение, ничего не теряется:
//   k:ДАТА:хеш-вопроса — «знала» в вопросе (+5, раз в день на вопрос); e:… — то же для английского вопроса;
//   m:ДАТА — мини-миссия дня (+10); p:NN:хеш-задания — задание практики отмечено на телефоне (+30, один раз).
// XP за задания (p:) — предварительный: когда Claude отмечает тему пройденной (topics_done), он начисляет задания
// официально, и p:-очки этой темы перестают считаться (setOfficial), чтобы не было двойного счёта.
// steps — пройденные шаги квеста, skip — пропущенные «пока», forced — главы, открытые «всё равно»:
// слияние = объединение множеств, как и для ev.
// Бонус огонька (+20 за каждые 7 дней подряд) не хранится, а считается по датам миссий.
(() => {
  const KEY = "game", FILE = "aqa-igra.json", DESC = "AQA Playwright: прогресс игры (синхронизация телефона и компьютера)";
  const pad = n => String(n).padStart(2, "0");
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` };
  const dayDiff = (a, b) => Math.round((Date.parse(b + "T12:00:00Z") - Date.parse(a + "T12:00:00Z")) / 864e5);
  const lsGet = k => { try { return localStorage.getItem(k) || "" } catch (e) { return "" } };
  const lsSet = (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k) } catch (e) {} };

  function norm(s) {
    s = s && typeof s === "object" ? s : {};
    const ev = {};
    if (s.ev && typeof s.ev === "object") for (const [k, v] of Object.entries(s.ev)) if (/^[kemp]:/.test(k) && Number.isFinite(+v)) ev[k] = +v;
    const seen = s.seen && typeof s.seen === "object" ? s.seen : {};
    const set = a => Array.isArray(a) ? [...new Set(a.filter(x => typeof x === "string" && x.length < 80))] : [];
    return { v: 1, ev, seen: { rank: Math.max(0, +seen.rank || 0), badges: Array.isArray(seen.badges) ? [...new Set(seen.badges.map(String))] : [] },
      steps: set(s.steps), skip: set(s.skip), forced: set(s.forced) };
  }
  // одинаковый текст для одинакового состояния (ключи по порядку) — чтобы понимать, изменилось ли что-то
  function canon(s) {
    s = norm(s);
    const ev = {}; for (const k of Object.keys(s.ev).sort()) ev[k] = s.ev[k];
    return JSON.stringify({ v: 1, ev, seen: { rank: s.seen.rank, badges: [...s.seen.badges].sort() },
      steps: [...s.steps].sort(), skip: [...s.skip].sort(), forced: [...s.forced].sort() });
  }
  function merge(a, b) {
    a = norm(a); b = norm(b);
    return norm({ ev: { ...a.ev, ...b.ev }, seen: { rank: Math.max(a.seen.rank, b.seen.rank), badges: [...a.seen.badges, ...b.seen.badges] },
      steps: [...a.steps, ...b.steps], skip: [...a.skip, ...b.skip], forced: [...a.forced, ...b.forced] });
  }
  const load = () => { try { return norm(JSON.parse(localStorage.getItem(KEY) || "null")) } catch (e) { return norm(null) } };
  let st = load();
  const store = () => lsSet(KEY, canon(st));
  function hash(str) { let h = 5381; for (const c of str) h = (h * 33 ^ c.codePointAt(0)) >>> 0; return h.toString(36) }

  const listeners = [];
  const notify = () => listeners.forEach(f => { try { f() } catch (e) {} });
  function add(id, xp) {
    st = merge(load(), st); // вдруг другая вкладка уже что-то записала
    if (st.ev[id] != null) return false;
    st.ev[id] = xp; store(); notify(); schedule();
    return true;
  }

  // шаги квеста: добавить в множество (steps / skip / forced); несколько сразу — одной записью
  function mark(list, ids) {
    ids = [].concat(ids).filter(Boolean);
    st = merge(load(), st);
    const fresh = ids.filter(id => !st[list].includes(id));
    if (!fresh.length) return false;
    st[list] = [...st[list], ...fresh]; store(); notify(); schedule();
    return true;
  }
  let official = new Set();
  function stats() {
    let xp = 0, knew = 0, knewEn = 0, tasks = 0; const days = [];
    for (const [id, v] of Object.entries(st.ev)) {
      if (id[0] === "p") { if (official.has(id.slice(2, 4))) continue; tasks++ }
      xp += v; if (id[0] === "k" || id[0] === "e") knew++; if (id[0] === "e") knewEn++; if (id[0] === "m") days.push(id.slice(2)) }
    days.sort();
    let run = 0, best = 0, bonus = 0, prev = null;
    for (const d of days) { run = prev && dayDiff(prev, d) === 1 ? run + 1 : 1; if (run % 7 === 0) bonus += 20; best = Math.max(best, run); prev = d }
    const streak = prev && dayDiff(prev, today()) <= 1 ? run : 0;
    return { xp: xp + bonus, bonus, knew, knewEn, tasks, missions: days.length, streak, best, doneToday: days.includes(today()) };
  }

  // ---- тост и конфетти ----
  const css = document.createElement("style");
  css.textContent = `
.g-toast { position: fixed; left: 50%; bottom: max(24px, env(safe-area-inset-bottom, 0px)); transform: translateX(-50%); z-index: 1000;
  background: var(--accent, #0e6a5a); color: var(--accent-ink, #fff); font: 600 16px/1.2 system-ui, sans-serif; padding: 10px 18px;
  white-space: nowrap; border-radius: 999px; box-shadow: 0 6px 20px rgba(0,0,0,.25); pointer-events: none; transition: opacity .3s, transform .3s }
.g-toast.out { opacity: 0; transform: translate(-50%, 8px) }
.g-confetti { position: fixed; inset: 0; pointer-events: none; z-index: 999; overflow: hidden }
.g-confetti i { position: absolute; top: -12px; width: 8px; height: 14px; border-radius: 2px; animation: g-fall linear forwards }
@keyframes g-fall { to { transform: translate(var(--dx), 105vh) rotate(var(--rot)); opacity: .9 } }`;
  document.head.append(css);
  function toast(text) {
    document.querySelectorAll(".g-toast").forEach(x => x.remove()); // новый тост заменяет старый, а не ложится сверху
    const d = document.createElement("div"); d.className = "g-toast"; d.textContent = text; d.setAttribute("role", "status");
    document.body.append(d);
    setTimeout(() => d.classList.add("out"), 1600); setTimeout(() => d.remove(), 2000);
    if (window.GameFx) window.GameFx("toast", text); // звук (квест-шаблон), если есть
  }
  function confetti() {
    if (window.GameFx) window.GameFx("confetti");
    const mc = document.documentElement.classList; // в квесте — своя настройка анимаций (anim/calm), в остальных страницах — как в системе
    if (mc.contains("calm") || (!mc.contains("anim") && matchMedia("(prefers-reduced-motion: reduce)").matches)) return;
    const box = document.createElement("div"); box.className = "g-confetti"; box.setAttribute("aria-hidden", "true");
    const colors = ["#f59e0b", "#ef4444", "#10b981", "#3b82f6", "#a855f7", "#ec4899", "#facc15"];
    for (let i = 0; i < 110; i++) {
      const p = document.createElement("i");
      p.style.left = Math.random() * 100 + "vw";
      p.style.background = colors[i % colors.length];
      p.style.setProperty("--dx", (Math.random() * 160 - 80) + "px");
      p.style.setProperty("--rot", (Math.random() * 1080 - 540) + "deg");
      p.style.animationDuration = (2 + Math.random() * 1.8) + "s";
      p.style.animationDelay = Math.random() * .5 + "s";
      box.append(p);
    }
    document.body.append(box); setTimeout(() => box.remove(), 4500);
  }

  // ---- действия ----
  function knew(cardId) {
    cardId = String(cardId);
    const kind = /#en\d+$/.test(cardId) ? "e" : "k"; // английский вопрос: id вида «01 …#en3»
    if (add(`${kind}:${today()}:${hash(cardId)}`, 5)) toast("+5 XP");
  }
  function taskDone(taskId, n) {
    if (add(`p:${String(n).padStart(2, "0")}:${hash(String(taskId))}`, 30)) { if (!official.has(String(n).padStart(2, "0"))) toast("+30 XP · задание"); return true }
    return false;
  }
  function missionDone() {
    if (!add("m:" + today(), 10)) return false;
    const s = stats();
    toast(s.streak && s.streak % 7 === 0 ? "+10 XP · огонёк " + s.streak + " дней: +20 XP" : "+10 XP · миссия выполнена");
    return true;
  }
  function markSeen(rank, badges) {
    st = merge(load(), merge(st, { seen: { rank, badges } }));
    const before = lsGet(KEY); store(); if (lsGet(KEY) !== before) schedule();
  }

  // ---- синхронизация через приватный gist ----
  const sync = { state: lsGet("gist-token") ? "idle" : "off", text: "", last: lsGet("gist-last") };
  let timer = null, running = false, again = false;
  function setSync(state, text = "") { sync.state = state; sync.text = text; notify() }
  async function gh(path, opts = {}) {
    let r;
    try {
      r = await fetch("https://api.github.com" + path, { ...opts, cache: "no-store", headers: {
        Accept: "application/vnd.github+json", Authorization: "Bearer " + lsGet("gist-token"), "X-GitHub-Api-Version": "2022-11-28",
        ...(opts.body ? { "Content-Type": "application/json" } : {}) } });
    } catch (e) { throw { code: "offline" } }
    if (r.ok) return r.json();
    if (r.status === 401) throw { code: "token", text: "GitHub не принял токен. Проверь, что он скопирован целиком и не просрочен." };
    if ((r.status === 403 || r.status === 429) && r.headers.get("x-ratelimit-remaining") === "0") throw { code: "limit", text: "GitHub просит подождать (слишком много запросов). Попробую позже." };
    if (r.status === 403) throw { code: "scope", text: "У токена нет доступа к gist. Создай токен с правом «Gists: Read and write» (или scope gist) — см. ИГРА.md." };
    if (r.status === 404) throw { code: "404", text: "Не нашла gist или у токена нет доступа к gist." };
    throw { code: "http", text: "GitHub ответил ошибкой " + r.status + ". Попробую позже." };
  }
  async function gistId() {
    if (lsGet("gist-id")) return lsGet("gist-id");
    for (let page = 1; page <= 10; page++) {
      const list = await gh(`/gists?per_page=100&page=${page}`);
      const g = list.find(g => g.description === DESC && g.files && g.files[FILE]);
      if (g) { lsSet("gist-id", g.id); return g.id }
      if (list.length < 100) break;
    }
    const g = await gh("/gists", { method: "POST", body: JSON.stringify({ description: DESC, public: false, files: { [FILE]: { content: canon(st) } } }) });
    lsSet("gist-id", g.id); return g.id;
  }
  async function readRemote(id) {
    const g = await gh("/gists/" + id);
    const f = g.files && g.files[FILE];
    if (!f) return norm(null);
    let text = f.content || "";
    if (f.truncated && f.raw_url) { try { text = await (await fetch(f.raw_url)).text() } catch (e) { throw { code: "offline" } } }
    try { return norm(JSON.parse(text)) } catch (e) { return norm(null) }
  }
  async function syncNow() {
    if (!lsGet("gist-token")) { setSync("off"); return }
    if (running) { again = true; return }
    running = true; setSync("busy");
    try {
      let id = await gistId(), remote;
      try { remote = await readRemote(id) }
      catch (e) { if (e.code !== "404") throw e; lsSet("gist-id", ""); id = await gistId(); remote = await readRemote(id) } // gist удалили — создаём заново
      const before = canon(st);
      st = merge(merge(remote, load()), st);
      store();
      const merged = canon(st);
      if (merged !== canon(remote)) await gh("/gists/" + id, { method: "PATCH", body: JSON.stringify({ files: { [FILE]: { content: merged } } }) });
      sync.last = new Date().toISOString(); lsSet("gist-last", sync.last);
      setSync("ok");
      if (merged !== before) notify();
    } catch (e) {
      setSync("err", e.code === "offline" ? "Нет связи с GitHub. Прогресс сохранён на этом устройстве, синхронизирую, когда появится сеть."
        : e.text || "Не получилось синхронизировать: " + (e.message || e.code || e));
    } finally { running = false; if (again) { again = false; schedule() } }
  }
  function schedule() { if (!lsGet("gist-token")) return; clearTimeout(timer); timer = setTimeout(syncNow, 2000) }
  async function connect(token) {
    token = String(token || "").trim();
    if (!token) { setSync("err", "Вставь токен GitHub."); return }
    lsSet("gist-token", token); lsSet("gist-id", "");
    await syncNow();
  }
  function disconnect() { lsSet("gist-token", ""); lsSet("gist-id", ""); lsSet("gist-last", ""); clearTimeout(timer); sync.last = ""; setSync("off") }

  addEventListener("online", schedule);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") { st = merge(load(), st); notify(); schedule() } });
  addEventListener("storage", e => { if (e.key === KEY) { st = merge(load(), st); notify() } });
  if (lsGet("gist-token")) setTimeout(syncNow, 300);

  window.Game = { today, dayDiff, hash, stats, knew, missionDone, taskDone, markSeen, seen: () => st.seen, toast, confetti,
    ev: () => st.ev, state: () => st, setOfficial: list => { official = new Set(list) },
    done: id => st.steps.includes(id), skipped: id => st.skip.includes(id), forced: n => st.forced.includes(n),
    markDone: ids => mark("steps", ids), markSkip: ids => mark("skip", ids), force: n => mark("forced", n),
    sync, syncNow, connect, disconnect, connected: () => !!lsGet("gist-token"), on: f => listeners.push(f), _merge: merge, _canon: canon };
})();
