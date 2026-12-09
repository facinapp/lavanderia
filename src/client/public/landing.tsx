/** Landing pública do piloto lavanderia. */
export function Landing() {
  return (
    <div style={{ maxWidth: 480, margin: "0 auto", minHeight: "100dvh", padding: "20px 20px 40px" }}>
      <header style={{ padding: "24px 0 8px" }}>
        <p style={{ margin: 0, fontWeight: 700, fontSize: 32, color: "#12663D", letterSpacing: "-0.02em" }}>facin.app</p>
      </header>
      <section style={{ marginTop: 32 }}>
        <h1 style={{ fontSize: 24, fontWeight: 600, margin: "0 0 12px", lineHeight: 1.3, color: "#181715" }}>
          Pedidos, coleta e entrega no celular
        </h1>
        <p style={{ margin: "0 0 28px", fontSize: 16, color: "#4A4640", lineHeight: 1.5 }}>
          lavanderia.facin.app é a plataforma de pedidos, coleta e entrega para lavanderias.
          Simples, barato e no celular. Começa grátis, sem cartão.
        </p>
        <a href="/agendar" class="btn-primary" style={{ textDecoration: "none", marginBottom: 12 }}>
          Pedir coleta
        </a>
        <a href="/painel" class="btn-secondary" style={{ textDecoration: "none" }}>
          Entrar no painel
        </a>
      </section>
      <footer style={{ marginTop: 48, color: "#57534C", fontSize: 13 }}>
        <a href="/privacidade" style={{ color: "#57534C" }}>Privacidade</a>
      </footer>
    </div>
  );
}
