import { Icon, type IconName } from "./Icon.js";

export function PageHeader(props: {
  eyebrow: string;
  title: string;
  description: string;
  actions?: React.ReactNode;
}) {
  return (
    <header className="page-header">
      <div>
        <span className="page-eyebrow">{props.eyebrow}</span>
        <h1>{props.title}</h1>
        <p>{props.description}</p>
      </div>
      {props.actions && <div className="page-actions">{props.actions}</div>}
    </header>
  );
}

export function Button(props: {
  children: React.ReactNode;
  icon?: IconName;
  tone?: "primary" | "secondary" | "ghost" | "danger";
  type?: "button" | "submit";
  disabled?: boolean;
  onClick?: () => void;
}) {
  return (
    <button
      className={`button button--${props.tone ?? "secondary"}`}
      disabled={props.disabled}
      onClick={props.onClick}
      type={props.type ?? "button"}
    >
      {props.icon && <Icon name={props.icon} size={16} />}
      {props.children}
    </button>
  );
}

export function EmptyState(props: {
  icon: IconName;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="empty-state">
      <span className="empty-state__icon">
        <Icon name={props.icon} size={22} />
      </span>
      <h3>{props.title}</h3>
      <p>{props.description}</p>
      {props.action}
    </div>
  );
}

export function Field(props: {
  label: string;
  hint?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <label className={`field ${props.className ?? ""}`}>
      <span className="field__label">{props.label}</span>
      {props.children}
      {props.hint && <small className="field__hint">{props.hint}</small>}
    </label>
  );
}

export function Modal(props: {
  title: string;
  description?: string;
  children: React.ReactNode;
  onClose: () => void;
}) {
  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={props.onClose}>
      <section
        aria-label={props.title}
        aria-modal="true"
        className="modal"
        role="dialog"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="modal__header">
          <div>
            <h2>{props.title}</h2>
            {props.description && <p>{props.description}</p>}
          </div>
          <button aria-label="Close" className="icon-button" onClick={props.onClose} type="button">
            <Icon name="x" />
          </button>
        </header>
        {props.children}
      </section>
    </div>
  );
}

export function Metric(props: {
  label: string;
  value: string | number;
  detail: string;
  icon: IconName;
}) {
  return (
    <article className="metric-card">
      <div className="metric-card__icon">
        <Icon name={props.icon} />
      </div>
      <div>
        <span>{props.label}</span>
        <strong>{props.value}</strong>
        <small>{props.detail}</small>
      </div>
    </article>
  );
}
