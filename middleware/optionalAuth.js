const jwt = require('jsonwebtoken');
const authRepository = require('../repositories/authRepository');
const { verifyTokenType } = require('../utils/authTokens');

const loadActiveUser = async (decoded) => {
    const user = await authRepository.getUserById(decoded.id);
    return user?.status_user?.toLowerCase() === 'active'
        ? { ...decoded, role: user.role_user }
        : null;
};

module.exports = async (req, res, next) => {
    req.user = null;
    const token = req.cookies?.token
        || (req.headers.authorization?.startsWith('Bearer ')
            ? req.headers.authorization.split(' ')[1]
            : null);

    if (token) {
        try {
            const verified = jwt.verify(token, process.env.JWT_SECRET);
            if (verified.tokenType === 'access') {
                req.user = await loadActiveUser(verified);
            }
        } catch {
            req.user = null;
        }
    }

    // Access token cookie expires after 15m; fall back to a valid refresh token without rotating it.
    if (!req.user && req.cookies?.refreshToken) {
        try {
            const decoded = verifyTokenType(req.cookies.refreshToken, 'refresh');
            if (await authRepository.hasRefreshToken(decoded.id, req.cookies.refreshToken)) {
                req.user = await loadActiveUser(decoded);
            }
        } catch {
            req.user = null;
        }
    }
    return next();
};
