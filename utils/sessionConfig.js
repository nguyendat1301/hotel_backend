const production = process.env.NODE_ENV === "production";
const sameSite = (process.env.AUTH_COOKIE_SAME_SITE || (production ? "lax" : "lax")).toLowerCase();
const secure = production || process.env.AUTH_COOKIE_SECURE === "true";

if (!['strict', 'lax', 'none'].includes(sameSite)) throw new Error("AUTH_COOKIE_SAME_SITE must be strict, lax, or none");
if (production && process.env.AUTH_COOKIE_SECURE !== "true") throw new Error("AUTH_COOKIE_SECURE=true is required in production");
if (production && !process.env.AUTH_COOKIE_SAME_SITE) throw new Error("AUTH_COOKIE_SAME_SITE must be explicitly configured in production");
if (sameSite === "none" && !secure) throw new Error("SameSite=None requires secure cookies");

module.exports = { secure, sameSite };
