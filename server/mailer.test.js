const assert = require('node:assert/strict');
const { test } = require('node:test');
const nodemailer = require('nodemailer');
const { getEmailConfiguration, sendEmail } = require('./mailer');

test('SMTP remains optional until any mail setting is provided', () => {
  assert.deepEqual(getEmailConfiguration({}), { configured: false, error: null });
});

test('partial or invalid SMTP configuration is rejected', () => {
  const partial = getEmailConfiguration({ SMTP_HOST: 'smtp.example.com' });
  assert.equal(partial.configured, false);
  assert.match(partial.error, /SMTP_PORT/);

  const invalidPort = getEmailConfiguration({
    SMTP_HOST: 'smtp.example.com',
    SMTP_PORT: '70000',
    SMTP_USER: 'mailer',
    SMTP_PASS: 'secret',
    MAIL_FROM: 'noreply@example.com',
  });
  assert.match(invalidPort.error, /SMTP_PORT deve ser um número/);
});

test('SMTP accepts a complete valid configuration', () => {
  const config = getEmailConfiguration({
    SMTP_HOST: 'smtp.example.com',
    SMTP_PORT: '587',
    SMTP_USER: 'mailer',
    SMTP_PASS: 'secret',
    MAIL_FROM: 'noreply@example.com',
  });
  assert.equal(config.configured, true);
  assert.equal(config.error, null);
  assert.equal(config.port, 587);
});

test('SMTP requires STARTTLS unless using implicit TLS on port 465', async (t) => {
  const keys = ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'MAIL_FROM'];
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  t.after(() => {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  });

  Object.assign(process.env, {
    SMTP_HOST: 'smtp.example.com',
    SMTP_PORT: '587',
    SMTP_USER: 'mailer',
    SMTP_PASS: 'secret',
    MAIL_FROM: 'noreply@example.com',
  });

  const transportOptions = [];
  t.mock.method(nodemailer, 'createTransport', (options) => {
    transportOptions.push(options);
    return { sendMail: async () => ({ accepted: true }) };
  });

  await sendEmail({ to: 'user@example.com', subject: 'Test' });
  process.env.SMTP_PORT = '465';
  await sendEmail({ to: 'user@example.com', subject: 'Test' });

  assert.equal(transportOptions[0].secure, false);
  assert.equal(transportOptions[0].requireTLS, true);
  assert.equal(transportOptions[1].secure, true);
  assert.equal(transportOptions[1].requireTLS, false);
});
