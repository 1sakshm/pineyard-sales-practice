/**
 * Pineyard support's WhatsApp line, digits only with the country code, as
 * wa.me requires (e.g. 919876543210). Set per deployment; when unset, the link
 * opens WhatsApp with the message prefilled and lets the reader pick a chat.
 */
export const SUPPORT_WHATSAPP = (process.env.NEXT_PUBLIC_SUPPORT_WHATSAPP ?? '').replace(/\D/g, '');

/**
 * A WhatsApp link to Pineyard support, prefilled with what the reader is looking
 * at — a workspace's name, or "Sales Practice" for an account with none — so
 * support knows whose account it is without asking.
 */
export function supportWhatsAppUrl(context: { workspaceName?: string | null } = {}): string {
  const text = context.workspaceName
    ? `Hi Pineyard team, I need help with my workspace "${context.workspaceName}".`
    : 'Hi Pineyard team, I need help with Sales Practice.';
  return `https://wa.me/${SUPPORT_WHATSAPP}?text=${encodeURIComponent(text)}`;
}
