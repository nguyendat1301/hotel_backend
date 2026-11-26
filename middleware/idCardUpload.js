const multer = require("multer");

const allowedMimeTypes = new Set(["image/jpeg", "image/png", "image/webp"]);
const maxFileSize = 5 * 1024 * 1024;

const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxFileSize, files: 2 },
    fileFilter: (_req, file, callback) => {
        if (!allowedMimeTypes.has(file.mimetype)) {
            const error = new Error("Chỉ chấp nhận ảnh JPG, PNG hoặc WebP");
            error.code = "UNSUPPORTED_IMAGE_TYPE";
            return callback(error);
        }
        callback(null, true);
    },
}).fields([
    { name: "front", maxCount: 1 },
    { name: "back", maxCount: 1 },
]);

module.exports = (req, res, next) => {
    upload(req, res, (error) => {
        if (!error) return next();

        const status = error.code === "LIMIT_FILE_SIZE" ? 413 : 400;
        const message = error.code === "LIMIT_FILE_SIZE"
            ? "Mỗi ảnh CCCD không được vượt quá 5 MB"
            : error.message || "Ảnh CCCD không hợp lệ";
        return res.status(status).json({ message });
    });
};
