const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");

const {
  escapeHtml,
  buildBookingConfirmationEmail,
} = require("../services/emailService");

const ENV_KEYS = [
  "BANK_BIN",
  "BANK_ACCOUNT_NO",
  "BANK_ACCOUNT_NAME",
  "PAYMENT_REF_PREFIX",
  "UNPAID_HOLD_HOURS",
  "PENDING_GRACE_HOURS",
];

const savedEnv = {};

beforeEach(() => {
  for (const key of ENV_KEYS) {
    savedEnv[key] = process.env[key];
  }
  process.env.BANK_BIN = "MB";
  process.env.BANK_ACCOUNT_NO = "0000123456";
  process.env.BANK_ACCOUNT_NAME = "LAKESIDE HOTEL DEMO";
  process.env.PAYMENT_REF_PREFIX = "LAKESIDE";
  process.env.UNPAID_HOLD_HOURS = "48";
  process.env.PENDING_GRACE_HOURS = "48";
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = savedEnv[key];
    }
  }
});

const baseBooking = {
  bookingId: 123,
  customerName: "Nguyen Van A",
  checkInDate: "2026-12-26",
  checkOutDate: "2026-12-28",
  totalPrice: 2000000,
  rooms: [
    {
      roomNumber: "201",
      roomName: "Deluxe",
      guestCount: 2,
      pricePerNight: 1000000,
      subtotal: 2000000,
    },
  ],
};

describe("booking confirmation email (Đợt 3)", () => {
  it("renders CHỜ THANH TOÁN with plain-text bank transfer instructions (no QR image, no ĐÃ ĐẶT CỌC) for UNPAID bookings", () => {
    const { subject, html } = buildBookingConfirmationEmail({
      ...baseBooking,
      paymentStatus: "UNPAID",
      paidAmount: 0,
      pendingAmount: 1000000,
    });

    assert.match(subject, /#123/);
    assert.match(html, /CHỜ THANH TOÁN/);
    assert.doesNotMatch(html, /ĐÃ ĐẶT CỌC/i);
    assert.doesNotMatch(html, /<img\b/i);
    assert.doesNotMatch(html, /vietqr/i);

    assert.match(html, /MB Bank/);
    assert.match(html, /0000123456/);
    assert.match(html, /LAKESIDE HOTEL DEMO/);
    assert.match(html, /1\.000\.000/);
    assert.match(html, /LAKESIDE123/);
    assert.match(html, /48 giờ/);
    assert.match(html, /Có thể thanh toán trực tuyến trong mục Đơn của tôi/);
  });

  it("shows contact reception notice when bank config is missing for UNPAID bookings", () => {
    process.env.BANK_BIN = "";
    process.env.BANK_ACCOUNT_NO = "";
    process.env.BANK_ACCOUNT_NAME = "";

    const { html } = buildBookingConfirmationEmail({
      ...baseBooking,
      paymentStatus: "UNPAID",
      paidAmount: 0,
      pendingAmount: 1000000,
    });

    assert.match(html, /CHỜ THANH TOÁN/);
    assert.match(html, /Vui lòng liên hệ lễ tân/);
    assert.match(html, /48 giờ/);
    assert.match(html, /Có thể thanh toán trực tuyến trong mục Đơn của tôi/);
    assert.doesNotMatch(html, /<img\b/i);
    assert.doesNotMatch(html, /ĐÃ ĐẶT CỌC/i);
  });

  it("renders ĐÃ THANH TOÁN MỘT PHẦN without ĐÃ ĐẶT CỌC for PARTIAL_PAID bookings", () => {
    const { html } = buildBookingConfirmationEmail({
      ...baseBooking,
      paymentStatus: "PARTIAL_PAID",
      paidAmount: 1000000,
      pendingAmount: 0,
    });

    assert.match(html, /ĐÃ THANH TOÁN MỘT PHẦN/);
    assert.doesNotMatch(html, /ĐÃ ĐẶT CỌC/i);
    assert.doesNotMatch(html, /CHỜ THANH TOÁN/);
    assert.doesNotMatch(html, /<img\b/i);
  });

  it("renders ĐÃ THANH TOÁN ĐỦ without transfer instructions for PAID bookings", () => {
    const { html } = buildBookingConfirmationEmail({
      ...baseBooking,
      paymentStatus: "PAID",
      paidAmount: 2000000,
      pendingAmount: 0,
    });

    assert.match(html, /ĐÃ THANH TOÁN ĐỦ/);
    assert.doesNotMatch(html, /ĐÃ ĐẶT CỌC/i);
    assert.doesNotMatch(html, /CHỜ THANH TOÁN/);
    assert.doesNotMatch(html, /Hướng dẫn thanh toán/);
    assert.doesNotMatch(html, /0000123456/);
  });

  it("escapes HTML in dynamic fields so customer or room names cannot inject HTML", () => {
    assert.equal(
      escapeHtml(`<script>alert("x")</script> & 'test'`),
      "&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;test&#39;"
    );

    const { html } = buildBookingConfirmationEmail({
      ...baseBooking,
      customerName: `<script>alert("xss")</script> & <b>Evil</b>`,
      paymentStatus: "UNPAID",
      paidAmount: 0,
      pendingAmount: 1000000,
      rooms: [
        {
          roomNumber: `101<img src=x>`,
          roomName: `<a href="javascript:alert(1)">VIP</a>`,
          guestCount: 2,
          pricePerNight: 1000000,
          subtotal: 2000000,
        },
      ],
    });

    assert.doesNotMatch(html, /<script>/i);
    assert.doesNotMatch(html, /<img\b/i);
    assert.doesNotMatch(html, /<a\b[^>]*javascript:/i);
    assert.match(html, /&lt;script&gt;alert\(&quot;xss&quot;\)&lt;\/script&gt;/);
    assert.match(html, /&lt;a href=&quot;javascript:alert\(1\)&quot;&gt;VIP&lt;\/a&gt;/);
  });
});
