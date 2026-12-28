#!/usr/bin/env python3
"""Собирает курс для iPhone (и браузера на компьютере) в папку _iphone/ — один квест.
Запуск: python3 _собрать-iphone.py
Потом папку _iphone перетащить на app.netlify.com/drop (первый раз)
или во вкладку Deploys своего сайта (следующие разы — ссылка не меняется).

Что получается:
  index.html  — карта квеста: главы (= темы) в порядке прохождения, внутри шаги
                (задача → теория по разделам → «Проверь себя» → практика → English → итог), боссы между блоками.
                Шапка: звание, XP, огонёк; рюкзак (значки, трофеи, награды, синхронизация, побочный квест);
                справочник (поиск, повторение).
  quest.json  — тексты глав и боссов (страница загружает его сама).
  trainer.html — режим собеседования: интервьюер с голосом и наводящими вопросами (Gemini).
  theory.html / practice.html / game.html — старые адреса, перенаправляют на карту.
Шифрования нет: в курсе ничего личного."""
import datetime, hashlib, json, os, re, shutil

ROOT = os.path.dirname(os.path.abspath(__file__))
TEMY = os.environ.get("AQA_TEMY") or os.path.join(ROOT, "temy")  # AQA_TEMY / AQA_OUT — только для проверки сборки на копии
OUT = os.environ.get("AQA_OUT") or os.path.join(ROOT, "_iphone")
ACCENT = "#0f766e"
# слой курса по номеру темы (для подписи в тренажёре)
LAYERS = [(3, "слой 1"), (6, "слой 2"), (10, "слой 3"), (19, "слой 4"), (22, "слой 5"), (23, "слой 4"), (24, "слой 4"), (25, "слой 4"), (26, "слой 4"), (27, "слой 5"), (29, "слой 4")]
# порядок прохождения — план по неделям в README.md (не по номерам)
ORDER = ["01", "02", "03", "04", "05", "06", "07", "08", "09", "10", "11", "12", "13", "14", "29", "15", "16", "17",
         "23", "18", "28", "19", "22", "24", "26", "25", "20", "27", "21"]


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


def sections(md):
    """[(заголовок или None для текста до первого «## », текст)] — заголовки внутри ``` не считаются."""
    out, fence = [[None, []]], False
    for line in md.split("\n"):
        if line.lstrip().startswith("```"):
            fence = not fence
        if not fence and line.startswith("## "):
            out.append([line[3:].strip(), []])
            continue
        out[-1][1].append(line)
    return [(t, "\n".join(b).strip()) for t, b in out]


def section(md, title):
    """Текст раздела «## title…» (None — нет такого раздела)."""
    return next((body for t, body in sections(md) if t and t.startswith(title)), None)


QA = re.compile(r"<details>\s*<summary>(.*?)</summary>(.*?)</details>", re.S)


def qa(sec):
    """Пары (вопрос, ответ markdown) из <details> раздела."""
    return [(re.sub(r"<b>\s*\d+\.\s*</b>\s*", "", q).strip(), a.strip()) for q, a in QA.findall(sec)]


def sid(n, kind, title):
    """Постоянный id шага: не зависит от порядка разделов, только от главы, вида и заголовка."""
    return f"{n}.{kind}.{hashlib.md5(title.encode('utf-8')).hexdigest()[:6]}"


# ---- темы → карточки тренажёра, задания практики, главы квеста ----
cards, topics, tasks, chapters = [], [], [], {}
for folder in sorted(os.listdir(TEMY)):
    path = os.path.join(TEMY, folder)
    if not os.path.isdir(path) or not folder[:2].isdigit():
        continue
    read = lambda name: open(os.path.join(path, name), encoding="utf-8").read() if os.path.exists(os.path.join(path, name)) else ""
    theory_md, prac_md = read("Теория.md"), read("Практика.md")
    if not theory_md:
        continue
    n = folder[:2]
    # «🧠 Проверь себя» — обычная колода; «🇬🇧 English: на собеседовании» — отдельная колода (en: true).
    # id карточек — как в старом тренажёре («папка#i», «папка#enI»): так сохраняются отметки «знала».
    deck = {}
    for title, en in (("🧠 Проверь себя", False), ("🇬🇧 English", True)):
        sec = section(theory_md, title)
        if sec is None:
            continue
        if not en:
            topics.append({"t": folder, "b": layer(folder)})
        deck[en] = []
        for i, (q, a) in enumerate(qa(sec)):
            card = {"id": f"{folder}#{'en' if en else ''}{i}", "t": folder, "q": plain(q), "a": plain(a)}
            if en:
                card["en"] = True
            cards.append(card)
            deck[en].append({"id": card["id"], "q": plain(q), "a": a})

    parts = sections(theory_md)
    h1 = re.search(r"(?m)^# (.*)$", parts[0][1])
    title = re.sub(r"^\d+\.\s*", "", h1.group(1)).strip() if h1 else folder[3:]
    steps = []
    story = re.sub(r"(?m)^# .*\n?", "", parts[0][1]).strip()
    who = re.search(r"📜\s*\*\*(Задача от [^*,]+)", story)
    steps.append({"id": sid(n, "story", "story"), "k": "story", "title": "📜 " + (who.group(1) if who else "Задача"), "md": story})
    en_sec = None
    for t, body in parts[1:]:
        if t.startswith("🧠"):
            continue
        if t.startswith("🇬🇧"):
            en_sec = body
            continue
        bonus = t.startswith("Под капотом")
        steps.append({"id": sid(n, "th", t), "k": "bonus" if bonus else "th", "title": t, "md": body, **({"opt": True} if bonus else {})})
    for i, c in enumerate(deck.get(False, [])):
        steps.append({"id": sid(n, "q", c["id"]), "k": "q", "title": f"Вопрос {i + 1}", "q": c["q"], "a": c["a"], "card": c["id"]})

    # практика: вводная «Перед началом» + задания «## Задание N» и «## 🏥 На большом приложении»
    if prac_md:
        pparts = sections(prac_md)
        intro = re.sub(r"(?m)^# .*\n?", "", pparts[0][1]).strip()
        if intro:
            steps.append({"id": sid(n, "prep", "prep"), "k": "prep", "title": "🧰 Перед практикой", "md": intro})
        for t, body in pparts[1:]:
            hints, sol = [], []
            for summ, inner in QA.findall(body):
                (sol if re.search(r"Решение|Пример|Разбор", summ) else hints).append(inner.strip())
            body = re.sub(r"<details>.*?</details>", "", body, flags=re.S).strip()
            where = re.search(r"(?m)^\*\*Где:\*\*\s*(.*)$", body)
            if where:
                body = (body[:where.start()] + body[where.end():]).strip()
            task = {"id": f"{n}/{t}", "topic": folder, "title": t, "intro": intro, "body": body,
                    "where": where.group(1).strip() if where else "", "hints": hints, "solution": "\n\n".join(sol)}
            tasks.append(task)
            steps.append({"id": sid(n, "task", t), "k": "task", "title": t, "task": task["id"], "where": task["where"], "md": body,
                          "hints": hints, "solution": task["solution"], **({"opt": True} if "★" in t else {})})
    if en_sec is not None:
        en_sec = re.sub(r"(?m)^> 🏁.*\n?", "", en_sec)
        vocab = re.split(r"<details>", en_sec)[0].strip()
        steps.append({"id": sid(n, "en", "en"), "k": "en", "title": "🇬🇧 English: на собеседовании", "md": vocab, "cards": deck.get(True, [])})
    steps.append({"id": sid(n, "end", "end"), "k": "end", "title": "🏁 Глава пройдена"})
    chapters[n] = {"n": n, "folder": folder, "title": title, "steps": steps}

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
# темы боссов — как в таблице ИГРА.md; босс стоит на карте после последней темы блока
BOSSES = [
    {"n": 1, "name": "Привратник", "icon": "🛡️", "topics": ["01", "02", "03"], "after": "01–03", "goal": "Запустить MedBook тремя способами и объяснить, что происходит при клике «Войти»"},
    {"n": 2, "name": "Повелитель терминала", "icon": "⌨️", "topics": ["04", "05", "06"], "after": "04–06", "goal": "Без подсказок: Git-репозиторий и маленькая программа на TypeScript"},
    {"n": 3, "name": "Первый смоук", "icon": "💨", "topics": ["07", "08", "09", "10"], "after": "07–10", "goal": "Смоук-набор на запись к врачу с нуля"},
    {"n": 4, "name": "Фреймворк", "icon": "🏗️", "topics": ["11", "12", "13", "14", "29", "15", "16", "17"], "after": "11–17, 29", "goal": "Свой мини-фреймворк: Page Object, вход под ролями, API, моки, отчёт"},
    {"n": 5, "name": "Конвейер", "icon": "☁️", "topics": ["23", "18", "28", "19"], "after": "23, 18, 28, 19", "goal": "Тесты сами гоняются в GitHub Actions на каждый пуш"},
    {"n": 6, "name": "Кардио-отделение", "icon": "❤️", "topics": ["22", "24"], "after": "22, 24", "goal": "Стратегия и критичный набор для кардио-отделения"},
    {"n": 7, "name": "Распад монолита", "icon": "🧩", "topics": ["26", "25"], "after": "26, 25", "goal": "Одни тесты на монолите и микросервисах + падение сервиса"},
    {"n": 8, "name": "Финальный босс: собеседование", "icon": "👑", "topics": ["20", "27", "21"], "after": "20, 27, 21", "goal": "Пробное собеседование на Middle AQA с Claude"},
]
for b in BOSSES:
    b["at"] = b["topics"][-1]  # после какой главы стоит на карте
boss_md = {}
for name in sorted(os.listdir(os.path.join(ROOT, "bossy"))):
    m = re.match(r"(\d+)\s", name)
    if m and name.endswith(".md"):
        boss_md[int(m.group(1))] = re.sub(r"(?m)^# .*\n?", "", open(os.path.join(ROOT, "bossy", name), encoding="utf-8").read()).strip()

igra = read_json(os.path.join(ROOT, "igra.json"), {})
journal = igra.get("journal", [])
topics_done = [str(t).zfill(2) for t in igra.get("topics_done", [])]
bugs_found = set(igra.get("bugs_found", []))
trophies = None
data = read_json(os.path.join(ROOT, "СПОЙЛЕРЫ", "трофеи.json"), None)  # в публичной копии репо его нет
if data:
    # в телефон — только загадка; название — только у найденных; описание и место бага не попадают никогда
    trophies = [{"riddle": t["riddle"], "name": t["name"] if t["id"] in bugs_found else ""} for t in data["trophies"]]
BUILT = datetime.datetime.now()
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
    "order": [n for n in ORDER if n in chapters] + [n for n in sorted(chapters) if n not in ORDER],
    "built": BUILT.strftime("%d.%m.%Y"), "v": BUILT.strftime("%Y%m%d%H%M%S"),
}
QUEST = {"chapters": [chapters[n] for n in GAME["order"]], "bosses": {str(k): v for k, v in boss_md.items()}, "app": APP}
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
<script>if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js");</script>
"""


trainer = open(os.path.join(ROOT, "_тренажёр-шаблон.html"), encoding="utf-8").read()
trainer = trainer.replace("__CARDS__", json.dumps(cards, ensure_ascii=False)).replace("__TOPICS__", json.dumps(topics, ensure_ascii=False))
trainer = trainer.replace("<title>Тренажёр автоматизации</title>", "")
STYLE = re.search(r"<style>.*?</style>", trainer, re.S).group(0)
FONTS = "\n".join(l for l in trainer.split("\n") if "fonts.g" in l)
marked = open(os.path.join(ROOT, "_marked.min.js"), encoding="utf-8").read()
BACK = ('<style>.backlink{display:block;max-width:720px;margin:0 auto;padding:max(12px,env(safe-area-inset-top,0px)) 16px 0;'
        'color:var(--accent);font-weight:600;text-decoration:none}</style>\n<a class="backlink" href="./#review">← К квесту</a>\n')

MANIFEST = {
    "name": "Автоматизация: Playwright", "short_name": "AQA", "lang": "ru",
    "start_url": "./", "scope": "./", "display": "standalone",
    "background_color": "#eef2f0", "theme_color": ACCENT,
    "icons": [{"src": "icon-180.png", "sizes": "180x180", "type": "image/png"},
              {"src": "icon-512.png", "sizes": "512x512", "type": "image/png"}],
}
SW = """const CACHE = "aqa-quest-%s";
const FILES = ["./", "quest.json", "trainer.html", "theory.html", "practice.html", "game.html", "manifest.webmanifest", "icon-180.png", "icon-512.png"];
self.addEventListener("install", e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES))); self.skipWaiting() });
self.addEventListener("activate", e => e.waitUntil(caches.keys()
  .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener("fetch", e => {
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(fetch(e.request)
    .then(r => { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return r })
    .catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match("./"))));
});
""" % GAME["v"]


def redirect(to):
    """Старый адрес (закладка, ярлык «Домой» со старым start_url) → карта квеста."""
    return (head("AQA") + f'<meta http-equiv="refresh" content="0; url=./{to}">\n'
            f'<script>location.replace("./{to}")</script>\n</head><body><p><a href="./{to}">Открыть курс</a></p></body></html>\n')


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
quest = open(os.path.join(ROOT, "_квест-шаблон.html"), encoding="utf-8").read()
quest = quest.replace("__GAME__", js(GAME)).replace("__MARKED__", marked)
write("index.html", head("AQA: квест") + FONTS + "\n" + STYLE + "\n" + GAME_CORE + "</head><body>\n" + quest + "\n</body></html>\n")
write("trainer.html", head("AQA: собеседование") + GAME_CORE + "</head><body>\n" + BACK + trainer + "\n</body></html>\n")
write("quest.json", json.dumps(QUEST, ensure_ascii=False))
write("theory.html", redirect(""))
write("practice.html", redirect(""))
write("game.html", redirect("#bag"))
write("manifest.webmanifest", json.dumps(MANIFEST, ensure_ascii=False, indent=1))
write("sw.js", SW)
icon(180, os.path.join(OUT, "icon-180.png"))
icon(512, os.path.join(OUT, "icon-512.png"))
# проверка: в телефоне нет текста из спойлеров (описание багов и названия ненайденных трофеев) — во всех файлах сборки
leaks = []
for spoiler in ("баги.md", "баги-микросервисы.md", "баги-агент.md", "баги-уязвимости.md"):
    p = os.path.join(ROOT, "СПОЙЛЕРЫ", spoiler)
    if os.path.exists(p):
        for row in re.findall(r"(?m)^\|\s*\d+\s*\|(.*)\|\s*$", open(p, encoding="utf-8").read()):
            leaks += [c.strip() for c in row.split("|")[1:3] if len(c.strip()) > 25]  # колонки «Баг» и «Чем ловится»
data = read_json(os.path.join(ROOT, "СПОЙЛЕРЫ", "трофеи.json"), {"trophies": []})
leaks += [t["name"] for t in data["trophies"] if t["id"] not in bugs_found]
for name in os.listdir(OUT):
    if name.endswith((".html", ".json", ".js")):
        text = open(os.path.join(OUT, name), encoding="utf-8").read()
        found = [x for x in leaks if x in text]
        if found:
            shutil.rmtree(OUT)
            raise SystemExit(f"СТОП: в {name} попал спойлер: " + found[0])
size = sum(os.path.getsize(os.path.join(OUT, f)) for f in os.listdir(OUT)) / 1e6
n_en = sum(1 for c in cards if c.get("en"))
n_steps = sum(len(c["steps"]) for c in chapters.values())
print(f"Готово: {OUT} ({size:.1f} МБ, {len(chapters)} глав, {n_steps} шагов, {len(cards) - n_en} вопросов + {n_en} English, {len(tasks)} заданий практики)")
