// Кардиограмма на SVG: сетка, сигнал, участки находок ИИ, метки целителя.
// Клик по графику ставит метку выбранного типа (если целителю можно редактировать).
import { useMemo, useState, type MouseEvent } from "react";
import { MARKER_TYPES, type Finding, type Marker } from "../api";

type Props = {
  samples: number[]; fs: number; markers: Marker[]; findings: Finding[];
  editable: boolean; onAdd: (type: string, timeMs: number) => void; onDelete: (id: number) => void;
};

const H = 260, MID = 160, PX_PER_MV = 70;

export function EcgViewer({ samples, fs, markers, findings, editable, onAdd, onDelete }: Props) {
  const [zoom, setZoom] = useState(1);
  const [type, setType] = useState("QRS");
  const pxPerSec = 100 * zoom;
  const seconds = samples.length / fs;
  const width = Math.ceil(seconds * pxPerSec);

  const path = useMemo(() => {
    let d = "";
    samples.forEach((v, i) => { d += `${i ? "L" : "M"}${((i / fs) * pxPerSec).toFixed(1)},${(MID - v * PX_PER_MV).toFixed(1)}`; });
    return d;
  }, [samples, fs, pxPerSec]);

  const x = (ms: number) => (ms / 1000) * pxPerSec;

  function click(e: MouseEvent<SVGSVGElement>) {
    if (!editable) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const timeMs = Math.round(((e.clientX - rect.left) / pxPerSec) * 1000);
    onAdd(type, Math.max(0, Math.min(timeMs, Math.round(seconds * 1000))));
  }

  return (
    <div className="ecg">
      <div className="row wrap between">
        <div className="row" role="group" aria-label="Масштаб">
          <span className="muted">Масштаб:</span>
          {[1, 2, 4].map(z => (
            <button key={z} type="button" className="btn btn-small" aria-pressed={zoom === z} onClick={() => setZoom(z)}>×{z}</button>
          ))}
        </div>
        {editable && (
          <label className="inline">Тип метки
            <select value={type} onChange={e => setType(e.target.value)}>
              {Object.entries(MARKER_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
        )}
      </div>
      <p className="muted small">25 мм/с · 10 мм/мВ · отведение II{editable && " · кликните по графику, чтобы поставить метку"}</p>
      <div className="ecg-scroll" data-testid="ecg-scroll">
        <svg width={width} height={H} role="img" aria-label={`Кардиограмма, ${seconds} секунд`} onClick={click}
          className={editable ? "ecg-svg editable" : "ecg-svg"} data-zoom={zoom}>
          {/* Сетка: мелкая 0.04 с, крупная 0.2 с */}
          {Array.from({ length: Math.floor(seconds / 0.04) + 1 }, (_, i) => (
            <line key={`v${i}`} x1={i * 0.04 * pxPerSec} x2={i * 0.04 * pxPerSec} y1={0} y2={H} className={i % 5 ? "grid-minor" : "grid-major"} />
          ))}
          {Array.from({ length: Math.floor(H / (PX_PER_MV / 10)) + 1 }, (_, i) => (
            <line key={`h${i}`} x1={0} x2={width} y1={i * (PX_PER_MV / 10)} y2={i * (PX_PER_MV / 10)} className={i % 5 ? "grid-minor" : "grid-major"} />
          ))}
          {findings.filter(f => f.startMs !== null && f.endMs !== null && f.endMs - f.startMs < seconds * 1000).map(f => (
            <rect key={f.id} x={x(f.startMs!)} width={x(f.endMs!) - x(f.startMs!)} y={0} height={H} className="finding-zone" data-testid="finding-zone">
              <title>{f.label} — {Math.round(f.confidence * 100)}%</title>
            </rect>
          ))}
          <path d={path} className="ecg-line" />
          {markers.map(m => (
            <g key={m.id} data-testid="ecg-marker" data-type={m.type}>
              <line x1={x(m.timeMs)} x2={x(m.timeMs)} y1={14} y2={H} className="marker-line" />
              <text x={x(m.timeMs) + 3} y={12} className="marker-text">{m.type}</text>
            </g>
          ))}
          {Array.from({ length: Math.floor(seconds) + 1 }, (_, s) => (
            <text key={`t${s}`} x={s * pxPerSec + 2} y={H - 4} className="axis-text">{s} с</text>
          ))}
        </svg>
      </div>

      <h3>Метки ({markers.length})</h3>
      {!markers.length && <p className="muted">Меток нет</p>}
      {markers.length > 0 && (
        <ul className="marker-list" aria-label="Метки">
          {markers.map(m => (
            <li key={m.id}>
              <b>{MARKER_TYPES[m.type] ?? m.type}</b> — {(m.timeMs / 1000).toFixed(2)} с
              {m.author && <small className="muted"> · {m.author.name}</small>}
              {editable && <button type="button" className="btn btn-small btn-danger" aria-label={`Удалить метку ${m.type} ${(m.timeMs / 1000).toFixed(2)} с`} onClick={() => onDelete(m.id)}>✕</button>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
