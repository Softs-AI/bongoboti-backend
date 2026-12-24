import axios from "axios";

/**
 * Order confirmation email, sent through the SMTP microservice
 * (POST {SERVICE_URL}/send-email) from the Bongoboti Gmail account.
 * All settings are fixed here; only the Gmail app password is secret and
 * comes from .env / GitHub secrets as SMTP_PASS.
 */

const SERVICE_URL = "https://smtp-server-lime-eight.vercel.app";
const SITE_URL = "https://bongoboti.com";
const IMAGE_BASE_URL = (
  process.env.PRODUCT_IMAGE_BASE_URL || ""
).replace(/\/+$/, "");
const SUPPORT_PHONE = "01XXX-XXXXXX";

const SMTP = {
  host: "smtp.gmail.com",
  port: 465,
  secure: true,
  // SMTP login account for the Bongoboti mailbox; set SMTP_USER in .env
  user: String(process.env.SMTP_USER ?? "").trim(),
};
const MAIL_FROM = "Bongoboti <info@bongoboti.com>";
const MAIL_REPLY_TO = "info@bongoboti.com";

const BRAND = "#8a1538";
const BRAND_DARK = "#6b1030";
const CREAM = "#faf3f5";
const BORDER = "#eddadf";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const esc = (value: unknown) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const money = (value: unknown) =>
  `৳${Math.round(Number(value) || 0).toLocaleString("en-US")}`;

const imageUrl = (key?: string) => {
  if (!key) return "";
  return /^https?:\/\//.test(key) ? key : `${IMAGE_BASE_URL}/${key.replace(/^\/+/, "")}`;
};

const formatDate = (value: unknown) =>
  new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Asia/Dhaka",
  }).format(value ? new Date(value as any) : new Date());

const paymentLabel = (method?: string) => {
  const value = String(method ?? "").trim();
  if (!value) return "Cash on delivery";
  if (/cod|cash/i.test(value)) return "Cash on delivery";
  return value.charAt(0).toUpperCase() + value.slice(1);
};

/* ------------------------------------------------------------- template */

const summaryRow = (
  label: string,
  value: string,
  options: { negative?: boolean; bold?: boolean } = {},
) => `
  <tr>
    <td style="padding:5px 0;font-size:14px;color:${options.bold ? "#201619" : "#6B6460"};${options.bold ? "font-weight:700;" : ""}">${esc(label)}</td>
    <td align="right" style="padding:5px 0;font-size:14px;color:${options.negative ? "#15803D" : "#201619"};${options.bold ? "font-weight:700;" : ""}">${options.negative ? "−" : ""}${value}</td>
  </tr>`;

export const buildOrderEmailHtml = (order: any) => {
  const firstName = String(order?.name ?? "").trim().split(/\s+/)[0] || "there";
  const trackUrl = `${SITE_URL}/track/${encodeURIComponent(order.orderId)}`;
  const products: any[] = order?.products ?? [];

  const items = products
    .map((item) => {
      const unit = Number(item.discountPrice ?? item.price ?? 0);
      const quantity = Number(item.quantity ?? 1);
      const hasDiscount = Number(item.price) > unit;
      const img = imageUrl(item.image);
      return `
      <tr>
        <td style="padding:14px 0;border-bottom:1px solid ${BORDER};" valign="top" width="68">
          ${
            img
              ? `<img src="${esc(img)}" width="56" height="56" alt="" style="display:block;width:56px;height:56px;border-radius:10px;object-fit:cover;border:1px solid ${BORDER};background:${CREAM};">`
              : `<div style="width:56px;height:56px;border-radius:10px;background:${CREAM};"></div>`
          }
        </td>
        <td style="padding:14px 12px 14px 0;border-bottom:1px solid ${BORDER};" valign="top">
          <div style="font-size:14px;font-weight:600;color:#201619;line-height:1.4;">${esc(item.name)}</div>
          <div style="font-size:12px;color:#8A817B;margin-top:3px;">
            ${[item.brand, item.variantLabel].filter(Boolean).map(esc).join(" · ")}
          </div>
          ${item.isPreOrder ? `<div style="display:inline-block;margin-top:6px;padding:2px 8px;border-radius:999px;background:#FEF3C7;color:#790d28;font-size:11px;font-weight:600;">Pre-order</div>` : ""}
        </td>
        <td style="padding:14px 0;border-bottom:1px solid ${BORDER};white-space:nowrap;" valign="top" align="right">
          <div style="font-size:14px;font-weight:600;color:#201619;">${money(unit * quantity)}</div>
          <div style="font-size:12px;color:#8A817B;margin-top:3px;">
            ${quantity} × ${money(unit)}${hasDiscount ? ` <span style="text-decoration:line-through;">${money(item.price)}</span>` : ""}
          </div>
        </td>
      </tr>`;
    })
    .join("");

  const productTotal = Number(order.productPrice ?? 0);
  const deductions: [string, number][] = [
    ["Product discount", Number(order.discount ?? 0)],
    [order.offerLabel ? `Offer (${order.offerLabel})` : "Offer discount", Number(order.offerDiscount ?? 0)],
    ["Coupon discount", Number(order.couponDiscount ?? 0)],
    ["Referral discount", Number(order.referralDiscount ?? 0)],
    ["Points redeemed", Number(order.pointsRedeemed ?? 0)],
    ["Special discount", Number(order.adminDiscount ?? 0)],
  ];
  const paid = Number(order.paidAmount ?? 0);
  const due = Number(order.dueAmount ?? order.totalAmount ?? 0);

  const summary = [
    summaryRow("Subtotal", money(productTotal)),
    ...deductions
      .filter(([, amount]) => amount > 0)
      .map(([label, amount]) => summaryRow(label, money(amount), { negative: true })),
    summaryRow(
      "Delivery charge",
      Number(order.deliveryCharge ?? 0) > 0 ? money(order.deliveryCharge) : "Free",
    ),
  ].join("");

  const address = [order.deliveryAddress, order.district, order.division, order.zipCode]
    .map((part) => String(part ?? "").trim())
    .filter(Boolean)
    // "Dhaka, Dhaka": district and division are often the same.
    .filter(
      (part, index, all) =>
        all.findIndex((other) => other.toLowerCase() === part.toLowerCase()) === index,
    )
    .map(esc)
    .join(", ");

  const preOrderNote = order.isPreOrder
    ? `<tr><td style="padding:0 32px 8px;">
        <div style="padding:12px 14px;border-radius:10px;background:#fbeff2;border:1px solid #FDE68A;font-size:13px;color:#790d28;line-height:1.5;">
          This order includes a <strong>pre-order</strong> item. We'll ship it as soon as stock arrives and keep you posted.
        </div>
      </td></tr>`
    : "";

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<title>Order ${esc(order.orderId)} confirmed</title>
</head>
<body style="margin:0;padding:0;background:#f4e9ec;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#201619;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">Thanks ${esc(firstName)}! Your Bongoboti order ${esc(order.orderId)} is confirmed — total ${money(order.totalAmount)}.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4e9ec;padding:24px 12px;">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#FFFFFF;border-radius:18px;overflow:hidden;box-shadow:0 2px 12px rgba(107, 16, 48,0.08);">

  <!-- header -->
  <tr><td style="background:${BRAND};background:linear-gradient(135deg,${BRAND} 0%,${BRAND_DARK} 100%);padding:28px 32px;text-align:center;">
    <a href="${SITE_URL}" style="text-decoration:none;color:#FFFFFF;font-size:26px;font-weight:800;letter-spacing:0.5px;">Bongoboti</a>
    <div style="color:#f1dae0;font-size:12px;margin-top:4px;letter-spacing:1.5px;text-transform:uppercase;">Authentic sarees, delivered</div>
  </td></tr>

  <!-- hero -->
  <tr><td style="padding:32px 32px 8px;text-align:center;">
    <div style="display:inline-block;width:56px;height:56px;line-height:56px;border-radius:50%;background:#ECFDF5;color:#15803D;font-size:28px;font-weight:700;">✓</div>
    <h1 style="margin:16px 0 6px;font-size:22px;font-weight:700;color:#201619;">Thank you for your order, ${esc(firstName)}!</h1>
    <p style="margin:0;font-size:14px;line-height:1.6;color:#6B6460;">
      We've received your order and our team is getting it ready.<br>
      We'll call you to confirm before it's shipped.
    </p>
  </td></tr>

  <!-- order meta -->
  <tr><td style="padding:20px 32px 8px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${CREAM};border:1px solid ${BORDER};border-radius:12px;">
      <tr>
        <td style="padding:14px 16px;" width="50%">
          <div style="font-size:11px;color:#8A817B;text-transform:uppercase;letter-spacing:1px;">Order number</div>
          <div style="font-size:16px;font-weight:700;color:${BRAND_DARK};margin-top:3px;">${esc(order.orderId)}</div>
        </td>
        <td style="padding:14px 16px;" width="50%" align="right">
          <div style="font-size:11px;color:#8A817B;text-transform:uppercase;letter-spacing:1px;">Order date</div>
          <div style="font-size:13px;font-weight:600;color:#201619;margin-top:3px;">${esc(formatDate(order.createdAt))}</div>
        </td>
      </tr>
    </table>
  </td></tr>

  ${preOrderNote}

  <!-- items -->
  <tr><td style="padding:16px 32px 0;">
    <div style="font-size:15px;font-weight:700;color:#201619;padding-bottom:4px;border-bottom:2px solid ${BRAND};display:inline-block;">Order summary</div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:6px;">
      ${items}
    </table>
  </td></tr>

  <!-- totals -->
  <tr><td style="padding:14px 32px 0;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
      ${summary}
      <tr><td colspan="2" style="padding:8px 0 0;border-top:1px dashed ${BORDER};"></td></tr>
      <tr>
        <td style="padding:4px 0;font-size:16px;font-weight:700;color:#201619;">Total</td>
        <td align="right" style="padding:4px 0;font-size:18px;font-weight:800;color:${BRAND_DARK};">${money(order.totalAmount)}</td>
      </tr>
      ${paid > 0 ? summaryRow("Paid", money(paid)) : ""}
      ${paid > 0 ? summaryRow("Amount due", money(due), { bold: true }) : ""}
    </table>
  </td></tr>

  <!-- delivery + payment -->
  <tr><td style="padding:24px 32px 8px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
      <tr>
        <td valign="top" width="58%" style="padding-right:12px;">
          <div style="font-size:11px;color:#8A817B;text-transform:uppercase;letter-spacing:1px;margin-bottom:6px;">Delivering to</div>
          <div style="font-size:14px;font-weight:600;color:#201619;">${esc(order.name)}</div>
          <div style="font-size:13px;color:#6B6460;line-height:1.5;margin-top:2px;">${address}</div>
          <div style="font-size:13px;color:#6B6460;margin-top:2px;">${esc(order.phoneNumber)}</div>
        </td>
        <td valign="top" width="42%">
          <div style="font-size:11px;color:#8A817B;text-transform:uppercase;letter-spacing:1px;margin-bottom:6px;">Payment</div>
          <div style="font-size:14px;font-weight:600;color:#201619;">${esc(paymentLabel(order.paymentMethod))}</div>
          <div style="font-size:13px;color:#6B6460;margin-top:2px;">${due > 0 ? `Pay ${money(due)} on delivery` : "Fully paid"}</div>
        </td>
      </tr>
    </table>
  </td></tr>

  <!-- CTA -->
  <tr><td style="padding:24px 32px 8px;text-align:center;">
    <a href="${trackUrl}" style="display:inline-block;background:${BRAND};color:#FFFFFF;text-decoration:none;font-size:15px;font-weight:700;padding:13px 32px;border-radius:999px;">Track your order</a>
    <p style="margin:12px 0 0;font-size:12px;color:#8A817B;">Or open <a href="${trackUrl}" style="color:${BRAND};">${esc(trackUrl.replace(/^https?:\/\//, ""))}</a></p>
  </td></tr>

  <!-- help -->
  <tr><td style="padding:24px 32px 28px;">
    <div style="background:${CREAM};border-radius:12px;padding:16px;text-align:center;font-size:13px;color:#6B6460;line-height:1.6;">
      Questions about your order? Call us at
      <a href="tel:${esc(SUPPORT_PHONE.replace(/[^\d+]/g, ""))}" style="color:${BRAND_DARK};font-weight:700;text-decoration:none;">${esc(SUPPORT_PHONE)}</a>
      or just reply to this email.
    </div>
  </td></tr>

  <!-- footer -->
  <tr><td style="background:#201619;padding:20px 32px;text-align:center;">
    <a href="${SITE_URL}" style="color:#f1dae0;font-size:13px;font-weight:600;text-decoration:none;">bongoboti.com</a>
    <div style="color:#8A817B;font-size:11px;margin-top:6px;line-height:1.5;">
      You're receiving this because you placed an order on Bongoboti.<br>
      © ${new Date().getFullYear()} Bongoboti. All rights reserved.
    </div>
  </td></tr>

</table>
</td></tr>
</table>
</body>
</html>`;
};

/** Plain-text part for clients that don't show HTML (and for spam scores). */
export const buildOrderEmailText = (order: any) => {
  const firstName = String(order?.name ?? "").trim().split(/\s+/)[0] || "there";
  const lines = (order?.products ?? []).map(
    (item: any) =>
      `- ${item.name}${item.variantLabel ? ` (${item.variantLabel})` : ""} x${item.quantity}: ${money(
        Number(item.discountPrice ?? item.price ?? 0) * Number(item.quantity ?? 1),
      )}`,
  );
  return [
    `Hi ${firstName},`,
    "",
    `Thank you for your order! Your Bongoboti order ${order.orderId} has been placed.`,
    "",
    "Items:",
    ...lines,
    "",
    `Subtotal: ${money(order.productPrice)}`,
    `Delivery: ${Number(order.deliveryCharge ?? 0) > 0 ? money(order.deliveryCharge) : "Free"}`,
    `Total: ${money(order.totalAmount)}`,
    "",
    `Delivering to: ${order.name}, ${order.deliveryAddress}${order.district ? `, ${order.district}` : ""}`,
    `Phone: ${order.phoneNumber}`,
    `Payment: ${paymentLabel(order.paymentMethod)}`,
    "",
    `Track your order: ${SITE_URL}/track/${order.orderId}`,
    `Questions? Call ${SUPPORT_PHONE}.`,
    "",
    "— Bongoboti",
  ].join("\n");
};

/* --------------------------------------------------------------- sending */

/**
 * Send the confirmation for an order. Returns false (and logs) instead of
 * throwing: an email problem must never affect the order itself.
 */
export const sendOrderConfirmationEmail = async (order: any) => {
  const to = String(order?.email ?? "").trim().toLowerCase();
  if (!to || !EMAIL_RE.test(to)) return false;

  const pass = String(process.env.SMTP_PASS ?? "").trim();
  if (!pass) {
    console.error("Order email skipped: SMTP_PASS is not set");
    return false;
  }
  if (!SMTP.user) {
    console.error("Order email skipped: SMTP_USER is not set");
    return false;
  }

  try {
    const { data } = await axios.post(
      `${SERVICE_URL}/send-email`,
      {
        smtp: { ...SMTP, pass },
        to,
        from: MAIL_FROM,
        replyTo: MAIL_REPLY_TO,
        subject: `Order confirmed: ${order.orderId} — Bongoboti`,
        html: buildOrderEmailHtml(order),
        text: buildOrderEmailText(order),
      },
      { timeout: 20_000 },
    );
    if (!data?.success) {
      console.error("Order email not sent:", order.orderId, data?.error);
      return false;
    }
    console.log("📧 Order email sent:", order.orderId);
    return true;
  } catch (error: any) {
    console.error(
      "Order email failed:",
      order?.orderId,
      error?.response?.data ?? error?.message,
    );
    return false;
  }
};
