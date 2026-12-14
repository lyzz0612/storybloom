"use client";

import React, { useEffect, useId, useRef, type ReactNode } from "react";
import { X } from "@phosphor-icons/react";
import styles from "./Shell.module.css";

export type PanelProps = { title: string; onClose: () => void; children: ReactNode };

// One native modal keeps focus, selection and forms intact on viewport changes.
export function AdaptivePanel({ title, onClose, children, mode = "auto" }: PanelProps & { mode?: "desktop" | "mobile" | "auto" }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const node = dialog.current!;
    const opener = document.activeElement;
    node.showModal();
    return () => {
      node.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  return <dialog ref={dialog} className={styles.panel} data-mode={mode} aria-labelledby={titleId}
    onCancel={(event) => { event.preventDefault(); onClose(); }}
    onClick={(event) => {
      if (event.currentTarget !== event.target) return;
      const rect = event.currentTarget.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) onClose();
    }}>
    <header className={styles.panelHeader}>
      <h2 id={titleId}>{title}</h2>
      <button type="button" onClick={onClose} aria-label="关闭"><X size={20} aria-hidden /></button>
    </header>
    {children}
  </dialog>;
}

export default AdaptivePanel;
