"use client";

import Link from "next/link";
import { cloneElement, forwardRef, useId, type ButtonHTMLAttributes, type HTMLAttributes, type ReactElement, type ReactNode } from "react";
import clsx from "clsx";
import styles from "./controls.module.css";

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost" | "danger";
  busy?: boolean;
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "primary", busy, disabled, className, type = "button", ...props }, ref,
) {
  return <button {...props} ref={ref} type={type} disabled={disabled || busy} aria-busy={busy}
    className={clsx(styles.button, styles[variant], className)} />;
});

export const IconButton = forwardRef<HTMLButtonElement, ButtonProps & { label: string }>(function IconButton(
  { label, className, variant = "ghost", ...props }, ref,
) {
  return <Button title={label} {...props} ref={ref} variant={variant} aria-label={label}
    className={clsx(styles.icon, className)} />;
});

type FieldProps = {
  label: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  children: ReactElement<HTMLAttributes<HTMLElement>>;
};

export function Field({ label, hint, error, children }: FieldProps) {
  const uid = useId();
  const id = children.props.id || uid;
  const note = error || hint;
  return <div className={styles.field}>
    <label htmlFor={id}>{label}</label>
    {cloneElement(children, {
      id,
      "aria-invalid": error ? true : children.props["aria-invalid"],
      "aria-describedby": clsx(children.props["aria-describedby"], note && `${uid}-note`) || undefined,
    })}
    {note && <small id={`${uid}-note`} role={error ? "alert" : undefined}>{note}</small>}
  </div>;
}

type HeadingProps = { title: ReactNode; description?: ReactNode };

export function PageHeader({ title, description, actions, eyebrow }: HeadingProps & {
  actions?: ReactNode; eyebrow?: ReactNode;
}) {
  return <header className={styles.header}>
    <div>
      {eyebrow && <span className={styles.eyebrow}>{eyebrow}</span>}
      <h1>{title}</h1>
      {description && <p>{description}</p>}
    </div>
    {actions && <div className={styles.actions}>{actions}</div>}
  </header>;
}

export function EmptyState({ title, description, icon, action }: HeadingProps & {
  icon?: ReactNode; action?: ReactNode;
}) {
  return <section className={styles.empty}>
    {icon && <span aria-hidden="true">{icon}</span>}
    <h2>{title}</h2>
    {description && <p>{description}</p>}
    {action}
  </section>;
}

export function List({ className, ...props }: HTMLAttributes<HTMLUListElement>) {
  return <ul {...props} className={clsx(styles.list, className)} />;
}

type RowProps = {
  children: ReactNode; leading?: ReactNode; trailing?: ReactNode; className?: string;
} & ({ href: string; onClick?: never } | { href?: never; onClick?: () => void });

export function ListRow({ leading, trailing, children, href, onClick, className }: RowProps) {
  const content = <>{leading}<span className={styles.rowBody}>{children}</span></>;
  return <li className={clsx(styles.row, className)}>
    {href ? <Link href={href} className={styles.rowMain}>{content}</Link>
      : onClick ? <button type="button" onClick={onClick} className={styles.rowMain}>{content}</button>
      : <div className={styles.rowMain}>{content}</div>}
    {trailing}
  </li>;
}

type Choices<T extends string> = {
  label: string;
  value: T;
  options: readonly { value: T; label: ReactNode }[];
  onChange: (next: T) => void;
};

export function Segmented<T extends string>({ label, value, options, onChange }: Choices<T>) {
  return <div role="group" aria-label={label} className={styles.segments}>
    {options.map(option => <button key={option.value} type="button" aria-pressed={option.value === value}
      onClick={() => onChange(option.value)}>{option.label}</button>)}
  </div>;
}

export function Tabs<T extends string>({ label, value, options, onChange, children }: Choices<T> & { children?: ReactNode }) {
  const id = useId();
  const hasPanel = children !== undefined;
  return <>
    <div role="tablist" aria-label={label} className={styles.tabs}>
      {options.map((option, index) => <button key={option.value} type="button" role="tab"
        id={`${id}-${option.value}`} aria-selected={option.value === value} tabIndex={option.value === value ? 0 : -1}
        aria-controls={hasPanel && option.value === value ? `${id}-panel` : undefined}
        onClick={() => onChange(option.value)} onKeyDown={event => {
          const count = options.length;
          const next = { ArrowRight: (index + 1) % count, ArrowLeft: (index + count - 1) % count,
            Home: 0, End: count - 1 }[event.key];
          if (next === undefined) return;
          event.preventDefault();
          document.getElementById(`${id}-${options[next].value}`)?.focus();
          onChange(options[next].value);
        }}>{option.label}</button>)}
    </div>
    {hasPanel && <div id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-${value}`} tabIndex={0}>{children}</div>}
  </>;
}

export function Toast({ children, tone = "info", onClose }: {
  children: ReactNode; tone?: "success" | "error" | "info"; onClose?: () => void;
}) {
  return <div className={styles.toast} data-tone={tone} role={tone === "error" ? "alert" : "status"}>
    <span>{children}</span>
    {onClose && <IconButton label="关闭提示" onClick={onClose}>×</IconButton>}
  </div>;
}
