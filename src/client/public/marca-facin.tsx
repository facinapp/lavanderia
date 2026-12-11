/** Linha discreta do facin nas páginas públicas. Só aparece no plano grátis. */
export function MarcaFacin(props: { visivel: boolean }) {
  if (!props.visivel) return null;
  return <p class="marca-facin">Coleta pedida com o facin</p>;
}

export function CabecalhoFacin(props: { visivel: boolean; margin?: string }) {
  if (!props.visivel) return null;
  return <p style={{ margin: props.margin ?? "12px 0", fontWeight: 700, fontSize: 24, color: "#12663D" }}>facin.app</p>;
}
