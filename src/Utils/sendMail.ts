import axios from "axios";

/**
 * Sends one email through the SMTP microservice (POST {SERVICE_URL}/send-email)
 * from the Bongoboti Gmail account. Only the Gmail app password is secret; it
 * comes from .env / GitHub secrets as SMTP_PASS.
 */
const SERVICE_URL = "https://smtp-server-lime-eight.vercel.app";
const MAIL_FROM = "Bongoboti <info@bongoboti.com>";
const MAIL_REPLY_TO = "info@bongoboti.com";
const TIMEOUT_MS = 20_000;

const EMAIL_RE = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
export const isEmail = (value: string) => EMAIL_RE.test(value);

/** Never throws. Returns what went wrong, or null when the email was sent. */
export const sendMail = async (mail: { to: string; subject: string; html: string; text: string }): Promise<string | null> => {
  if (!isEmail(mail.to)) return "The email address is not valid.";
  const user = String(process.env.SMTP_USER ?? "").trim();
  const pass = String(process.env.SMTP_PASS ?? "").trim();
  if (!user || !pass) return "SMTP_USER or SMTP_PASS is not set on the server.";
  try {
    const { data } = await axios.post(
      `${SERVICE_URL}/send-email`,
      {
        smtp: { host: "smtp.gmail.com", port: 465, secure: true, user, pass },
        from: MAIL_FROM,
        replyTo: MAIL_REPLY_TO,
        ...mail,
        subject: mail.subject.replace(/[\r\n]+/g, " "),
      },
      { timeout: TIMEOUT_MS },
    );
    return data?.success ? null : describe(data);
  } catch (error: any) {
    return describe(error?.response?.data) || "The mail service did not answer.";
  }
};

const describe = (data: any) =>
  (typeof data?.error === "string" ? data.error : typeof data?.message === "string" ? data.message : "The mail was refused.").slice(0, 200);
