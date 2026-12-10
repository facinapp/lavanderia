/** Primitivas compartilhadas do painel lavanderia (facin DS). */
import type { ComponentChildren } from "preact";

export function ScreenTitle(props: { title: string; subtitle?: string; action?: ComponentChildren }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, margin: "8px 0 16px" }}>
      <div style={{ minWidth: 0 }}>
        <h1 style={{ fontSize: 24, fontWeight: 700, margin: 0, letterSpacing: "-0.02em" }}>{props.title}</h1>
        {props.subtitle && (
          <p style={{ margin: "6px 0 0", color: "var(--color-text-muted)", fontSize: 14, lineHeight: 1.4 }}>
            {props.subtitle}
          </p>
        )}
      </div>
      {props.action}
    </div>
  );
}

export function Card(props: { children: ComponentChildren; style?: Record<string, string | number>; onClick?: () => void }) {
  return (
    <div class="card" style={{ marginBottom: 12, ...(props.style ?? {}) }} onClick={props.onClick}>
      {props.children}
    </div>
  );
}

export function EmptyState(props: {
  title: string;
  body: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <div class="card" style={{ textAlign: "center", padding: "28px 20px" }}>
      <p style={{ margin: 0, fontWeight: 600, fontSize: 17 }}>{props.title}</p>
      <p style={{ margin: "10px 0 0", color: "var(--color-text-muted)", fontSize: 14, lineHeight: 1.45 }}>
        {props.body}
      </p>
      {props.actionLabel && props.onAction && (
        <button class="btn-primary" style={{ marginTop: 20 }} onClick={props.onAction}>
          {props.actionLabel}
        </button>
      )}
    </div>
  );
}

export function SkeletonList(props: { rows?: number }) {
  const n = props.rows ?? 3;
  return (
    <div aria-hidden="true">
      {Array.from({ length: n }).map((_, i) => (
        <div key={i} class="card skeleton-pulse" style={{ height: 88, marginBottom: 12 }} />
      ))}
    </div>
  );
}

export function ErrorRetry(props: { mensagem: string; onRetry: () => void }) {
  return (
    <div>
      <p class="banner-error">{props.mensagem}</p>
      <button class="btn-primary" style={{ marginTop: 12 }} onClick={props.onRetry}>
        Tentar de novo
      </button>
    </div>
  );
}

export function BannerOk(props: { children: ComponentChildren }) {
  return <p class="banner-ok">{props.children}</p>;
}

export function BannerErro(props: { children: ComponentChildren }) {
  return <p class="banner-error">{props.children}</p>;
}

export function StatusPill(props: { status: string }) {
  const map: Record<string, { bg: string; color: string; label: string }> = {
    recebido: { bg: "#FBF0D9", color: "#78440A", label: "Recebido" },
    lavando: { bg: "#E3F1EA", color: "#0D4F2F", label: "Lavando" },
    pronto: { bg: "#E3F1EA", color: "#0D4F2F", label: "Pronto" },
    entregue: { bg: "#E3F1EA", color: "#0D4F2F", label: "Entregue" },
    cancelado: { bg: "#FBE6E4", color: "#8B1D1D", label: "Cancelado" },
    pendente: { bg: "#FBF0D9", color: "#78440A", label: "Pendente" },
    enviado: { bg: "#E3F1EA", color: "#0D4F2F", label: "Enviado" },
  };
  const s = map[props.status] ?? { bg: "#E7E2D7", color: "#4A4640", label: props.status };
  return <span class="pill" style={{ background: s.bg, color: s.color }}>{s.label}</span>;
}

export function TouchButton(props: {
  children: ComponentChildren;
  onClick?: () => void;
  variant?: "primary" | "secondary" | "ghost";
  disabled?: boolean;
  type?: "button" | "submit";
  style?: Record<string, string | number>;
}) {
  const variant = props.variant ?? "secondary";
  const cls = variant === "primary" ? "btn-primary" : variant === "ghost" ? "btn-ghost" : "btn-secondary";
  return (
    <button
      type={props.type ?? "button"}
      class={cls}
      disabled={props.disabled}
      onClick={props.onClick}
      style={{ minHeight: 48, ...(props.style ?? {}) }}
    >
      {props.children}
    </button>
  );
}

export function hojeISO(): string {
  return new Date().toISOString().slice(0, 10);
}

export function nextWorkdayISO(): string {
  const d = new Date();
  do { d.setDate(d.getDate() + 1); } while (d.getDay() === 0);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
