#!/usr/bin/env python3
"""Собирает теорию и тренажёр вопросов курса для iPhone в папку _iphone/.
Запуск: python3 _собрать-iphone.py
Потом папку _iphone перетащить на app.netlify.com/drop (первый раз)
или во вкладку Deploys своего сайта (следующие разы — ссылка не меняется).
Шифрования нет: в курсе ничего личного."""
import json, os, re, shutil

ROOT = os.path.dirname(os.path.abspath(__file__))
TEMY = os.path.join(ROOT, "temy")
OUT = os.path.join(ROOT, "_iphone")
ACCENT = "#0f766e"
# слой курса по номеру темы (для подписи в тренажёре)
LAYERS = [(3, "слой 1"), (6, "слой 2"), (10, "слой 3"), (19, "слой 4"), (22, "слой 5"), (23, "слой 4"), (24, "слой 4"), (25, "слой 4")]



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
    sec = files[0]["md"].split("## 🧠 Проверь себя", 1)
    if len(sec) == 2:
        topics.append({"t": folder, "b": layer(folder)})
        for i, (q, a) in enumerate(re.findall(r"<summary>(.*?)</summary>(.*?)</details>", sec[1], re.S)):
            q = re.sub(r"<b>\s*\d+\.\s*</b>\s*", "", q)
            cards.append({"id": f"{folder}#{i}", "t": folder, "q": plain(q), "a": plain(a)})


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
.appnav a { flex: 1; text-align: center; padding: 9px 12px; border-radius: 10px; border: 1px solid var(--line); background: var(--surface); color: var(--ink); text-decoration: none; font-weight: 600 }
.appnav a[aria-current] { background: var(--accent); color: var(--accent-ink); border-color: var(--accent) }
</style>
<script>if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js");</script>
"""


def nav(current):
    links = [("theory.html", "📖 Темы"), ("./", "🎯 Вопросы"), ("practice.html", "🛠 Практика")]
    return '<nav class="appnav">' + "".join(
        f'<a href="{href}"{" aria-current=page" if href == current else ""}>{label}</a>' for href, label in links) + "</nav>\n"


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
const FILES = ["./", "theory.html", "practice.html", "theory.json", "manifest.webmanifest", "icon-180.png", "icon-512.png"];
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
write("index.html", head("Тренажёр автоматизации") + NAV_CSS + "</head><body>\n" + nav("./") + page + "\n</body></html>\n")
write("theory.html", head("Автоматизация: темы") + UNLOCK + STYLE + "\n" + NAV_CSS + "</head><body>\n"
      + nav("theory.html") + THEORY_PAGE.replace("__MARKED__", marked) + "\n</body></html>\n")
practice = open(os.path.join(ROOT, "_практика-шаблон.html"), encoding="utf-8").read()
practice = practice.replace("__TASKS__", js(tasks)).replace("__APP__", js(APP)).replace("__MARKED__", marked)
write("practice.html", head("Автоматизация: практика") + STYLE + "\n" + NAV_CSS + "</head><body>\n"
      + nav("practice.html") + practice + "\n</body></html>\n")
write("theory.json", json.dumps({"topics": theory, "paths": {}, "images": {}}, ensure_ascii=False))
write("manifest.webmanifest", json.dumps(MANIFEST, ensure_ascii=False, indent=1))
write("sw.js", SW)
icon(180, os.path.join(OUT, "icon-180.png"))
icon(512, os.path.join(OUT, "icon-512.png"))
size = sum(os.path.getsize(os.path.join(OUT, f)) for f in os.listdir(OUT)) / 1e6
print(f"Готово: {OUT} ({size:.1f} МБ, {len(theory)} тем, {len(cards)} вопросов, {len(tasks)} заданий практики)")
