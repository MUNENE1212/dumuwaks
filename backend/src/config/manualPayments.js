/**
 * Payments by hand: customers send M-Pesa to our own Till or Paybill, staff
 * confirm each one, and an admin sends the technician's share. docs/PAYMENTS.md.
 */
const env = process.env;

const config = {
  enabled: env.MANUAL_MPESA_ENABLED === 'true',
  payType: env.MPESA_PAY_TYPE || '',
  payNumber: (env.MPESA_PAY_NUMBER || '').trim(),
  payName: (env.MPESA_PAY_NAME || '').trim(),
  depositPercent: env.DEPOSIT_PERCENT ? Number(env.DEPOSIT_PERCENT) : 20,
};

/** Customers would send money to nobody, or to a stranger: refuse to start. */
config.assertSafe = () => {
  if (!config.enabled) return;
  if (!['till', 'paybill'].includes(config.payType)) throw new Error('MANUAL M-PESA: MPESA_PAY_TYPE must be till or paybill');
  if (!/^\d{5,7}$/.test(config.payNumber)) throw new Error('MANUAL M-PESA: MPESA_PAY_NUMBER must be the 5 to 7 digit number');
  if (!config.payName) throw new Error('MANUAL M-PESA: MPESA_PAY_NAME is missing (the name M-Pesa shows the customer)');
  if (!(config.depositPercent > 0 && config.depositPercent < 100)) throw new Error('MANUAL M-PESA: DEPOSIT_PERCENT must be between 1 and 99');
};

module.exports = config;
