import { esc } from "../Utils/OrderEmail";
import { sendMail } from "../Utils/sendMail";

const ADMIN_URL = (process.env.ADMIN_URL || "https://admin.bongoboti.com").replace(/\/+$/, "");

export const buildAlert = (title: string, message: string, link: string) => {
  const url = `${ADMIN_URL}${link}`;
  return {
    subject: `${title} — Bongoboti`,
    text: `${title}\n\n${message}\n\nOpen the chat: ${url}`,
    html: `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.6;color:#201619;max-width:520px">
<h2 style="font-size:18px;margin:0 0 8px">${esc(title)}</h2>
<p style="margin:0 0 20px;white-space:pre-line">${esc(message)}</p>
<a href="${esc(url)}" style="display:inline-block;background:#8a1538;color:#fff;text-decoration:none;padding:10px 20px;border-radius:8px">Open in the admin panel</a>
</div>`,
  };
};

/** Returns the first problem, or null when every address got it. */
export const emailStaff = async (to: string[], title: string, message: string, link: string): Promise<string | null> => {
  const mail = buildAlert(title, message, link);
  const problems = await Promise.all(to.map((address) => sendMail({ to: address, ...mail })));
  const problem = problems.find(Boolean) ?? null;
  if (problem) console.error(`messenger: alert email not sent (${problem})`);
  return problem;
};
