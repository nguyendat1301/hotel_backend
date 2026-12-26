const service = require('../services/aiBookingDraftService');
const { confirmBookingProposal } = require('../services/chatbotBookingService');

const sendServiceError = (res, error) => {
    if (Number.isInteger(error?.statusCode) && error.statusCode >= 400 && error.statusCode < 500) {
        const body = { message: error.message };
        if (error.code) body.code = error.code;
        return res.status(error.statusCode).json(body);
    }
    return res.status(error?.statusCode || 500).json({
        message: error?.statusCode ? error.message : 'Không thể xử lý yêu cầu AI',
    });
};

const create = async (req, res) => {
    try {
        const draft = await service.createDraft({ user: req.user, payload: req.body });
        return res.status(201).json({ draft });
    } catch (error) {
        return sendServiceError(res, error);
    }
};

const getOne = async (req, res) => {
    try {
        const result = await service.getDraft({ id: req.params.id, user: req.user });
        if (result.notFound) return res.status(404).json({ message: 'Không tìm thấy booking draft' });
        return res.json({ draft: result.draft });
    } catch (error) {
        return sendServiceError(res, error);
    }
};

const confirm = async (req, res) => {
    try {
        const result = await service.confirmDraft({ id: req.params.id, user: req.user, payload: req.body });
        if (result.notFound) return res.status(404).json({ message: 'Không tìm thấy booking draft' });
        if (result.unavailable) return res.status(409).json({ message: `Booking draft không thể xác nhận`, status: result.status });
        if (result.priceChanged) {
            return res.status(409).json({
                priceChanged: true,
                total_price: result.totalPrice,
                deposit_amount: result.depositAmount,
                total_amount: result.totalAmount,
                message: 'Giá phòng đã thay đổi. Vui lòng kiểm tra tổng tiền mới và xác nhận lại.',
            });
        }
        return res.json({ message: 'Đặt phòng thành công', bookingId: result.bookingId });
    } catch (error) {
        return sendServiceError(res, error);
    }
};

const cancel = async (req, res) => {
    try {
        const result = await service.cancelDraft({ id: req.params.id, user: req.user });
        return res.json(result);
    } catch (error) {
        return sendServiceError(res, error);
    }
};

const confirmProposal = async (req, res) => {
    try {
        const result = await confirmBookingProposal({ proposalId: req.params.id, user: req.user });
        if (result.notFound) return res.status(404).json({ message: 'Không tìm thấy đề xuất đặt phòng' });
        if (result.unavailable) return res.status(409).json({ message: 'Đề xuất không thể xác nhận', status: result.status });
        if (result.priceChanged) {
            return res.status(409).json({
                priceChanged: true,
                bookingProposal: result.bookingProposal,
                message: 'Giá phòng đã thay đổi. Vui lòng xem lại đề xuất mới và xác nhận lại.',
            });
        }
        return res.status(201).json({ draft: result.bookingDraft });
    } catch (error) {
        return sendServiceError(res, error);
    }
};

module.exports = { create, getOne, confirm, cancel, confirmProposal };
