/**
 * A local SMTP server (smtp-server package) that accepts and records every
 * message, so the backend's real nodemailer transport can send verification
 * and password-reset mail without reaching the network.
 */
const { SMTPServer } = require("smtp-server");

const decodeQuotedPrintable = (text) =>
  text
    .replace(/=\r?\n/g, "")
    .replace(/=([0-9A-F]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));

const startSmtpStub = async () => {
  const messages = [];
  const stub = { delayMs: 0 };
  const server = new SMTPServer({
    disabledCommands: ["STARTTLS"],
    allowInsecureAuth: true,
    logger: false,
    onAuth(auth, _session, callback) {
      callback(null, { user: auth.username });
    },
    onData(stream, session, callback) {
      const chunks = [];
      stream.on("data", (c) => chunks.push(c));
      stream.on("end", () => {
        const raw = Buffer.concat(chunks).toString("utf8");
        const split = raw.indexOf("\r\n\r\n");
        const headers = raw.slice(0, split);
        const body = /quoted-printable/i.test(headers)
          ? decodeQuotedPrintable(raw.slice(split + 4))
          : raw.slice(split + 4);
        const accept = () => {
          messages.push({
            from: session.envelope.mailFrom.address,
            to: session.envelope.rcptTo.map((r) => r.address),
            user: session.user,
            subject: (headers.match(/^Subject: (.*)$/m) || [])[1],
            body,
          });
          callback();
        };
        // A slow mail server: delivery takes stub.delayMs.
        if (stub.delayMs > 0) setTimeout(accept, stub.delayMs);
        else accept();
      });
    },
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  Object.assign(stub, {
    port: server.server.address().port,
    messages,
    close: () => new Promise((resolve) => server.close(resolve)),
  });
  return stub;
};

module.exports = { startSmtpStub };
