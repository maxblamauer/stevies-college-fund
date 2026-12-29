/**
 * The one look every email shares: the app's logo and name above a card, the card's own content,
 * a blue "Open" button, and a small footer line under the card. Tables and inline styles, which every mail app reads.
 */

export const APP_NAME = 'Stevies College Fund';

// The app's light theme
export const C = {
  page: '#ecece6',
  card: '#fbfbf8',
  border: '#dcd9d2',
  text: '#2c2c2c',
  muted: '#5f6673',
  faint: '#8a8f98',
  track: '#e4e4de',
  accent: '#5b7fa8',
  green: '#4e8a61',
  red: '#b05e5e',
};
export const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif";

export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** A padded block inside the card. Blocks stack; the first sits 28px from the top. */
export const block = (html: string, top = 28) => `<tr><td class="es-pad" style="padding:${top}px 32px 0">${html}</td></tr>`;

/** The card's heading: a big line and a muted one under it */
export const heading = (title: string, lead: string) =>
  `<div class="es-title" style="font:700 22px/1.3 ${FONT};color:${C.text};margin:0 0 4px">${esc(title)}</div>`
  + `<div style="font:400 14px/1.4 ${FONT};color:${C.muted}">${esc(lead)}</div>`;

/** Label and figure rows, with thin lines between */
export const rowsTable = (rows: [string, string][]) =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows.map(([a, b], i) => {
    const line = i ? `border-top:1px solid ${C.border};` : '';
    return `<tr><td style="padding:10px 0;${line}font:400 14px/1.4 ${FONT};color:${C.muted}">${esc(a)}</td>`
      + `<td style="padding:10px 0;${line}font:600 14px/1.4 ${FONT};color:${C.text};text-align:right;white-space:nowrap">${esc(b)}</td></tr>`;
  }).join('')}</table>`;

/** A plain paragraph in the card */
export const para = (text: string, bold = false) =>
  `<div style="font:${bold ? 600 : 400} 15px/1.5 ${FONT};color:${C.text}">${esc(text)}</div>`;

export function emailShell(o: {
  appUrl: string;
  subject: string;
  /** The grey line mail apps show next to the subject */
  preheader: string;
  /** Rows made with block() */
  body: string;
  /** Plain text for under the card; a link to Settings › Emails is added */
  footer: string;
}): string {
  const settings = `${o.appUrl}#settings/emails`;
  return `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(o.subject)}</title>
<style>
  /* Phones (Gmail reads this too): the card fills the screen, less padding, a full-width button */
  @media only screen and (max-width: 600px) {
    .es-outer { padding: 0 !important; }
    .es-head { padding: 20px 20px 12px !important; }
    .es-card { border-radius: 0 !important; border-left: 0 !important; border-right: 0 !important; }
    .es-pad { padding-left: 20px !important; padding-right: 20px !important; }
    .es-title { font-size: 20px !important; }
    .es-big { font-size: 32px !important; }
    .es-btn { display: block !important; text-align: center !important; }
    .es-foot { padding: 16px 20px 28px !important; }
  }
</style></head>
<body style="margin:0;padding:0;background:${C.page}">
<div style="display:none;max-height:0;overflow:hidden">${esc(o.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.page}">
<tr><td class="es-outer" align="center" style="padding:28px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px">
  <tr><td class="es-head" style="padding:0 8px 16px">
    <table role="presentation" cellpadding="0" cellspacing="0"><tr>
      <td style="padding-right:10px"><img src="${esc(o.appUrl)}favicon.png" width="32" height="32" alt="" style="display:block;border-radius:16px"></td>
      <td style="font:600 15px/1.2 ${FONT};color:${C.text}">${esc(APP_NAME)}</td>
    </tr></table>
  </td></tr>
  <tr><td class="es-card" style="background:${C.card};border:1px solid ${C.border};border-radius:14px">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
      ${o.body}
      <tr><td class="es-pad" style="padding:28px 32px 32px">
        <a class="es-btn" href="${esc(o.appUrl)}" style="display:inline-block;background:${C.accent};color:#ffffff;text-decoration:none;font:600 14px/1 ${FONT};padding:13px 20px;border-radius:8px">Open ${esc(APP_NAME)}</a>
      </td></tr>
    </table>
  </td></tr>
  <tr><td class="es-foot" style="padding:16px 8px 0;font:400 12px/1.5 ${FONT};color:${C.faint}">
    ${esc(o.footer)} Turn it off in <a href="${esc(settings)}" style="color:${C.faint}">Settings › Emails</a>.
  </td></tr>
</table>
</td></tr>
</table>
</body></html>`;
}
