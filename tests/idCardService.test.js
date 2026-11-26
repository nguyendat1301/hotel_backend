const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { getImageMimeType, parseIdCardResponse } = require("../services/idCardService");

describe("IdCardService", () => {
    it("nhận diện chữ ký ảnh JPEG, PNG và WebP", () => {
        assert.equal(getImageMimeType(Buffer.from([0xff, 0xd8, 0xff, 0x00])), "image/jpeg");
        assert.equal(
            getImageMimeType(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
            "image/png"
        );
        assert.equal(getImageMimeType(Buffer.from("RIFF0000WEBP", "ascii")), "image/webp");
        assert.equal(getImageMimeType(Buffer.from("not an image")), null);
    });

    it("chỉ trả về họ tên và số CCCD đã được chuẩn hóa", () => {
        assert.deepEqual(
            parseIdCardResponse('{"full_name":"  Nguyen Van A  ","id_card":" 001234567890 "}'),
            { full_name: "Nguyen Van A", id_card: "001234567890" }
        );
    });

    it("báo lỗi khi Gemini không nhận diện được dữ liệu hoặc trả JSON lỗi", () => {
        assert.throws(
            () => parseIdCardResponse('{"full_name":"","id_card":""}'),
            { code: "NO_RECOGNIZED_INFO" }
        );
        assert.throws(() => parseIdCardResponse("not json"), /không hợp lệ/i);
    });
});
