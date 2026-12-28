import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { api, type Doctor } from "../api";

type Page = { items: Doctor[]; total: number; page: number; pages: number };

// Фильтры хранятся в адресе страницы (?search=…&specialty=…) — ссылкой можно поделиться
export function Doctors() {
  const [params, setParams] = useSearchParams();
  const search = params.get("search") ?? "";
  const specialty = params.get("specialty") ?? "";
  const sort = params.get("sort") ?? "name";
  const page = Number(params.get("page") ?? 1);

  const [typed, setTyped] = useState(search);
  const [specialties, setSpecialties] = useState<string[]>([]);
  const [data, setData] = useState<Page | null>(null);
  const [loading, setLoading] = useState(true);

  // Берём самый свежий адрес страницы (window.location), а не тот, что был при отрисовке:
  // иначе отложенный поиск затирал выбранную специальность (баг-гонка, его поймал автотест)
  const update = (changes: Record<string, string>) => {
    const next = new URLSearchParams(window.location.search);
    for (const [k, v] of Object.entries(changes)) v ? next.set(k, v) : next.delete(k);
    if (!("page" in changes)) next.delete("page");
    setParams(next);
  };

  useEffect(() => { api<string[]>("/api/doctors/specialties").then(setSpecialties); }, []);

  // Поиск срабатывает через 400 мс после того, как перестали печатать (debounce)
  useEffect(() => {
    if (typed === search) return;
    const t = setTimeout(() => update({ search: typed }), 400);
    return () => clearTimeout(t);
  }, [typed]);

  useEffect(() => {
    setLoading(true);
    const q = new URLSearchParams({ search, specialty, sort, page: String(page) });
    api<Page>(`/api/doctors?${q}`).then(setData).finally(() => setLoading(false));
  }, [search, specialty, sort, page]);

  return (
    <section>
      <h1>Целители</h1>
      <div className="filters">
        <input type="search" placeholder="Поиск по имени" aria-label="Поиск по имени" value={typed} onChange={e => setTyped(e.target.value)} />
        <select aria-label="Специальность" value={specialty} onChange={e => update({ specialty: e.target.value })}>
          <option value="">Все специальности</option>
          {specialties.map(s => <option key={s}>{s}</option>)}
        </select>
        <select aria-label="Сортировка" value={sort} onChange={e => update({ sort: e.target.value })}>
          <option value="name">По имени</option>
          <option value="-rating">Сначала с высоким рейтингом</option>
          <option value="price">Сначала дешевле</option>
          <option value="-price">Сначала дороже</option>
          <option value="-experience">Сначала опытные</option>
        </select>
      </div>

      {data && <p className="muted" data-testid="doctors-total">Найдено: {data.total}</p>}
      {loading && <div className="spinner" role="progressbar" aria-label="Загрузка" />}
      {data && !data.items.length && <p className="empty">Никого не нашли. Попробуйте изменить поиск.</p>}

      <ul className="grid" aria-label="Список целителей">
        {data?.items.map(d => (
          <li key={d.id} className="card doctor" data-testid="doctor-card">
            <h3><Link to={`/doctors/${d.id}`}>{d.name}</Link></h3>
            <p className="muted">{d.specialty} · стаж {d.experience} лет</p>
            <p><span className="badge" title="Рейтинг">★ {d.rating.toFixed(1)}</span> <span className="price">{d.price} BYN</span></p>
            <Link to={`/book/${d.id}`} className="btn btn-main btn-small">Записаться</Link>
          </li>
        ))}
      </ul>

      {data && data.pages > 1 && (
        <nav className="pager" aria-label="Страницы">
          <button className="btn btn-small" disabled={page <= 1} onClick={() => update({ page: String(page - 1) })}>← Назад</button>
          <span>Страница {page} из {data.pages}</span>
          <button className="btn btn-small" disabled={page >= data.pages} onClick={() => update({ page: String(page + 1) })}>Вперёд →</button>
        </nav>
      )}
    </section>
  );
}
