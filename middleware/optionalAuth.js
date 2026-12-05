const jwt = require('jsonwebtoken');
const authRepository = require('../repositories/authRepository');

module.exports = async (req, res, next) => {
    const token = req.cookies?.token
        || (req.headers.authorization?.startsWith('Bearer ')
            ? req.headers.authorization.split(' ')[1]
            : null);

    if (!token) {
        req.user = null;
        return next();
    }

    try {
        const verified = jwt.verify(token, process.env.JWT_SECRET);
        if (verified.tokenType === 'access') {
            const user = await authRepository.getUserById(verified.id);
            req.user = user?.status_user?.toLowerCase() === 'active' ? { ...verified, role: user.role_user } : null;
        }
    } catch {
        req.user = null;
    }
    return next();
};
