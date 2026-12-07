const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { shouldOfferBookingDraft } = require("../services/chatbotService");
const { validateDraftPaymentAmount } = require("../services/aiBookingDraftService");

describe("chatbot booking draft prompts", () => {
  it("offers a draft when the guest explicitly asks to book", () => {
    assert.equal(
      shouldOfferBookingDraft({
        conversationText: "Tôi muốn đặt phòng từ ngày mai",
        history: [],
        requestedRoomName: null,
      }),
      true
    );
  });

  it("offers a draft when the guest has selected a room type", () => {
    assert.equal(
      shouldOfferBookingDraft({
        conversationText: "Còn phòng Deluxe từ ngày mai không?",
        history: [],
        requestedRoomName: "Deluxe",
      }),
      true
    );
  });

  it("recognizes an affirmative reply to a booking offer", () => {
    assert.equal(
      shouldOfferBookingDraft({
        conversationText: "Có",
        history: [{
          role: "model",
          parts: [{ text: "Bạn có muốn xác nhận đặt phòng không?" }],
        }],
        requestedRoomName: null,
      }),
      true
    );
  });

  it("does not offer a draft for a general availability question", () => {
    assert.equal(
      shouldOfferBookingDraft({
        conversationText: "Còn phòng từ ngày mai không?",
        history: [],
        requestedRoomName: null,
      }),
      false
    );
  });
});

describe("chatbot draft payment validation", () => {
  it("allows partial and full payments only within the draft total", () => {
    assert.equal(validateDraftPaymentAmount(500000, 1000000), true);
    assert.equal(validateDraftPaymentAmount(1000000, 1000000), true);
    assert.equal(validateDraftPaymentAmount(0, 1000000), false);
    assert.equal(validateDraftPaymentAmount(1500000, 1000000), false);
  });
});
