/**
 * Mensagens de WhatsApp — só texto pronto + link wa.me.
 *
 * REGRA PERMANENTE: não há envio automático de WhatsApp. O app nunca
 * envia sozinho: ele monta a mensagem e abre o wa.me no WhatsApp do
 * celular do dono, pelo número da própria lavanderia, sem custo e sem
 * conta Business. Ver lib/lembretes.ts.
 */
import { digitsOnly, formatISODateBR } from "../../shared/format.ts";

/** Link wa.me com a mensagem já preenchida. */
export function waMeLink(phone: string, message: string): string {
  const digits = digitsOnly(phone);
  const ddi = digits.startsWith("55") ? digits : `55${digits}`;
  return `https://wa.me/${ddi}?text=${encodeURIComponent(message)}`;
}

export interface PedidoMessageOpts {
  shopName: string;
  clientName: string;
  identifier: string;
  date: string;
  janelaLabel: string;
}

/** Confirmação de coleta (dono -> cliente). */
export function confirmationMessage(opts: PedidoMessageOpts): string {
  const date = formatISODateBR(opts.date);
  return (
    `Oi, ${opts.clientName}! Aqui é da ${opts.shopName}. ` +
    `Sua coleta do pedido ${opts.identifier} está marcada para ${date}, janela ${opts.janelaLabel}. ` +
    `Qualquer coisa, responde aqui.`
  );
}

/** Lembrete da coleta (dono -> cliente). */
export function reminderMessage(opts: PedidoMessageOpts): string {
  const date = formatISODateBR(opts.date);
  return (
    `Oi, ${opts.clientName}! Lembrando da coleta do pedido ${opts.identifier} ` +
    `em ${date}, janela ${opts.janelaLabel}. ` +
    `A equipe da ${opts.shopName} passa aí.`
  );
}

/** Aviso de roupa pronta. */
export function prontoMessage(opts: { shopName: string; clientName: string; identifier: string }): string {
  return (
    `Oi, ${opts.clientName}! Sua roupa do pedido ${opts.identifier} já está pronta na ${opts.shopName}. ` +
    `Combinamos a entrega em breve.`
  );
}
