const jwt = require('jsonwebtoken');
const authRepository = require('../repositories/authRepository');

module.exports = async (req, res, next) => {
    let token = req.cookies?.token;
    if (!token) {
        const authHeader = req.headers.authorization;
        if (authHeader && authHeader.startsWith('Bearer ')) {
            token = authHeader.split(' ')[1];
        }
    }

    if (!token) {
        return res.status(401).json({ message: "Không có token, quyền truy cập bị từ chối" });
    }

    try {
        const secret = process.env.JWT_SECRET;
        if (!secret) throw new Error("JWT_SECRET is not defined");
        const verified = jwt.verify(token, secret);
        if (verified.tokenType !== 'access') {
            return res.status(401).json({ message: "Access token không hợp lệ" });
        }
        const user = await authRepository.getUserById(verified.id);
        if (!user || user.status_user?.toLowerCase() !== 'active') return res.status(401).json({ message: "Tài khoản không hoạt động" });
        req.user = { ...verified, role: user.role_user };
        return next();
    } catch (err) {
        return res.status(401).json({ message: "Token không hợp lệ hoặc đã hết hạn" });
    }
};
