const authService = require("../services/authService");
const crypto = require("node:crypto");
const sessionConfig = require("../utils/sessionConfig");

const authCookieOptions = (maxAge) => ({
    httpOnly: true,
    secure: sessionConfig.secure,
    sameSite: sessionConfig.sameSite,
    maxAge,
});

const setAuthCookies = (res, result) => {
    res.cookie('token', result.accessToken, authCookieOptions(15 * 60 * 1000));
    res.cookie('refreshToken', result.refreshToken, authCookieOptions(5 * 24 * 60 * 60 * 1000));
    res.cookie('csrfToken', crypto.randomBytes(32).toString('hex'), { ...authCookieOptions(5 * 24 * 60 * 60 * 1000), httpOnly: false });
};

const clearAuthCookies = (res) => {
    const { maxAge, ...options } = authCookieOptions(undefined);
    res.clearCookie('token', options);
    res.clearCookie('refreshToken', options);
    res.clearCookie('csrfToken', { ...options, httpOnly: false });
};

exports.register = async (req, res) => {
    try {
        const result = await authService.register(req.body);
        if (result.badRequest) {
            return res.status(400).json({ error: result.badRequest });
        }

        res.status(201).json({ message: "Đăng ký thành công!" });

    } catch (error) {
        // Bắt các lỗi hệ thống hoặc lỗi kết nối DB
        res.status(500).json({ error: "Đã xảy ra lỗi hệ thống: " + error.message });
    }
};

// authController.js - Hàm login
exports.login = async (req, res) => {
    try {
        const result = await authService.login(req.body);
        if (result.notFound) {
            return res.status(404).json({ message: "User không tồn tại" });
        }
        if (result.inactive) {
            return res.status(403).json({ message: "Tài khoản của bạn đã bị vô hiệu hoá. Vui lòng liên hệ quản trị viên." });
        }
        if (result.invalidPassword) {
            return res.status(401).json({ message: "Mật khẩu không đúng" });
        }

        setAuthCookies(res, result);

        res.json({
            message: "Đăng nhập thành công",
            user: result.user
        });

    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

exports.googleLogin = async (req, res) => {
    try {
        const result = await authService.googleLogin(req.body);
        setAuthCookies(res, result);

        res.json({
            message: "Đăng nhập bằng Google thành công",
            user: result.user
        });
    } catch (error) {
        res.status(401).json({ error: error.message });
    }
};

exports.refresh = async (req, res) => {
    try {
        const result = await authService.refreshSession(req.cookies?.refreshToken);
        if (result.invalid) {
            clearAuthCookies(res);
            return res.status(401).json({ message: "Refresh token không hợp lệ hoặc đã hết hạn" });
        }

        setAuthCookies(res, result);
        return res.json({ message: "Phiên đăng nhập đã được gia hạn" });
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

exports.logout = async (req, res) => {
    await authService.logout(req.cookies?.refreshToken);
    clearAuthCookies(res);
    res.json({ message: "Đăng xuất thành công" });
};

exports.forgotPassword = async (req, res) => {
    try {
        const result = await authService.forgotPassword(req.body.email);
        res.json(result);
    } catch (error) {
        res.status(400).json({ error: error.message });
    }
};

exports.resetPassword = async (req, res) => {
    try {
        const result = await authService.resetPassword(req.body);
        res.json(result);
    } catch (error) {
        res.status(400).json({ error: error.message });
    }
};

exports.getProfile = async (req, res) => {
    try {
        const user = await authService.getProfile(req.user.id);
        if (!user) {
            return res.status(401).json({ message: "Phiên đăng nhập không hợp lệ" });
        }
        res.json(user);
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

exports.updateProfile = async (req, res) => {
    try {
        const result = await authService.updateProfile(req.user.id, req.body);
        res.json(result);
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};
