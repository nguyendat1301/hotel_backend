const getDepositPercent = () => {
  const value = Number(process.env.DEPOSIT_PERCENT ?? 50);
  return Number.isFinite(value) && value > 0 && value <= 100 ? value : 50;
};

const getPaymentAmounts = (totalPrice) => {
  const totalAmount = Number(totalPrice) || 0;
  return {
    depositAmount: Math.round(totalAmount * getDepositPercent() / 100),
    totalAmount,
  };
};

const resolvePaymentAmount = (paymentAmount, { depositAmount, totalAmount }) => {
  if (typeof paymentAmount !== 'number' || !Number.isFinite(paymentAmount) || paymentAmount <= 0) return null;
  const requested = paymentAmount;
  if (Math.abs(requested - depositAmount) <= 1) return depositAmount;
  if (Math.abs(requested - totalAmount) <= 1) return totalAmount;
  return null;
};

module.exports = { getPaymentAmounts, resolvePaymentAmount };
