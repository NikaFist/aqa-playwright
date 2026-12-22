// Модальное окно подтверждения (не системный confirm, а свой — как в большинстве приложений)
import { useEffect, useId, type ReactNode } from "react";

type Props = { title: string; children: ReactNode; confirmText: string; onConfirm: () => void; onClose: () => void; danger?: boolean; confirmDisabled?: boolean };

export function Modal({ title, children, confirmText, onConfirm, onClose, danger, confirmDisabled }: Props) {
  const titleId = useId();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="backdrop" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-labelledby={titleId} className="modal" onClick={e => e.stopPropagation()}>
        <h2 id={titleId}>{title}</h2>
        <div>{children}</div>
        <div className="row end">
          <button type="button" className="btn" onClick={onClose}>Отмена</button>
          <button type="button" className={danger ? "btn btn-danger" : "btn btn-main"} onClick={onConfirm} disabled={confirmDisabled} autoFocus={confirmDisabled === undefined}>{confirmText}</button>
        </div>
      </div>
    </div>
  );
}
