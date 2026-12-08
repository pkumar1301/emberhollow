// Sends the sign-in / verification code emails. Works with either service, picked by which key is set:
//   RESEND_API_KEY  (resend.com; needs a verified domain to email players)
//   BREVO_API_KEY   (brevo.com; can send from one verified address, no domain needed)
// MAIL_FROM is the sender address, e.g. "Emberhollow <codes@yourdomain.com>".
// MAIL_DEV_LOG=1 prints codes to the server log instead (local testing only).
import { HttpError } from './_lib.js';

export const mailReady = () => !!(process.env.MAIL_DEV_LOG === '1' || ((process.env.RESEND_API_KEY || process.env.BREVO_API_KEY) && process.env.MAIL_FROM));
export const devOutbox = [];

const PURPOSE = {
  login: 'Here is your code to sign in to Emberhollow',
  signup: 'Here is your code to finish creating your Emberhollow account',
  link: 'Here is your code to add this email to your Emberhollow account'
};

export async function sendCode(to, code, purpose, name) {
  if (!mailReady()) throw new HttpError(503, 'Email sign-in is not switched on yet. Use your password for now.');
  const subject = 'Your Emberhollow code: ' + code;
  const lead = PURPOSE[purpose] + (name ? ' (avatar: ' + name + ')' : '') + '.';
  const text = lead + '\n\n' + code + '\n\nIt expires in 10 minutes. If you did not ask for it, ignore this email.';
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const html = '<div style="font-family:system-ui,sans-serif;font-size:15px;color:#15281f"><p>' + esc(lead) + '</p>'
    + '<p style="font-size:30px;font-weight:700;letter-spacing:6px;margin:18px 0">' + code + '</p>'
    + '<p style="color:#555">It expires in 10 minutes. If you did not ask for it, ignore this email.</p></div>';

  if (process.env.MAIL_DEV_LOG === '1') { devOutbox.push({ to, code, purpose }); console.log('[mail]', to, purpose, code); return; }
  const from = process.env.MAIL_FROM;
  let r;
  if (process.env.RESEND_API_KEY) {
    r = await fetch('https://api.resend.com/emails', {
      method: 'POST', headers: { Authorization: 'Bearer ' + process.env.RESEND_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to: [to], subject, text, html })
    });
  } else {
    const m = from.match(/^\s*(.*?)\s*<([^>]+)>\s*$/);
    r = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST', headers: { 'api-key': process.env.BREVO_API_KEY, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ sender: m ? { name: m[1] || 'Emberhollow', email: m[2] } : { name: 'Emberhollow', email: from.trim() }, to: [{ email: to }], subject, textContent: text, htmlContent: html })
    });
  }
  if (!r.ok) {
    console.error('mail failed', r.status, await r.text().catch(() => ''));
    throw new HttpError(502, 'Could not send the email. Try again in a minute.');
  }
}
