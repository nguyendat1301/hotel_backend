require('dotenv').config();
const db = require('./db');
const express = require('express');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const csrfProtection = require('./middleware/csrf');
require('./utils/sessionConfig');
const verifyToken = require('./middleware/auth');
const authRoutes = require('./routes/authRoutes');
const userRoutes = require('./routes/userRoutes');
const roomTypeRoutes = require('./routes/roomTypeRoutes');
const roomRoutes = require('./routes/roomRoutes');
const bookingRoutes = require('./routes/bookingRoutes');
const customerRoutes = require('./routes/customerRoute');
const chatbotRoute = require('./routes/chatbotRoute')
const aiBookingDraftRoutes = require('./routes/aiBookingDraftRoutes');
const sepayPgRoutes = require('./routes/sepayPgRoutes');
const { checkGeminiConnection } = require('./services/chatbotService');
const bookingService = require('./services/bookingService');

const app = express();


const FRONTEND_URL = process.env.FRONTEND_URL;

app.use(cors({
    origin: [FRONTEND_URL],
    credentials: true
}));
app.use(express.json());
app.use(cookieParser());
app.use(csrfProtection);
app.set('trust proxy', 1);


app.use('/api/users', userRoutes);
app.use('/api/rooms', roomRoutes);
app.use('/api/room-types', roomTypeRoutes);
app.use('/api/bookings', bookingRoutes);
app.use('/api/customers', customerRoutes);
app.use('/api/chatbot', chatbotRoute);
app.use('/api/ai', aiBookingDraftRoutes);
app.use('/api/payments/sepay', sepayPgRoutes);
app.use('/api', authRoutes);




app.listen(process.env.PORT_Server, () => {
    console.log(`Server đang chạy tại http://localhost:${process.env.PORT_Server}`);

    checkGeminiConnection()
        .then(() => console.log('Kết nối Gemini thành công.'))
        .catch((error) => console.error('Kết nối Gemini thất bại:', error.message));

    const runUnpaidBookingJob = () => bookingService.cancelExpiredUnpaidBookings()
        .catch((error) => console.error('[unpaid-booking-job] failed:', error.message));
    runUnpaidBookingJob();
    setInterval(runUnpaidBookingJob, 60 * 60 * 1000);
});
