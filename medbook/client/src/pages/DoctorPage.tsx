import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { api, ApiError, type Doctor } from "../api";

export function DoctorPage() {
  const { id } = useParams();
  const [doctor, setDoctor] = useState<Doctor | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    api<Doctor>(`/api/doctors/${id}`).then(setDoctor).catch(e => setError(e instanceof ApiError ? e.message : "Ошибка"));
  }, [id]);
  if (error) return <section><h1>Целитель не найден</h1><p><Link to="/doctors">← Ко всем целителям</Link></p></section>;
  if (!doctor) return <div className="spinner" role="progressbar" aria-label="Загрузка" />;
  return (
    <section className="card">
      <p><Link to="/doctors">← Ко всем целителям</Link></p>
      <h1>{doctor.name}</h1>
      <dl className="facts">
        <dt>Специальность</dt><dd>{doctor.specialty}</dd>
        <dt>Стаж</dt><dd>{doctor.experience} лет</dd>
        <dt>Рейтинг</dt><dd>★ {doctor.rating.toFixed(1)}</dd>
        <dt>Цена приёма</dt><dd>{doctor.price} BYN</dd>
        <dt>Кабинет</dt><dd>{doctor.room}</dd>
      </dl>
      <p>{doctor.about}</p>
      <Link to={`/book/${doctor.id}`} className="btn btn-main">Записаться</Link>
    </section>
  );
}
