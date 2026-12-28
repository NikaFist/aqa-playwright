#!/usr/bin/env python3
"""Собирает теорию и тренажёр вопросов курса для iPhone в папку _iphone/.
Запуск: python3 _собрать-iphone.py
Потом папку _iphone перетащить на app.netlify.com/drop (первый раз)
или во вкладку Deploys своего сайта (следующие разы — ссылка не меняется).
Шифрования нет: в курсе ничего личного."""
import json, os, re, shutil

ROOT = os.path.dirname(os.path.abspath(__file__))
TEMY = os.environ.get("AQA_TEMY") or os.path.join(ROOT, "temy")  # AQA_TEMY / AQA_OUT — только для проверки сборки на копии
OUT = os.environ.get("AQA_OUT") or os.path.join(ROOT, "_iphone")
ACCENT = "#0f766e"
# слой курса по номеру темы (для подписи в тренажёре)
LAYERS = [(3, "слой 1"), (6, "слой 2"), (10, "слой 3"), (19, "слой 4"), (22, "слой 5"), (23, "слой 4"), (24, "слой 4"), (25, "слой 4"), (26, "слой 4"), (27, "слой 5"), (29, "слой 4")]



def plain(text):
    """Эталонный ответ простым текстом: без markdown и html."""
    text = re.sub(r"<.*?>", "", text)
    text = re.sub(r"\*\*(.+?)\*\*", r"\1", text)
    text = re.sub(r"`(.+?)`", r"\1", text)
    text = re.sub(r"\[(.+?)\]\(.*?\)", r"\1", text)
    return re.sub(r"\n{3,}", "\n\n", text).strip()


def layer(folder):
    n = int(folder[:2])
    return next(name for last, name in LAYERS if n <= last)


def section(md, title):
    """Текст раздела «## title…» до следующего заголовка «## » (заголовки внутри ``` не считаются)."""
    lines, out, inside, fence = md.split("\n"), None, False, False
    for line in lines:
        if line.lstrip().startswith("```"):
            fence = not fence
        if not fence and line.startswith("## "):
            if inside:
                break
            inside = line[3:].strip().startswith(title)
            if inside:
                out = []
            continue
        if inside:
            out.append(line)
    return None if out is None else "\n".join(out)


cards, topics, theory = [], [], []
for folder in sorted(os.listdir(TEMY)):
    path = os.path.join(TEMY, folder)
    if not os.path.isdir(path) or not folder[:2].isdigit():
        continue
    files = []
    for name in ("Теория.md", "Практика.md"):
        p = os.path.join(path, name)
        if os.path.exists(p):
            files.append({"name": name[:-3], "md": open(p, encoding="utf-8").read()})
    if not files:
        continue
    theory.append({"t": folder, "files": files})
    md = files[0]["md"]
    # «🧠 Проверь себя» — обычная колода; «🇬🇧 English: на собеседовании» — отдельная колода (en: true).
    # Каждый раздел берётся только до следующего «## », поэтому разделы не смешиваются, в каком бы порядке ни шли
    for title, en in (("🧠 Проверь себя", False), ("🇬🇧 English", True)):
        sec = section(md, title)
        if sec is None:
            continue
        if not en:
            topics.append({"t": folder, "b": layer(folder)})
        for i, (q, a) in enumerate(re.findall(r"<summary>(.*?)</summary>(.*?)</details>", sec, re.S)):
            q = re.sub(r"<b>\s*\d+\.\s*</b>\s*", "", q)
            card = {"id": f"{folder}#{'en' if en else ''}{i}", "t": folder, "q": plain(q), "a": plain(a)}
            if en:
                card["en"] = True
            cards.append(card)


# практические задания: «## Задание N» и «## 🏥 На большом приложении» из Практика.md
tasks = []
for t in theory:
    prac = next((f["md"] for f in t["files"] if f["name"] == "Практика"), None)
    if not prac:
        continue
    parts = re.split(r"(?m)^## ", prac)
    intro = re.sub(r"(?m)^# .*\n", "", parts[0]).strip()
    for sec in parts[1:]:
        title, _, body = sec.partition("\n")
        if not (title.startswith("Задание") or title.startswith("🏥")):
            continue
        hints, sol = [], []
        for summ, inner in re.findall(r"<details>\s*<summary>(.*?)</summary>(.*?)</details>", body, re.S):
            (sol if re.search(r"Решение|Пример|Разбор", summ) else hints).append(inner.strip())
        body = re.sub(r"<details>.*?</details>", "", body, flags=re.S).strip()
        tasks.append({"id": f"{t['t'][:2]}/{title.strip()}", "topic": t["t"], "title": title.strip(),
                      "intro": intro, "body": body, "hints": hints, "solution": "\n\n".join(sol)})

MEDBOOK = os.path.join(ROOT, "medbook")
APP = {"pw": "1.61",
       "readme": open(os.path.join(MEDBOOK, "README.md"), encoding="utf-8").read(),
       "openapi": open(os.path.join(MEDBOOK, "server", "openapi.yaml"), encoding="utf-8").read()}


# ---- игра (ИГРА.md): официальные очки из igra.json + значки + трофеи (без спойлеров) ----
def read_json(path, default):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except FileNotFoundError:
        return default


RANKS = [{"icon": "🌱", "name": "Стажёр", "xp": 0}, {"icon": "🔍", "name": "Младший автоматизатор", "xp": 500},
         {"icon": "🧪", "name": "Junior AQA", "xp": 1500}, {"icon": "⚙️", "name": "Junior+ AQA", "xp": 3500},
         {"icon": "🚀", "name": "Middle AQA", "xp": 6000}, {"icon": "👑", "name": "Архитектор тестов", "xp": 9000}]
BOSSES = [
    {"n": 1, "name": "Привратник", "icon": "🛡️", "topics": ["01", "02", "03"], "after": "01–03", "goal": "Запустить MedBook тремя способами и объяснить, что происходит при клике «Войти»"},
    {"n": 2, "name": "Повелитель терминала", "icon": "⌨️", "topics": ["04", "05", "06"], "after": "04–06", "goal": "Без подсказок: Git-репозиторий и маленькая программа на TypeScript"},
    {"n": 3, "name": "Первый смоук", "icon": "💨", "topics": ["07", "08", "09", "10"], "after": "07–10", "goal": "Смоук-набор на запись к врачу с нуля"},
    {"n": 4, "name": "Фреймворк", "icon": "🏗️", "topics": ["11", "12", "13", "14", "15", "16", "17"], "after": "11–17", "goal": "Свой мини-фреймворк: Page Object, вход под ролями, API, моки, отчёт"},
    {"n": 5, "name": "Конвейер", "icon": "☁️", "topics": ["23", "18", "19"], "after": "23, 18, 19", "goal": "Тесты сами гоняются в GitHub Actions на каждый пуш"},
    {"n": 6, "name": "Кардио-отделение", "icon": "❤️", "topics": ["22", "24"], "after": "22, 24", "goal": "Стратегия и критичный набор для кардио-отделения"},
    {"n": 7, "name": "Распад монолита", "icon": "🧩", "topics": ["26", "25"], "after": "26, 25", "goal": "Одни тесты на монолите и микросервисах + падение сервиса"},
    {"n": 8, "name": "Финальный босс: собеседование", "icon": "👑", "topics": ["20", "21"], "after": "20, 21", "goal": "Пробное собеседование на Middle AQA с Claude"},
]
igra = read_json(os.path.join(ROOT, "igra.json"), {})
journal = igra.get("journal", [])
topics_done = [str(t).zfill(2) for t in igra.get("topics_done", [])]
bugs_found = set(igra.get("bugs_found", []))
trophies = None
data = read_json(os.path.join(ROOT, "СПОЙЛЕРЫ", "трофеи.json"), None)  # в публичной копии репо его нет
if data:
    # в телефон — только загадка; название — только у найденных; описание и место бага не попадают никогда
    trophies = [{"riddle": t["riddle"], "name": t["name"] if t["id"] in bugs_found else ""} for t in data["trophies"]]
pool = [c for c in cards if c["t"][:2] in topics_done] or [c for c in cards if c["t"].startswith("01")]
GAME = {
    "ranks": RANKS, "bosses": BOSSES, "trophies": trophies,
    "badges": read_json(os.path.join(ROOT, "_игра-значки.json"), {"badges": []})["badges"],
    "rewards": [{k: r.get(k) for k in ("when", "rank_xp", "boss", "text")} for r in igra.get("rewards", [])] or [
        {"when": "Звание «Младший автоматизатор»", "rank_xp": 500, "text": ""}, {"when": "Босс 3: первый смоук", "boss": 3, "text": ""},
        {"when": "Звание «Junior AQA»", "rank_xp": 1500, "text": ""}, {"when": "Босс 5: тесты в CI", "boss": 5, "text": ""},
        {"when": "Звание «Middle AQA»", "rank_xp": 6000, "text": ""}, {"when": "Финальный босс", "boss": 8, "text": ""}],
    "official": {"xp": sum(int(j.get("xp", 0)) for j in journal), "journal": journal[-8:][::-1], "topics": topics_done,
                 "bosses": [int(b) for b in igra.get("bosses_won", [])], "bugs": sorted(bugs_found),
                 "achievements": igra.get("achievements", [])},
    "cards": pool,
    "poolNote": "Вопросы — из пройденных тем." if any(c["t"][:2] in topics_done for c in cards) else "Пока ни одна тема не отмечена пройденной — вопросы из темы 01.",
    "built": __import__("datetime").date.today().strftime("%d.%m.%Y"),
}
GAME_CORE = "<script>\n" + open(os.path.join(ROOT, "_игра-ядро.js"), encoding="utf-8").read() + "\n</script>\n"


def js(data):
    """JSON внутрь <script>: без </script> в тексте."""
    return json.dumps(data, ensure_ascii=False).replace("</", "<\\/")


def head(title):
    return f"""<!doctype html>
<html lang="ru"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>{title}</title>
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="AQA">
<meta name="apple-mobile-web-app-status-bar-style" content="default">
<meta name="robots" content="noindex">
<meta name="theme-color" content="{ACCENT}">
<link rel="manifest" href="manifest.webmanifest">
<link rel="apple-touch-icon" href="icon-180.png">
"""


NAV_CSS = """<style>
.appnav { display: flex; gap: 6px; max-width: 720px; margin: 0 auto; padding: max(10px, env(safe-area-inset-top, 0px)) max(16px, env(safe-area-inset-right, 0px)) 0 max(16px, env(safe-area-inset-left, 0px)) }
.appnav a { flex: 1 1 0; min-width: 0; display: flex; flex-direction: column; align-items: center; gap: 1px; padding: 6px 2px; border-radius: 10px; border: 1px solid var(--line); background: var(--surface); color: var(--ink); text-decoration: none; font-weight: 600; font-size: 13px; line-height: 1.2; white-space: nowrap }
.appnav a span:first-child { font-size: 18px; line-height: 1.2 }
.appnav a[aria-current] { background: var(--accent); color: var(--accent-ink); border-color: var(--accent) }
</style>
<script>if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js");</script>
"""


def nav(current):
    # 4 вкладки на ширине iPhone (~393px): значок сверху, короткая подпись снизу
    links = [("theory.html", "📖", "Темы"), ("./", "🎯", "Вопросы"), ("practice.html", "🛠", "Практика"), ("game.html", "🏆", "Игра")]
    return '<nav class="appnav">' + "".join(
        f'<a href="{href}"{" aria-current=page" if href == current else ""}><span aria-hidden="true">{ico}</span><span>{label}</span></a>'
        for href, ico, label in links) + "</nav>\n"


# страница теории — та же, что в «Собеседовании», но данные просто из theory.json
import importlib.util
spec = importlib.util.spec_from_file_location("sob", os.path.join(ROOT, "..", "Собеседование-2026", "_собрать-iphone.py"))
sob_src = open(spec.origin, encoding="utf-8").read()
THEORY_PAGE = re.search(r'THEORY_PAGE = """(.*?)"""', sob_src, re.S).group(1)
THEORY_PAGE = THEORY_PAGE.replace('aria-label="Компетенция"', 'aria-label="Тема"')
UNLOCK = '<script>window.unlock = () => fetch("theory.json").then(r => r.json());</script>\n'

page = open(os.path.join(ROOT, "_тренажёр-шаблон.html"), encoding="utf-8").read()
page = page.replace("__CARDS__", json.dumps(cards, ensure_ascii=False)).replace("__TOPICS__", json.dumps(topics, ensure_ascii=False))
page = page.replace("<title>Тренажёр автоматизации</title>", "")
STYLE = re.search(r"<style>.*?</style>", page, re.S).group(0)
marked = open(os.path.join(ROOT, "_marked.min.js"), encoding="utf-8").read()

MANIFEST = {
    "name": "Автоматизация: Playwright", "short_name": "AQA", "lang": "ru",
    "start_url": "theory.html", "scope": "./", "display": "standalone",
    "background_color": "#eef2f0", "theme_color": ACCENT,
    "icons": [{"src": "icon-180.png", "sizes": "180x180", "type": "image/png"},
              {"src": "icon-512.png", "sizes": "512x512", "type": "image/png"}],
}
SW = """const CACHE = "aqa";
const FILES = ["./", "theory.html", "practice.html", "game.html", "theory.json", "manifest.webmanifest", "icon-180.png", "icon-512.png"];
self.addEventListener("install", e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES))); self.skipWaiting() });
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", e => {
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(fetch(e.request)
    .then(r => { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return r })
    .catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match("theory.html"))));
});
"""


def icon(size, path):
    from PIL import Image, ImageDraw, ImageFont
    img = Image.new("RGB", (size, size), ACCENT)
    font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", size // 4)
    ImageDraw.Draw(img).text((size / 2, size / 2), "AQA", font=font, fill="white", anchor="mm")
    img.save(path)


def write(name, content):
    with open(os.path.join(OUT, name), "w", encoding="utf-8") as f:
        f.write(content)


shutil.rmtree(OUT, ignore_errors=True)
os.makedirs(OUT)
write("index.html", head("Тренажёр автоматизации") + NAV_CSS + GAME_CORE + "</head><body>\n" + nav("./") + page + "\n</body></html>\n")
write("theory.html", head("Автоматизация: темы") + UNLOCK + STYLE + "\n" + NAV_CSS + "</head><body>\n"
      + nav("theory.html") + THEORY_PAGE.replace("__MARKED__", marked) + "\n</body></html>\n")
practice = open(os.path.join(ROOT, "_практика-шаблон.html"), encoding="utf-8").read()
practice = practice.replace("__TASKS__", js(tasks)).replace("__APP__", js(APP)).replace("__MARKED__", marked)
write("practice.html", head("Автоматизация: практика") + STYLE + "\n" + NAV_CSS + "</head><body>\n"
      + nav("practice.html") + practice + "\n</body></html>\n")
game = open(os.path.join(ROOT, "_игра-шаблон.html"), encoding="utf-8").read().replace("__GAME__", js(GAME))
write("game.html", head("Автоматизация: игра") + STYLE + "\n" + NAV_CSS + GAME_CORE + "</head><body>\n" + nav("game.html") + game + "\n</body></html>\n")
write("theory.json", json.dumps({"topics": theory, "paths": {}, "images": {}}, ensure_ascii=False))
write("manifest.webmanifest", json.dumps(MANIFEST, ensure_ascii=False, indent=1))
write("sw.js", SW)
icon(180, os.path.join(OUT, "icon-180.png"))
icon(512, os.path.join(OUT, "icon-512.png"))
# проверка: в телефоне нет текста из спойлеров (описание багов и названия ненайденных трофеев)
leaks = []
for spoiler in ("баги.md", "баги-микросервисы.md", "баги-агент.md", "баги-уязвимости.md"):
    p = os.path.join(ROOT, "СПОЙЛЕРЫ", spoiler)
    if os.path.exists(p):
        for row in re.findall(r"(?m)^\|\s*\d+\s*\|(.*)\|\s*$", open(p, encoding="utf-8").read()):
            leaks += [c.strip() for c in row.split("|")[1:3] if len(c.strip()) > 25]  # колонки «Баг» и «Чем ловится»
data = read_json(os.path.join(ROOT, "СПОЙЛЕРЫ", "трофеи.json"), {"trophies": []})
leaks += [t["name"] for t in data["trophies"] if t["id"] not in bugs_found]
game_html = open(os.path.join(OUT, "game.html"), encoding="utf-8").read()
found = [x for x in leaks if x in game_html]
if found:
    shutil.rmtree(OUT)
    raise SystemExit("СТОП: в game.html попал спойлер: " + found[0])
size = sum(os.path.getsize(os.path.join(OUT, f)) for f in os.listdir(OUT)) / 1e6
n_en = sum(1 for c in cards if c.get("en"))
print(f"Готово: {OUT} ({size:.1f} МБ, {len(theory)} тем, {len(cards) - n_en} вопросов + {n_en} English, {len(tasks)} заданий практики)")
