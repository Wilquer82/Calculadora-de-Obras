const nodemailer = require('nodemailer');

const EMAIL_KEYS = ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'MAIL_FROM'];

function getEmailConfiguration(env = process.env) {
  const values = Object.fromEntries(EMAIL_KEYS.map((key) => [key, String(env[key] || '').trim()]));
  const hasAnyValue = Object.values(values).some(Boolean);
  if (!hasAnyValue) return { configured: false, error: null };
  const missing = EMAIL_KEYS.filter((key) => !values[key]);
  if (missing.length) {
    return { configured: false, error: `Configuração de e-mail incompleta: ${missing.join(', ')}.` };
  }
  const port = Number(values.SMTP_PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return { configured: false, error: 'SMTP_PORT deve ser um número entre 1 e 65535.' };
  }
  return {
    configured: true,
    error: null,
    host: values.SMTP_HOST,
    port,
    user: values.SMTP_USER,
    pass: values.SMTP_PASS,
    from: values.MAIL_FROM,
  };
}

function isEmailConfigured() {
  return getEmailConfiguration().configured;
}

async function sendEmail(message) {
  const config = getEmailConfiguration();
  if (config.error) throw new Error(config.error);
  if (!config.configured) throw new Error('SMTP não configurado.');
  const transporter = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.port === 465,
    requireTLS: config.port !== 465,
    auth: { user: config.user, pass: config.pass },
  });
  return transporter.sendMail({ from: config.from, ...message });
}

module.exports = { getEmailConfiguration, isEmailConfigured, sendEmail };
